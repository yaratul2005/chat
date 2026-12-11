use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, DefaultBodyLimit, Multipart, Path, Query, State,
    },
    http::{
        header::{CACHE_CONTROL, CONTENT_TYPE, COOKIE, ORIGIN, SET_COOKIE},
        HeaderMap, HeaderValue, StatusCode,
    },
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use argon2::{password_hash::{PasswordHash, PasswordHasher, PasswordVerifier, SaltString}, Argon2};
use chacha20poly1305::{aead::{Aead, KeyInit}, XChaCha20Poly1305, XNonce};
use getrandom::fill as random_fill;
use image::{imageops::FilterType, GenericImageView, ImageFormat, ImageReader, Limits};
use futures_util::TryStreamExt;
use lettre::{
    message::{header::ContentType, Mailbox},
    transport::smtp::authentication::Credentials,
    AsyncSmtpTransport, AsyncTransport, Message as EmailMessage, Tokio1Executor,
};
use mongodb::{bson::{doc, DateTime, Document}, Client, Collection, Database};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    net::SocketAddr,
    path::PathBuf,
    sync::{atomic::{AtomicU64, Ordering}, Arc},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncWriteExt, sync::{mpsc, Mutex}};
use tower_http::services::{ServeDir, ServeFile};

type ClientId = u64;
type UserId = u64;
type Tx = mpsc::Sender<ServerEvent>;
const SESSION_TTL_SECONDS: u64 = 29 * 24 * 60 * 60;
const MAX_AVATAR_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone)]
struct AppState {
    next_client_id: Arc<AtomicU64>,
    inner: Arc<Mutex<ChatState>>,
    allowed_origins: Arc<HashSet<String>>,
    secure_cookie: bool,
    trust_proxy_headers: bool,
    public_hostname: String,
    reports_path: Arc<PathBuf>,
    chat_history_dir: Arc<PathBuf>,
    profile_avatar_dir: Arc<PathBuf>,
    chat_history_locks: Arc<Mutex<HashMap<String, Arc<Mutex<()>>>>>,
    mongo: Option<Arc<MongoStore>>,
    admin_username: Option<String>,
    admin_password_hash: Option<String>,
    turnstile_site_key: Option<String>,
    turnstile_secret_key: Option<String>,
    ip_encryption_key: Option<[u8; 32]>,
    smtp_password: Option<String>,
    http_client: reqwest::Client,
}

#[derive(Clone)]
struct MongoStore {
    database: Database,
    sessions: Collection<Document>,
    signup_limits: Collection<Document>,
    chat_history: Collection<Document>,
    moderation_reports: Collection<Document>,
    moderation_restrictions: Collection<Document>,
    admin_sessions: Collection<Document>,
    admin_audit: Collection<Document>,
    ip_bans: Collection<Document>,
}

#[derive(Default)]
struct ChatState {
    clients: HashMap<ClientId, ClientEntry>,
    pairs: HashMap<ClientId, ClientId>,
    sessions: HashMap<String, StoredSession>,
    blocks: HashSet<(UserId, UserId)>,
    restricted_users: HashSet<UserId>,
    restricted_ips: HashMap<String, u64>,
    rate_windows: HashMap<String, VecDeque<Instant>>,
}

#[derive(Clone)]
struct StoredSession {
    profile: Profile,
    email: String,
    email_verified: bool,
    email_verification_hash: Option<String>,
    email_verification_expires_at_ms: Option<i64>,
    ip_hash: String,
    browser_hash: String,
    expires_at: Instant,
    last_seen: Instant,
}

#[derive(Clone, Serialize, Deserialize)]
struct Profile {
    id: UserId,
    username: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    bio: String,
    #[serde(default)]
    relationship: String,
    #[serde(default)]
    avatar_version: u64,
    age: u8,
    gender: String,
    country: String,
    online: bool,
    busy: bool,
    waiting: bool,
}

struct ClientEntry {
    tx: Tx,
    user_id: UserId,
    session_hash: String,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientEvent {
    StartChat {
        target_user_id: UserId,
    },
    Message { text: String },
    Typing { is_typing: bool },
    Ping,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServerEvent {
    Presence { users: Vec<Profile>, online_count: usize },
    ChatStarted {
        session_id: String,
        peer: Profile,
    },
    Message { from: &'static str, text: String, ts: u64 },
    Typing { is_typing: bool },
    PeerLeft,
    SessionEnded,
    Error { code: String },
    Pong,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    engine: &'static str,
    online_users: usize,
}

#[derive(Deserialize)]
struct CreateSessionRequest {
    age: u8,
    username: Option<String>,
    gender: String,
    accepted_terms: bool,
    #[serde(default)]
    turnstile_token: String,
}

#[derive(Deserialize)]
struct UserQuery {
    gender: Option<String>,
}

#[derive(Serialize)]
struct UsersResponse {
    users: Vec<Profile>,
    online_count: usize,
}

#[derive(Serialize)]
struct InboxResponse {
    conversations: Vec<Profile>,
}

#[derive(Serialize)]
struct ChatHistoryResponse {
    messages: Vec<ChatHistoryMessage>,
}

#[derive(Serialize)]
struct ChatHistoryMessage {
    id: u64,
    text: String,
    from: &'static str,
    ts: u64,
}

#[derive(Clone, Serialize, Deserialize)]
struct StoredChatMessage {
    id: u64,
    sender_id: u64,
    text: String,
    created_at_ms: u64,
}

#[derive(Deserialize)]
struct ReportRequest {
    reason: String,
    note: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct ReportRecord {
    report_id: u64,
    reporter_id: UserId,
    #[serde(default)]
    reporter_username: String,
    target_id: UserId,
    #[serde(default)]
    target_username: String,
    #[serde(default)]
    target_ip_hash: Option<String>,
    reason: String,
    note: Option<String>,
    created_at: u64,
}

#[derive(Serialize, Deserialize)]
struct AdminReport {
    report_id: u64,
    reporter_id: UserId,
    #[serde(default)]
    reporter_username: String,
    target_id: UserId,
    #[serde(default)]
    target_username: String,
    reason: String,
    note: Option<String>,
    created_at: u64,
    #[serde(default = "default_report_status")]
    status: String,
    #[serde(default)]
    review_note: Option<String>,
    #[serde(default)]
    reviewed_by: Option<String>,
    #[serde(default)]
    reviewed_at: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct AdminAuditRecord {
    actor: String,
    action: String,
    target_type: String,
    target_id: String,
    note: Option<String>,
    created_at: u64,
}

#[derive(Serialize)]
struct AdminUserRecord {
    id: UserId,
    username: String,
    age: u8,
    gender: String,
    country: String,
    online: bool,
    busy: bool,
    restricted: bool,
    last_seen_at: u64,
    expires_at: u64,
}

#[derive(Deserialize)]
struct AdminIpBanRequest { ip: String, reason: String, duration_days: u16 }

#[derive(Deserialize)]
struct AdminIpRequest { ip: String }

#[derive(Serialize)]
struct AdminIpBanRecord { ip: String, reason: String, expires_at: Option<u64>, created_by: String }

#[derive(Deserialize)]
struct AdminLoginRequest {
    username: String,
    password: String,
    turnstile_token: String,
}

#[derive(Deserialize)]
struct TurnstileVerification {
    success: bool,
    hostname: Option<String>,
    action: Option<String>,
}

#[derive(Deserialize)]
struct AdminReportUpdate {
    status: String,
    note: Option<String>,
}

#[derive(Deserialize)]
struct AdminRestrictionRequest {
    reason: String,
}

#[derive(Deserialize)]
struct UpdateProfileRequest {
    display_name: String,
    bio: String,
    relationship: String,
}

#[derive(Deserialize)]
struct RequestEmailVerification {
    email: String,
}

#[derive(Deserialize)]
struct ConfirmEmailVerification {
    code: String,
}

fn default_report_status() -> String { "open".to_string() }

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    code: &'static str,
    message: &'static str,
}

impl ApiError {
    fn new(status: StatusCode, code: &'static str, message: &'static str) -> Self {
        Self { status, code, message }
    }

    fn bad_request(code: &'static str, message: &'static str) -> Self {
        Self::new(StatusCode::BAD_REQUEST, code, message)
    }

    fn unauthorized() -> Self {
        Self::new(StatusCode::UNAUTHORIZED, "unauthorized", "Create a session to continue.")
    }

    fn forbidden() -> Self {
        Self::new(StatusCode::FORBIDDEN, "origin_not_allowed", "This request origin is not allowed.")
    }

    fn rate_limited() -> Self {
        Self::new(StatusCode::TOO_MANY_REQUESTS, "rate_limited", "Please wait before trying again.")
    }

    fn storage_unavailable() -> Self {
        Self::new(StatusCode::SERVICE_UNAVAILABLE, "storage_unavailable", "The session store is temporarily unavailable. Please try again.")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({ "error": { "code": self.code, "message": self.message } })),
        )
            .into_response()
    }
}

impl AppState {
    fn new(public_origin: String, allowed_origins: HashSet<String>, reports_path: PathBuf, chat_history_dir: PathBuf, trust_proxy_headers: bool, restricted_ips: HashMap<String, u64>, mongo: Option<Arc<MongoStore>>) -> Self {
        let mut chat_state = ChatState::default();
        chat_state.restricted_ips = restricted_ips;
        let public_hostname = public_origin.split_once("://").map(|(_, host)| host).unwrap_or(&public_origin)
            .split('/').next().unwrap_or_default().split(':').next().unwrap_or_default().to_ascii_lowercase();
        let profile_avatar_dir = std::env::var_os("PROFILE_AVATAR_DIR").map(PathBuf::from).unwrap_or_else(|| {
            reports_path.parent().filter(|path| !path.as_os_str().is_empty()).unwrap_or_else(|| std::path::Path::new("data")).join("profile-avatars")
        });
        Self {
            next_client_id: Arc::new(AtomicU64::new(1)),
            inner: Arc::new(Mutex::new(chat_state)),
            allowed_origins: Arc::new(allowed_origins),
            secure_cookie: public_origin.starts_with("https://"),
            trust_proxy_headers,
            public_hostname,
            reports_path: Arc::new(reports_path),
            chat_history_dir: Arc::new(chat_history_dir),
            profile_avatar_dir: Arc::new(profile_avatar_dir),
            chat_history_locks: Arc::new(Mutex::new(HashMap::new())),
            mongo,
            admin_username: std::env::var("ADMIN_USERNAME").ok().filter(|value| !value.trim().is_empty()),
            admin_password_hash: std::env::var("ADMIN_PASSWORD_HASH").ok().filter(|value| !value.trim().is_empty()),
            turnstile_site_key: std::env::var("TURNSTILE_SITE_KEY").ok().filter(|value| !value.trim().is_empty()),
            turnstile_secret_key: std::env::var("TURNSTILE_SECRET_KEY").ok().filter(|value| !value.trim().is_empty()),
            ip_encryption_key: std::env::var("ADMIN_IP_ENCRYPTION_KEY").ok().and_then(|value| decode_hex(&value)).and_then(|bytes| bytes.try_into().ok()),
            smtp_password: std::env::var("SMTP_PASSWORD").ok().filter(|value| !value.trim().is_empty()),
            http_client: reqwest::Client::new(),
        }
    }

    async fn store_chat_message(&self, sender: &Profile, recipient: &Profile, message_id: u64, text: &str) -> Result<(), String> {
        let lo = sender.id.min(recipient.id);
        let hi = sender.id.max(recipient.id);
        let conversation_id = format!("{lo}:{hi}");
        let lock = self.chat_history_lock(&conversation_id).await;
        let _conversation_guard = lock.lock().await;
        expire_stale_chat_file(&self.chat_history_dir, &conversation_id).await?;
        let message = StoredChatMessage { id: message_id, sender_id: sender.id, text: text.to_string(), created_at_ms: unix_now_millis().max(0) as u64 };
        append_chat_message(&self.chat_history_dir, &conversation_id, &message).await?;
        let Some(mongo) = self.mongo.as_ref() else {
            remove_chat_message(&self.chat_history_dir, &conversation_id, message_id).await;
            return Err("MongoDB metadata storage is unavailable".to_string());
        };
        if let Err(error) = mongo.store_chat_metadata(sender, recipient).await {
            remove_chat_message(&self.chat_history_dir, &conversation_id, message_id).await;
            return Err(error);
        }
        Ok(())
    }

    async fn chat_history_lock(&self, conversation_id: &str) -> Arc<Mutex<()>> {
        let mut locks = self.chat_history_locks.lock().await;
        locks.retain(|_, lock| Arc::strong_count(lock) > 1);
        locks.entry(conversation_id.to_string()).or_insert_with(|| Arc::new(Mutex::new(()))).clone()
    }
}

impl MongoStore {
    fn new(database: Database) -> Self {
        Self {
            sessions: database.collection("sessions"),
            signup_limits: database.collection("signup_limits"),
            chat_history: database.collection("chat_history"),
            moderation_reports: database.collection("moderation_reports"),
            moderation_restrictions: database.collection("moderation_restrictions"),
            admin_sessions: database.collection("admin_sessions"),
            admin_audit: database.collection("admin_audit"),
            ip_bans: database.collection("ip_bans"),
            database,
        }
    }

    async fn initialize(&self) -> mongodb::error::Result<()> {
        self.database.run_command(doc! { "ping": 1 }).await?;
        self.sessions.delete_many(doc! { "expires_at": { "$lte": DateTime::now() } }).await?;
        for (collection, name) in [
            ("sessions", "sessions_expiry_ttl"),
            ("signup_limits", "signup_limits_expiry_ttl"),
            ("chat_history", "chat_history_expiry_ttl"),
            ("admin_sessions", "admin_sessions_expiry_ttl"),
        ] {
            self.database.run_command(doc! {
                "createIndexes": collection,
                "indexes": [{ "key": { "expires_at": 1 }, "name": name, "expireAfterSeconds": 0 }]
            }).await?;
        }
        self.database.run_command(doc! {
            "createIndexes": "sessions",
            "indexes": [{ "key": { "profile.username": 1 }, "name": "sessions_username_unique", "unique": true }]
        }).await?;
        self.database.run_command(doc! {
            "createIndexes": "chat_history",
            "indexes": [{ "key": { "participants": 1, "last_activity_at": -1 }, "name": "chat_participants_activity" }]
        }).await?;
        self.database.run_command(doc! {
            "createIndexes": "moderation_reports",
            "indexes": [{ "key": { "status": 1, "created_at": -1 }, "name": "moderation_status_created" }, { "key": { "target_id": 1, "reason": 1, "status": 1 }, "name": "moderation_target_reason_status" }]
        }).await?;
        self.database.run_command(doc! {
            "createIndexes": "admin_audit",
            "indexes": [{ "key": { "created_at": -1 }, "name": "admin_audit_created" }]
        }).await?;
        self.database.run_command(doc! {
            "createIndexes": "ip_bans",
            "indexes": [{ "key": { "expires_at": 1 }, "name": "ip_bans_expiry_ttl", "expireAfterSeconds": 0 }]
        }).await?;
        Ok(())
    }

    async fn import_legacy_reports(&self, reports_path: &PathBuf) -> Result<(), String> {
        let contents = match tokio::fs::read_to_string(reports_path).await {
            Ok(contents) => contents,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error.to_string()),
        };
        for line in contents.lines() {
            let Ok(report) = serde_json::from_str::<ReportRecord>(line) else {
                eprintln!("warning: skipping unreadable report during admin migration");
                continue;
            };
            let mut safe_report = report;
            safe_report.report_id &= (1u64 << 53) - 1;
            let Ok(mut document) = mongodb::bson::to_document(&safe_report) else { continue };
            let report_key = safe_report.report_id.to_string();
            document.insert("_id", report_key.clone());
            document.insert("report_id", safe_report.report_id as i64);
            document.insert("status", "open");
            document.insert("review_note", mongodb::bson::Bson::Null);
            document.insert("reviewed_by", mongodb::bson::Bson::Null);
            document.insert("reviewed_at", mongodb::bson::Bson::Null);
            self.moderation_reports.update_one(doc! { "_id": report_key }, doc! { "$setOnInsert": document }).upsert(true).await.map_err(|error| error.to_string())?;
        }
        Ok(())
    }

    async fn load_admin_restrictions(&self, inner: &Mutex<ChatState>) -> mongodb::error::Result<()> {
        let mut restricted = HashSet::new();
        let mut cursor = self.moderation_restrictions.find(doc! {}).await?;
        while let Some(record) = cursor.try_next().await? {
            if let Ok(user_id) = record.get_i64("user_id") { restricted.insert(user_id as UserId); }
        }
        let mut reports = self.moderation_reports.find(doc! {
            "reason": "Looks under 18", "status": { "$in": ["open", "reviewed", "actioned"] }
        }).await?;
        while let Some(record) = reports.try_next().await? {
            if let Ok(user_id) = record.get_i64("target_id") { restricted.insert(user_id as UserId); }
        }
        let mut banned_ips = HashMap::new();
        let mut cursor = self.ip_bans.find(doc! {}).await?;
        let now = unix_now();
        while let Some(record) = cursor.try_next().await? {
            let Some(hash) = record.get_str("_id").ok().map(str::to_string) else { continue };
            let expires = record.get_datetime("expires_at").ok().map(|value| (value.timestamp_millis().max(0) as u64) / 1000).unwrap_or(u64::MAX);
            if expires > now { banned_ips.insert(hash, expires); }
        }
        inner.lock().await.restricted_users.extend(restricted);
        inner.lock().await.restricted_ips.extend(banned_ips);
        Ok(())
    }

    async fn load_sessions(&self, inner: &Mutex<ChatState>) -> mongodb::error::Result<()> {
        let mut cursor = self.sessions.find(doc! { "expires_at": { "$gt": DateTime::now() } }).await?;
        let mut records = Vec::new();
        while let Some(record) = cursor.try_next().await? { records.push(record); }
        let now = Instant::now();
        let stale_seen = now.checked_sub(Duration::from_secs(31)).unwrap_or(now);
        let mut guard = inner.lock().await;
        for record in records {
            let Some(token_hash) = record.get_str("_id").ok().map(str::to_string) else { continue };
            let Some(profile_doc) = record.get_document("profile").ok() else { continue };
            let Ok(profile) = mongodb::bson::from_document::<Profile>(profile_doc.clone()) else { continue };
            let mut profile = profile;
            profile.online = false;
            profile.busy = false;
            profile.waiting = false;
            let ip_hash = record.get_str("ip_hash").unwrap_or_default().to_string();
            let email = record.get_str("email").unwrap_or_default().to_ascii_lowercase();
            let email_verified = record.get_bool("email_verified").unwrap_or(false);
            let email_verification_hash = record.get_str("email_verification_hash").ok().map(str::to_string);
            let email_verification_expires_at_ms = record.get_i64("email_verification_expires_at_ms").ok()
                .or_else(|| record.get_i32("email_verification_expires_at_ms").ok().map(i64::from));
            let Some(expires_at_ms) = record.get_datetime("expires_at").ok().map(|date| date.timestamp_millis()) else { continue };
            guard.sessions.insert(token_hash, StoredSession {
                profile,
                email,
                email_verified,
                email_verification_hash,
                email_verification_expires_at_ms,
                ip_hash,
                browser_hash: record.get_str("browser_hash").unwrap_or_default().to_string(),
                expires_at: instant_from_epoch_millis(expires_at_ms),
                last_seen: stale_seen,
            });
        }
        Ok(())
    }

    async fn consume_signup_limit(&self, bucket_id: &str, limit: i64) -> mongodb::error::Result<bool> {
        let expires_at = DateTime::from_millis(unix_now_millis().saturating_add(24 * 60 * 60 * 1000));
        for _ in 0..4 {
            if let Some(record) = self.signup_limits.find_one(doc! { "_id": bucket_id }).await? {
                let count = record.get_i64("count").ok()
                    .or_else(|| record.get_i32("count").ok().map(i64::from)).unwrap_or_default();
                if count >= limit { return Ok(false); }
                let result = self.signup_limits.update_one(
                    doc! { "_id": bucket_id, "count": { "$lt": limit } },
                    doc! { "$inc": { "count": 1 } },
                ).await?;
                if result.matched_count == 1 { return Ok(true); }
                continue;
            }
            match self.signup_limits.insert_one(doc! { "_id": bucket_id, "count": 1_i64, "expires_at": expires_at }).await {
                Ok(_) => return Ok(true),
                Err(error) if error.to_string().contains("E11000") => continue,
                Err(error) => return Err(error),
            }
        }
        Ok(false)
    }

    async fn store_chat_metadata(&self, sender: &Profile, recipient: &Profile) -> Result<(), String> {
        let lo = sender.id.min(recipient.id);
        let hi = sender.id.max(recipient.id);
        let conversation_id = format!("{lo}:{hi}");
        let profiles = [
            mongodb::bson::to_bson(if sender.id == lo { sender } else { recipient }).map_err(|error| error.to_string())?,
            mongodb::bson::to_bson(if sender.id == hi { sender } else { recipient }).map_err(|error| error.to_string())?,
        ];
        let now = DateTime::now();
        let expires_at = DateTime::from_millis(now.timestamp_millis().saturating_add(24 * 60 * 60 * 1000));
        self.chat_history.update_one(
            doc! { "_id": conversation_id },
            doc! {
                "$setOnInsert": { "participants": [lo as i64, hi as i64], "profiles": profiles.to_vec(), "created_at": now },
                "$set": { "expires_at": expires_at, "last_activity_at": now },
            },
        ).upsert(true).await.map_err(|error| error.to_string())?;
        Ok(())
    }

    async fn migrate_legacy_chat_messages(&self, history_dir: &PathBuf) -> Result<(), String> {
        tokio::fs::create_dir_all(history_dir).await.map_err(|error| error.to_string())?;
        let mut cursor = self.chat_history.find(doc! { "messages": { "$exists": true } }).await.map_err(|error| error.to_string())?;
        while let Some(chat) = cursor.try_next().await.map_err(|error| error.to_string())? {
            let Some(conversation_id) = chat.get_str("_id").ok().map(str::to_string) else { continue };
            let Some(messages) = chat.get_array("messages").ok() else { continue };
            let expired = chat.get_datetime("expires_at").is_ok_and(|expiry| expiry.timestamp_millis() <= unix_now_millis());
            if expired {
                if let Some(path) = chat_file_path(history_dir, &conversation_id) { let _ = tokio::fs::remove_file(path).await; }
                self.chat_history.delete_one(doc! { "_id": conversation_id }).await.map_err(|error| error.to_string())?;
                continue;
            }
            let mut stored = messages.iter().filter_map(|value| {
                let message = value.as_document()?;
                Some(StoredChatMessage {
                    id: message.get_i64("id").ok()? as u64,
                    sender_id: message.get_i64("sender_id").ok()? as u64,
                    text: message.get_str("text").ok()?.to_string(),
                    created_at_ms: message.get_datetime("created_at").ok()?.timestamp_millis().max(0) as u64,
                })
            }).collect::<Vec<_>>();
            if stored.len() > 200 { let excess = stored.len() - 200; stored.drain(..excess); }
            write_chat_history_file(history_dir, &conversation_id, &stored).await?;
            self.chat_history.update_one(doc! { "_id": conversation_id }, doc! {
                "$unset": { "messages": "" },
                "$set": { "history_storage": "file" },
            }).await.map_err(|error| error.to_string())?;
        }
        Ok(())
    }
}

fn chat_file_path(history_dir: &PathBuf, conversation_id: &str) -> Option<PathBuf> {
    let (left, right) = conversation_id.split_once(':')?;
    let left_id = left.parse::<u64>().ok()?;
    let right_id = right.parse::<u64>().ok()?;
    if left_id >= right_id { return None; }
    Some(history_dir.join(format!("{left_id}_{right_id}.jsonl")))
}

async fn read_chat_history_file(path: &PathBuf) -> Result<Vec<StoredChatMessage>, String> {
    let contents = match tokio::fs::read_to_string(path).await {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    Ok(contents.lines().filter_map(|line| serde_json::from_str::<StoredChatMessage>(line).ok()).collect())
}

async fn write_chat_history_file(history_dir: &PathBuf, conversation_id: &str, messages: &[StoredChatMessage]) -> Result<(), String> {
    let path = chat_file_path(history_dir, conversation_id).ok_or_else(|| "invalid conversation file key".to_string())?;
    tokio::fs::create_dir_all(history_dir).await.map_err(|error| error.to_string())?;
    let temp_path = path.with_extension("jsonl.tmp");
    let mut contents = Vec::new();
    for message in messages {
        serde_json::to_writer(&mut contents, message).map_err(|error| error.to_string())?;
        contents.push(b'\n');
    }
    tokio::fs::write(&temp_path, contents).await.map_err(|error| error.to_string())?;
    match tokio::fs::remove_file(&path).await {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    tokio::fs::rename(&temp_path, &path).await.map_err(|error| error.to_string())
}

async fn append_chat_message(history_dir: &PathBuf, conversation_id: &str, message: &StoredChatMessage) -> Result<(), String> {
    let path = chat_file_path(history_dir, conversation_id).ok_or_else(|| "invalid conversation file key".to_string())?;
    tokio::fs::create_dir_all(history_dir).await.map_err(|error| error.to_string())?;
    let mut messages = read_chat_history_file(&path).await?;
    if messages.len() < 200 {
        let mut file = tokio::fs::OpenOptions::new().create(true).append(true).open(path).await.map_err(|error| error.to_string())?;
        let mut encoded = serde_json::to_vec(message).map_err(|error| error.to_string())?;
        encoded.push(b'\n');
        file.write_all(&encoded).await.map_err(|error| error.to_string())?;
        file.flush().await.map_err(|error| error.to_string())?;
    } else {
        messages.push(message.clone());
        let excess = messages.len() - 200;
        messages.drain(..excess);
        write_chat_history_file(history_dir, conversation_id, &messages).await?;
    }
    Ok(())
}

async fn remove_chat_message(history_dir: &PathBuf, conversation_id: &str, message_id: u64) {
    let Some(path) = chat_file_path(history_dir, conversation_id) else { return };
    let Ok(mut messages) = read_chat_history_file(&path).await else { return };
    messages.retain(|message| message.id != message_id);
    if messages.is_empty() { let _ = tokio::fs::remove_file(path).await; }
    else { let _ = write_chat_history_file(history_dir, conversation_id, &messages).await; }
}

async fn expire_stale_chat_file(history_dir: &PathBuf, conversation_id: &str) -> Result<(), String> {
    let path = chat_file_path(history_dir, conversation_id).ok_or_else(|| "invalid conversation file key".to_string())?;
    let messages = read_chat_history_file(&path).await?;
    let stale = messages.last().map_or(false, |message| {
        (unix_now_millis().max(0) as u64).saturating_sub(message.created_at_ms) >= 24 * 60 * 60 * 1000
    });
    if stale {
        match tokio::fs::remove_file(path).await {
            Ok(()) => {},
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {},
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

async fn cleanup_chat_history_files(history_dir: &PathBuf, locks: Option<&Mutex<HashMap<String, Arc<Mutex<()>>>>>) -> Result<(), String> {
    let mut entries = tokio::fs::read_dir(history_dir).await.map_err(|error| error.to_string())?;
    while let Some(entry) = entries.next_entry().await.map_err(|error| error.to_string())? {
        if entry.path().extension().map_or(true, |extension| extension != "jsonl") { continue; }
        let filename = entry.file_name().to_string_lossy().into_owned();
        let Some(stem) = filename.strip_suffix(".jsonl") else { continue };
        let Some((left, right)) = stem.split_once('_') else { continue };
        if left.parse::<u64>().is_err() || right.parse::<u64>().is_err() { continue; }
        let conversation_id = format!("{left}:{right}");
        let lock = if let Some(locks) = locks {
            let mut lock_map = locks.lock().await;
            lock_map.retain(|_, lock| Arc::strong_count(lock) > 1);
            Some(lock_map.entry(conversation_id).or_insert_with(|| Arc::new(Mutex::new(()))).clone())
        } else { None };
        let _history_guard = match lock.as_ref() { Some(lock) => Some(lock.lock().await), None => None };
        let path = entry.path();
        let messages = read_chat_history_file(&path).await?;
        let stale = messages.last().map_or(true, |message| {
            (unix_now_millis().max(0) as u64).saturating_sub(message.created_at_ms) >= 24 * 60 * 60 * 1000
        });
        if stale {
            tokio::fs::remove_file(&path).await.map_err(|error| error.to_string())?;
        }
    }
    Ok(())
}

async fn cleanup_profile_avatars(mongo: &MongoStore, avatar_dir: &PathBuf) -> Result<(), String> {
    tokio::fs::create_dir_all(avatar_dir).await.map_err(|error| error.to_string())?;
    let mut referenced_files = HashSet::new();
    let mut cursor = mongo.sessions.find(doc! { "expires_at": { "$gt": DateTime::now() } })
        .projection(doc! { "profile.id": 1, "profile.avatar_version": 1 }).await.map_err(|error| error.to_string())?;
    while let Some(record) = cursor.try_next().await.map_err(|error| error.to_string())? {
        let Some(profile) = record.get_document("profile").ok() else { continue };
        let user_id = profile.get_i64("id").ok().or_else(|| profile.get_i32("id").ok().map(i64::from)).unwrap_or_default();
        let version = profile.get_i64("avatar_version").ok().or_else(|| profile.get_i32("avatar_version").ok().map(i64::from)).unwrap_or_default();
        if user_id > 0 && version > 0 { referenced_files.insert(format!("{user_id}-{version}.jpg")); }
    }
    let mut entries = tokio::fs::read_dir(avatar_dir).await.map_err(|error| error.to_string())?;
    while let Some(entry) = entries.next_entry().await.map_err(|error| error.to_string())? {
        if !entry.file_type().await.map_err(|error| error.to_string())?.is_file() { continue; }
        let file_name = entry.file_name().to_string_lossy().into_owned();
        if referenced_files.contains(&file_name) { continue; }
        let metadata = entry.metadata().await.map_err(|error| error.to_string())?;
        let age = metadata.modified().ok().and_then(|modified| SystemTime::now().duration_since(modified).ok()).unwrap_or_default();
        if age >= Duration::from_secs(60 * 60) { tokio::fs::remove_file(entry.path()).await.map_err(|error| error.to_string())?; }
    }
    Ok(())
}

async fn remove_user_chat_history_files(history_dir: &PathBuf, locks: &Mutex<HashMap<String, Arc<Mutex<()>>>>, user_id: UserId) -> Result<(), String> {
    let mut entries = match tokio::fs::read_dir(history_dir).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.to_string()),
    };
    while let Some(entry) = entries.next_entry().await.map_err(|error| error.to_string())? {
        if entry.path().extension().map_or(true, |extension| extension != "jsonl") { continue; }
        let filename = entry.file_name().to_string_lossy().into_owned();
        let Some(stem) = filename.strip_suffix(".jsonl") else { continue };
        let Some((left, right)) = stem.split_once('_') else { continue };
        let (Ok(left_id), Ok(right_id)) = (left.parse::<UserId>(), right.parse::<UserId>()) else { continue };
        if left_id != user_id && right_id != user_id { continue; }
        let conversation_id = format!("{left_id}:{right_id}");
        let lock = {
            let mut lock_map = locks.lock().await;
            lock_map.retain(|_, lock| Arc::strong_count(lock) > 1);
            lock_map.entry(conversation_id).or_insert_with(|| Arc::new(Mutex::new(()))).clone()
        };
        let _history_guard = lock.lock().await;
        match tokio::fs::remove_file(entry.path()).await {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

#[tokio::main]
async fn main() {
    if std::env::args().nth(1).as_deref() == Some("--hash-admin-password") {
        let password = match rpassword::prompt_password("New admin password (minimum 16 characters): ") {
            Ok(password) if password.chars().count() >= 16 && password.len() <= 1024 => password,
            Ok(_) => { eprintln!("password must be at least 16 characters and no more than 1024 bytes"); std::process::exit(2); }
            Err(error) => { eprintln!("could not read password: {error}"); std::process::exit(2); }
        };
        let mut salt_bytes = [0u8; 16];
        if let Err(error) = random_fill(&mut salt_bytes) { eprintln!("could not generate salt: {error}"); std::process::exit(2); }
        let salt = match SaltString::encode_b64(&salt_bytes) {
            Ok(salt) => salt,
            Err(error) => { eprintln!("could not encode salt: {error}"); std::process::exit(2); }
        };
        match Argon2::default().hash_password(password.as_bytes(), &salt) {
            Ok(hash) => println!("{hash}"),
            Err(error) => { eprintln!("could not hash password: {error}"); std::process::exit(2); }
        }
        return;
    }

    let public_origin = match std::env::var("PUBLIC_ORIGIN") {
        Ok(origin) if !origin.trim().is_empty() => origin.trim().trim_end_matches('/').to_string(),
        _ if cfg!(debug_assertions) => "http://localhost:8080".to_string(),
        _ => {
            eprintln!("PUBLIC_ORIGIN must be set for a release build, for example https://strangerchat.help");
            std::process::exit(2);
        }
    };
    let mut allowed_origins = HashSet::from([public_origin.clone()]);
    if let Ok(extra_origins) = std::env::var("ALLOWED_ORIGINS") {
        allowed_origins.extend(extra_origins.split(',').map(|origin| origin.trim().trim_end_matches('/').to_string()).filter(|origin| !origin.is_empty()));
    }
    if cfg!(debug_assertions) {
        allowed_origins.insert("http://localhost:5173".to_string());
        allowed_origins.insert("http://127.0.0.1:5173".to_string());
    }

    let reports_path = std::env::var_os("REPORTS_PATH")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("moderation-reports.jsonl"));
    let chat_history_dir = std::env::var_os("CHAT_HISTORY_DIR").map(PathBuf::from).unwrap_or_else(|| {
        reports_path.parent().unwrap_or_else(|| std::path::Path::new("data")).join("chat-history")
    });
    let trust_proxy_headers = std::env::var("TRUST_CLOUDFLARE_HEADERS").is_ok_and(|value| value.eq_ignore_ascii_case("true"));
    if !trust_proxy_headers && !cfg!(debug_assertions) {
        eprintln!("warning: TRUST_CLOUDFLARE_HEADERS is disabled; rate limits use the direct peer address. Behind IIS/ARR this may be shared by all visitors.");
    }
    let mongo_uri = std::env::var("MONGODB_URI").unwrap_or_else(|_| "mongodb://127.0.0.1:27017".to_string());
    let mongo_database = std::env::var("MONGODB_DATABASE").unwrap_or_else(|_| "strangerchat".to_string());
    let mongo_client = match Client::with_uri_str(&mongo_uri).await {
        Ok(client) => client,
        Err(error) => { eprintln!("invalid MONGODB_URI: {error}"); std::process::exit(2); }
    };
    let mongo = Arc::new(MongoStore::new(mongo_client.database(&mongo_database)));
    if let Err(error) = mongo.initialize().await {
        eprintln!("MongoDB is unavailable or could not initialize indexes: {error}");
        std::process::exit(1);
    }
    if let Err(error) = mongo.import_legacy_reports(&reports_path).await {
        eprintln!("failed to migrate legacy moderation reports: {error}");
        std::process::exit(1);
    }
    if let Err(error) = mongo.migrate_legacy_chat_messages(&chat_history_dir).await {
        eprintln!("failed to migrate chat messages from MongoDB to file storage: {error}");
        std::process::exit(1);
    }
    if let Err(error) = cleanup_chat_history_files(&chat_history_dir, None).await {
        eprintln!("failed to clean expired chat-history files: {error}");
        std::process::exit(1);
    }
    let restricted_ips = match load_restricted_ips(&reports_path).await {
        Ok(restricted_ips) => restricted_ips,
        Err(error) => {
            eprintln!("failed to load moderation restrictions: {error}");
            std::process::exit(1);
        }
    };
    let state = AppState::new(public_origin.clone(), allowed_origins, reports_path, chat_history_dir.clone(), trust_proxy_headers, restricted_ips, Some(mongo.clone()));
    if state.smtp_password.is_none() {
        eprintln!("email verification is disabled until SMTP_PASSWORD is configured with the Cloudflare Email Sending API token");
    }
    if let Err(error) = mongo.load_sessions(&state.inner).await {
        eprintln!("failed to restore active sessions from MongoDB: {error}");
        std::process::exit(1);
    }
    if let Err(error) = mongo.load_admin_restrictions(&state.inner).await {
        eprintln!("failed to restore moderation restrictions: {error}");
        std::process::exit(1);
    }
    if state.admin_username.is_none() || state.admin_password_hash.is_none() {
        eprintln!("admin portal is disabled until ADMIN_USERNAME and ADMIN_PASSWORD_HASH are configured");
    } else if PasswordHash::new(state.admin_password_hash.as_deref().unwrap_or_default()).is_err() {
        eprintln!("admin portal is disabled because ADMIN_PASSWORD_HASH is not a valid Argon2 PHC hash");
    }
    if state.ip_encryption_key.is_none() {
        eprintln!("warning: ADMIN_IP_ENCRYPTION_KEY is unset or invalid; CRM IP reveal is disabled and session IPs will not be stored in reversible form");
    }
    let cleanup_dir = chat_history_dir.clone();
    let cleanup_locks = state.chat_history_locks.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        loop {
            interval.tick().await;
            if let Err(error) = cleanup_chat_history_files(&cleanup_dir, Some(cleanup_locks.as_ref())).await { eprintln!("chat-history cleanup failed: {error}"); }
        }
    });
    let avatar_cleanup_dir = state.profile_avatar_dir.clone();
    let avatar_cleanup_mongo = mongo.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60 * 60));
        loop {
            interval.tick().await;
            if let Err(error) = cleanup_profile_avatars(&avatar_cleanup_mongo, &avatar_cleanup_dir).await {
                eprintln!("profile-avatar cleanup failed: {error}");
            }
        }
    });
    let static_dir = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend/dist".to_string());
    let index_file = format!("{static_dir}/index.html");
    let home_file = format!("{static_dir}/Home/index.html");
    let spa_service = ServeDir::new(&static_dir).not_found_service(ServeFile::new(index_file.clone()));
    let avatar_upload_route: Router<AppState> = Router::new()
        .route("/api/v1/me/avatar", post(upload_profile_avatar).delete(delete_profile_avatar))
        .route_layer(DefaultBodyLimit::max(MAX_AVATAR_BYTES + 64 * 1024));

    let app = Router::new()
        .route_service("/", ServeFile::new(home_file.clone()))
        .route_service("/Home", ServeFile::new(home_file.clone()))
        .route_service("/Home/", ServeFile::new(home_file))
        .route_service("/profile", ServeFile::new(index_file.clone()))
        .route_service("/profile/", ServeFile::new(index_file.clone()))
        .route_service("/about", ServeFile::new(format!("{static_dir}/about.html")))
        .route_service("/privacy", ServeFile::new(format!("{static_dir}/privacy.html")))
        .route_service("/terms", ServeFile::new(format!("{static_dir}/terms.html")))
        .route_service("/contact", ServeFile::new(format!("{static_dir}/contact.html")))
        .route_service("/safety", ServeFile::new(format!("{static_dir}/safety.html")))
        .route_service("/50-flirty-questions", ServeFile::new(format!("{static_dir}/50-flirty-questions.html")))
        .route_service("/anonymous-chat", ServeFile::new(format!("{static_dir}/anonymous-chat.html")))
        .route_service("/how-to-flirt-over-text", ServeFile::new(format!("{static_dir}/how-to-flirt-over-text.html")))
        .route_service("/catfishing-romance-scams", ServeFile::new(format!("{static_dir}/catfishing-romance-scams.html")))
        .route_service("/chat-with-people-in-the-usa", ServeFile::new(format!("{static_dir}/chat-with-people-in-the-usa.html")))
        .route_service("/about/", ServeFile::new(format!("{static_dir}/about.html")))
        .route_service("/privacy/", ServeFile::new(format!("{static_dir}/privacy.html")))
        .route_service("/terms/", ServeFile::new(format!("{static_dir}/terms.html")))
        .route_service("/contact/", ServeFile::new(format!("{static_dir}/contact.html")))
        .route_service("/safety/", ServeFile::new(format!("{static_dir}/safety.html")))
        .route_service("/50-flirty-questions/", ServeFile::new(format!("{static_dir}/50-flirty-questions.html")))
        .route_service("/anonymous-chat/", ServeFile::new(format!("{static_dir}/anonymous-chat.html")))
        .route_service("/how-to-flirt-over-text/", ServeFile::new(format!("{static_dir}/how-to-flirt-over-text.html")))
        .route_service("/catfishing-romance-scams/", ServeFile::new(format!("{static_dir}/catfishing-romance-scams.html")))
        .route_service("/chat-with-people-in-the-usa/", ServeFile::new(format!("{static_dir}/chat-with-people-in-the-usa.html")))
        .route("/health", get(health))
        .route("/healthz", get(health))
        .route("/readyz", get(health))
        .route("/api/v1/sessions", post(create_session))
        .route("/api/v1/me", put(update_me).get(get_me).delete(end_session))
        .route("/api/v1/me/email-verification", post(request_email_verification))
        .route("/api/v1/me/email-verification/confirm", post(confirm_email_verification))
        .route("/api/v1/me/profile", put(update_profile_details))
        .route("/api/v1/users/{user_id}/avatar", get(get_profile_avatar))
        .route("/api/v1/users", get(list_users))
        .route("/api/v1/inbox", get(list_inbox))
        .route("/api/v1/chats/{peer_id}/messages", get(list_chat_messages))
        .route("/api/v1/reports", post(create_report))
        .route("/api/v1/blocks/{user_id}", put(block_user).delete(unblock_user))
        .route("/api/v1/admin/status", get(admin_status))
        .route("/api/v1/admin/login", post(admin_login))
        .route("/api/v1/admin/session", get(admin_session).delete(admin_logout))
        .route("/api/v1/admin/overview", get(admin_overview))
        .route("/api/v1/admin/users", get(admin_users))
        .route("/api/v1/admin/users/{user_id}", delete(admin_delete_user))
        .route("/api/v1/admin/users/{user_id}/ip", get(admin_user_ip))
        .route("/api/v1/admin/users/{user_id}/restriction", put(admin_restrict_user).delete(admin_release_user))
        .route("/api/v1/admin/ip-bans", get(admin_ip_bans).post(admin_create_ip_ban).delete(admin_release_ip_ban))
        .route("/api/v1/admin/reports", get(admin_reports))
        .route("/api/v1/admin/reports/{report_id}", put(admin_update_report))
        .route("/api/v1/admin/audit", get(admin_audit_log))
        .route("/api/v1/security/turnstile", get(turnstile_config))
        .route("/ws", get(ws_handler))
        .merge(avatar_upload_route)
        .fallback_service(spa_service)
        .layer(DefaultBodyLimit::max(16 * 1024))
        .with_state(state);

    let port: u16 = std::env::var("PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8080);
    let bind_ip = std::env::var("BIND_ADDR")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    let addr = SocketAddr::new(bind_ip, port);
    println!("strangerchat.help Rust engine listening on http://{addr}");
    println!("Public origin: {public_origin}");

    let listener = match tokio::net::TcpListener::bind(addr).await {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("failed to bind TCP listener: {error}");
            std::process::exit(1);
        }
    };
    if let Err(error) = axum::serve(listener, app.into_make_service_with_connect_info::<SocketAddr>()).await {
        eprintln!("server error: {error}");
        std::process::exit(1);
    }
}

async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    let guard = state.inner.lock().await;
    let online_users = guard.clients.values().map(|client| client.user_id).collect::<HashSet<_>>().len();
    Json(HealthResponse { status: "ok", service: "strangerchat.help", engine: "rust-axum-tokio", online_users })
}

async fn turnstile_config(State(state): State<AppState>) -> Json<serde_json::Value> {
    let enabled = state.turnstile_site_key.as_ref().is_some_and(|value| !value.is_empty())
        && state.turnstile_secret_key.as_ref().is_some_and(|value| !value.is_empty());
    Json(json!({ "enabled": enabled, "site_key": if enabled { state.turnstile_site_key.as_deref() } else { None } }))
}

async fn verify_turnstile(state: &AppState, token: &str, action: &str) -> Result<(), ApiError> {
    let (Some(site_key), Some(secret_key)) = (state.turnstile_site_key.as_deref(), state.turnstile_secret_key.as_deref()) else {
        return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "bot_check_unavailable", "Bot protection is not configured. Please try again later."));
    };
    if site_key.is_empty() || secret_key.is_empty() || token.trim().is_empty() || token.len() > 2048 {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "bot_check_required", "Complete the security check and try again."));
    }
    let verification = state.http_client.post("https://challenges.cloudflare.com/turnstile/v0/siteverify")
        .timeout(Duration::from_secs(5))
        .form(&[("secret", secret_key), ("response", token)])
        .send().await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "bot_check_unavailable", "The security check is temporarily unavailable. Please try again."))?
        .json::<TurnstileVerification>().await
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "bot_check_unavailable", "The security check is temporarily unavailable. Please try again."))?;
    let valid_host = verification.hostname.as_deref().is_some_and(|hostname| hostname.eq_ignore_ascii_case(&state.public_hostname));
    if !verification.success || !valid_host || verification.action.as_deref() != Some(action) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "bot_check_failed", "The security check expired or could not be verified. Please try again."));
    }
    Ok(())
}

async fn admin_status(State(state): State<AppState>) -> Json<serde_json::Value> {
    let configured = state.admin_username.is_some()
        && state.admin_password_hash.as_deref().is_some_and(|hash| PasswordHash::new(hash).is_ok());
    Json(json!({ "configured": configured }))
}

async fn admin_login(
    State(state): State<AppState>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<AdminLoginRequest>,
) -> Result<Response, ApiError> {
    ensure_origin(&headers, &state)?;
    let (Some(username), Some(password_hash)) = (state.admin_username.as_deref(), state.admin_password_hash.as_deref()) else {
        return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "admin_not_configured", "Admin access has not been configured on this server."));
    };
    if input.username.len() > 128 || input.password.len() > 1024 {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "admin_login_failed", "The username or password is incorrect."));
    }
    let source_hash = request_ip_hash(address.ip().to_string(), &headers, &state)
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "client_ip_unavailable", "The server could not verify the client network address."))?;
    let rate_key = format!("admin-login:{source_hash}");
    {
        let mut guard = state.inner.lock().await;
        if !consume_rate_limit(&mut guard, &rate_key, 8, Duration::from_secs(15 * 60)) {
            return Err(ApiError::rate_limited());
        }
    }
    verify_turnstile(&state, &input.turnstile_token, "admin_login").await?;
    let parsed_hash = PasswordHash::new(password_hash)
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "admin_not_configured", "Admin access has not been configured correctly."))?;
    let password_valid = Argon2::default().verify_password(input.password.as_bytes(), &parsed_hash).is_ok();
    if input.username != username || !password_valid {
        return Err(ApiError::new(StatusCode::UNAUTHORIZED, "admin_login_failed", "The username or password is incorrect."));
    }

    let mut token_bytes = [0u8; 32];
    random_fill(&mut token_bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "admin_session_error", "Could not create an admin session."))?;
    let token = encode_hex(&token_bytes);
    let token_hash = hash_token(&token);
    let expires_at_ms = unix_now_millis().saturating_add(12 * 60 * 60 * 1000);
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.admin_sessions.insert_one(doc! {
        "_id": token_hash,
        "username": username,
        "created_at": DateTime::now(),
        "expires_at": DateTime::from_millis(expires_at_ms),
    }).await.map_err(|_| ApiError::storage_unavailable())?;
    write_admin_audit(mongo, username, "login", "admin", username, None).await?;
    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_admin={token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200{secure}");
    let mut response = Json(json!({ "authenticated": true, "username": username })).into_response();
    response.headers_mut().insert(SET_COOKIE, HeaderValue::from_str(&cookie)
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "admin_session_error", "Could not create an admin session."))?);
    Ok(response)
}

async fn admin_session(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<serde_json::Value>, ApiError> {
    let username = require_admin(&headers, &state).await?;
    Ok(Json(json!({ "authenticated": true, "username": username })))
}

async fn admin_logout(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    if let Some(token_hash) = admin_token_hash_from_headers(&headers) {
        if let Some(mongo) = state.mongo.as_ref() {
            mongo.admin_sessions.delete_one(doc! { "_id": token_hash }).await.map_err(|_| ApiError::storage_unavailable())?;
            write_admin_audit(mongo, &username, "logout", "admin", &username, None).await?;
        }
    }
    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0{secure}");
    let mut response = Json(json!({ "authenticated": false })).into_response();
    response.headers_mut().insert(SET_COOKIE, HeaderValue::from_str(&cookie)
        .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "admin_session_error", "Could not close the admin session."))?);
    Ok(response)
}

async fn admin_overview(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<serde_json::Value>, ApiError> {
    let username = require_admin(&headers, &state).await?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let (user_count, online_count, restricted_count) = {
        let guard = state.inner.lock().await;
        let now = Instant::now();
        let active = guard.sessions.values().filter(|session| session.expires_at > now).collect::<Vec<_>>();
        let online = guard.clients.values().map(|client| client.user_id).collect::<HashSet<_>>();
        (active.len(), online.len(), guard.restricted_users.len())
    };
    let open_reports = mongo.moderation_reports.count_documents(doc! { "status": "open" }).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut cursor = mongo.admin_audit.find(doc! {}).sort(doc! { "created_at": -1 }).limit(8).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut recent_activity = Vec::<AdminAuditRecord>::new();
    while let Some(record) = cursor.try_next().await.map_err(|_| ApiError::storage_unavailable())? {
        if let Ok(item) = mongodb::bson::from_document::<AdminAuditRecord>(record) { recent_activity.push(item); }
    }
    Ok(Json(json!({ "username": username, "users": user_count, "online": online_count, "restricted": restricted_count, "open_reports": open_reports, "recent_activity": recent_activity })))
}

async fn admin_users(State(state): State<AppState>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Result<Json<serde_json::Value>, ApiError> {
    require_admin(&headers, &state).await?;
    let search = query.get("q").map(|value| value.trim().to_ascii_lowercase()).unwrap_or_default();
    let guard = state.inner.lock().await;
    let now = Instant::now();
    let now_epoch = unix_now();
    let online_ids = guard.clients.values().map(|client| client.user_id).collect::<HashSet<_>>();
    let busy_ids = guard.pairs.keys().filter_map(|client_id| guard.clients.get(client_id).map(|client| client.user_id)).collect::<HashSet<_>>();
    let mut users = guard.sessions.values().filter(|session| session.expires_at > now).filter_map(|session| {
        let id = session.profile.id;
        let username = session.profile.username.clone();
        if !search.is_empty() && !username.to_ascii_lowercase().contains(&search) && !id.to_string().contains(&search) { return None; }
        let online = online_ids.contains(&id);
        let elapsed = now.saturating_duration_since(session.last_seen).as_secs();
        let remaining = session.expires_at.saturating_duration_since(now).as_secs();
        Some(AdminUserRecord {
            id,
            username,
            age: session.profile.age,
            gender: session.profile.gender.clone(),
            country: session.profile.country.clone(),
            online,
            busy: busy_ids.contains(&id),
            restricted: guard.restricted_users.contains(&id),
            last_seen_at: now_epoch.saturating_sub(elapsed),
            expires_at: now_epoch.saturating_add(remaining),
        })
    }).collect::<Vec<_>>();
    users.sort_by(|left, right| right.online.cmp(&left.online).then_with(|| left.username.cmp(&right.username)));
    users.truncate(100);
    Ok(Json(json!({ "users": users })))
}

async fn admin_delete_user(State(state): State<AppState>, headers: HeaderMap, Path(user_id): Path<UserId>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let actor = require_admin(&headers, &state).await?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let session_exists = mongo.sessions.find_one(doc! { "profile.id": user_id as i64 }).await.map_err(|_| ApiError::storage_unavailable())?.is_some();
    if !session_exists {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "user_not_found", "That user profile could not be found."));
    }
    let avatar_versions = {
        let guard = state.inner.lock().await;
        guard.sessions.values().filter(|session| session.profile.id == user_id && session.profile.avatar_version > 0)
            .map(|session| session.profile.avatar_version).collect::<HashSet<_>>()
    };

    mongo.sessions.delete_many(doc! { "profile.id": user_id as i64 }).await.map_err(|_| ApiError::storage_unavailable())?;
    mongo.moderation_restrictions.delete_one(doc! { "_id": user_id.to_string() }).await.map_err(|_| ApiError::storage_unavailable())?;
    for version in avatar_versions {
        let path = state.profile_avatar_dir.join(format!("{user_id}-{version}.jpg"));
        let _ = tokio::fs::remove_file(path).await;
    }

    let mut guard = state.inner.lock().await;
    guard.sessions.retain(|_, session| session.profile.id != user_id);
    guard.restricted_users.remove(&user_id);
    guard.blocks.retain(|(left, right)| *left != user_id && *right != user_id);
    let clients = guard.clients.iter().filter_map(|(client_id, client)| (client.user_id == user_id).then_some(*client_id)).collect::<Vec<_>>();
    for client_id in &clients {
        if let Some(peer_id) = guard.pairs.remove(client_id) {
            guard.pairs.remove(&peer_id);
            send_event(&mut guard, peer_id, ServerEvent::PeerLeft);
        }
        send_event(&mut guard, *client_id, ServerEvent::SessionEnded);
        guard.clients.remove(client_id);
    }
    broadcast_presence(&mut guard);
    drop(guard);

    remove_user_chat_history_files(&state.chat_history_dir, &state.chat_history_locks, user_id).await.map_err(|_| ApiError::storage_unavailable())?;
    mongo.chat_history.delete_many(doc! { "participants": user_id as i64 }).await.map_err(|_| ApiError::storage_unavailable())?;
    write_admin_audit(mongo, &actor, "user_deleted", "user", &user_id.to_string(), Some("Profile and chat history deleted by administrator.".to_string())).await?;
    Ok(Json(json!({ "deleted": true })))
}

async fn admin_user_ip(State(state): State<AppState>, headers: HeaderMap, Path(user_id): Path<UserId>) -> Result<Response, ApiError> {
    let username = require_admin(&headers, &state).await?;
    if !state.trust_proxy_headers { return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "trusted_ip_unavailable", "Enable trusted Cloudflare client IP headers before reviewing IP addresses.")); }
    let key = state.ip_encryption_key.as_ref().ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "ip_review_unavailable", "Set ADMIN_IP_ENCRYPTION_KEY on the backend to enable protected IP review."))?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let record = mongo.sessions.find_one(doc! { "profile.id": user_id as i64, "expires_at": { "$gt": DateTime::now() } })
        .sort(doc! { "last_seen_at": -1 }).await.map_err(|_| ApiError::storage_unavailable())?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "user_not_found", "No active session record was found for this profile."))?;
    let encrypted = record.get_str("ip_ciphertext").map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "ip_unavailable", "This session predates protected IP capture or has no stored address."))?;
    let ip = decrypt_ip(encrypted, key).ok_or_else(|| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "ip_decryption_failed", "The stored IP could not be decrypted with the configured key."))?;
    let ip_hash = record.get_str("ip_hash").unwrap_or_default();
    let banned = mongo.ip_bans.find_one(doc! { "_id": ip_hash, "$or": [{ "expires_at": { "$exists": false } }, { "expires_at": { "$gt": DateTime::now() } }] })
        .await.map_err(|_| ApiError::storage_unavailable())?.is_some();
    write_admin_audit(mongo, &username, "user_ip_viewed", "user", &user_id.to_string(), None).await?;
    let mut response = Json(json!({ "ip": ip, "banned": banned })).into_response();
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(response)
}

async fn admin_create_ip_ban(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<AdminIpBanRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    if !state.trust_proxy_headers { return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "trusted_ip_unavailable", "Enable trusted Cloudflare client IP headers before managing IP bans.")); }
    let key = state.ip_encryption_key.as_ref().ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "ip_review_unavailable", "Set ADMIN_IP_ENCRYPTION_KEY to manage and list IP bans."))?;
    let ip = input.ip.trim().parse::<std::net::IpAddr>().map_err(|_| ApiError::bad_request("invalid_ip", "Enter a valid IPv4 or IPv6 address."))?.to_string();
    let reason = input.reason.trim().chars().take(250).collect::<String>();
    if reason.len() < 3 { return Err(ApiError::bad_request("invalid_reason", "Add a short reason for the IP ban.")); }
    if ![0, 1, 7, 30, 90, 365].contains(&input.duration_days) { return Err(ApiError::bad_request("invalid_duration", "Choose a listed IP ban duration.")); }
    let ip_hash = hash_token(&ip);
    let expires_at = if input.duration_days == 0 { None } else { Some(unix_now().saturating_add(u64::from(input.duration_days) * 86_400)) };
    let mut ban_fields = doc! {
        "reason": reason.as_str(), "created_at": unix_now() as i64, "created_by": username.as_str(),
        "ip_ciphertext": encrypt_ip(&ip, key).ok_or_else(ApiError::storage_unavailable)?,
    };
    if let Some(expires_at) = expires_at {
        ban_fields.insert("expires_at", DateTime::from_millis((expires_at.saturating_mul(1000)) as i64));
    }
    let mut update = doc! { "$set": ban_fields };
    if expires_at.is_none() { update.insert("$unset", doc! { "expires_at": "" }); }
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.ip_bans.update_one(doc! { "_id": &ip_hash }, update).upsert(true).await.map_err(|_| ApiError::storage_unavailable())?;
    {
        let mut guard = state.inner.lock().await;
        guard.restricted_ips.insert(ip_hash.clone(), expires_at.unwrap_or(u64::MAX));
        let session_hashes = guard.sessions.iter().filter_map(|(hash, session)| (session.ip_hash == ip_hash).then_some(hash.clone())).collect::<HashSet<_>>();
        guard.sessions.retain(|hash, _| !session_hashes.contains(hash));
        let client_ids = guard.clients.iter().filter_map(|(client_id, client)| session_hashes.contains(&client.session_hash).then_some(*client_id)).collect::<Vec<_>>();
        for client_id in client_ids {
            if let Some(peer_id) = guard.pairs.remove(&client_id) { guard.pairs.remove(&peer_id); send_event(&mut guard, peer_id, ServerEvent::PeerLeft); }
            send_event(&mut guard, client_id, ServerEvent::SessionEnded);
            guard.clients.remove(&client_id);
        }
        broadcast_presence(&mut guard);
    }
    mongo.sessions.delete_many(doc! { "ip_hash": &ip_hash }).await.map_err(|_| ApiError::storage_unavailable())?;
    write_admin_audit(mongo, &username, "ip_banned", "ip_hash", &ip_hash, Some(reason)).await?;
    Ok(Json(json!({ "banned": true, "expires_at": expires_at })))
}

async fn admin_ip_bans(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let username = require_admin(&headers, &state).await?;
    if !state.trust_proxy_headers { return Err(ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "trusted_ip_unavailable", "Enable trusted Cloudflare client IP headers before managing IP bans.")); }
    let key = state.ip_encryption_key.as_ref().ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "ip_review_unavailable", "Set ADMIN_IP_ENCRYPTION_KEY to manage and list IP bans."))?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let mut cursor = mongo.ip_bans.find(doc! {}).sort(doc! { "created_at": -1 }).limit(100).await.map_err(|_| ApiError::storage_unavailable())?;
    let now = DateTime::now();
    let mut bans = Vec::new();
    while let Some(record) = cursor.try_next().await.map_err(|_| ApiError::storage_unavailable())? {
        if record.get_datetime("expires_at").is_ok_and(|expiry| expiry <= &now) { continue; }
        let Some(encrypted) = record.get_str("ip_ciphertext").ok() else { continue };
        let Some(ip) = decrypt_ip(encrypted, key) else { continue };
        let expires_at = record.get_datetime("expires_at").ok().map(|value| (value.timestamp_millis().max(0) as u64) / 1000);
        bans.push(AdminIpBanRecord {
            ip, reason: record.get_str("reason").unwrap_or("No reason recorded").to_string(),
            expires_at, created_by: record.get_str("created_by").unwrap_or("unknown").to_string(),
        });
    }
    write_admin_audit(mongo, &username, "ip_ban_list_viewed", "ip_bans", &bans.len().to_string(), None).await?;
    let mut response = Json(json!({ "bans": bans })).into_response();
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(response)
}

async fn admin_release_ip_ban(State(state): State<AppState>, headers: HeaderMap, Json(input): Json<AdminIpRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    let ip = input.ip.trim().parse::<std::net::IpAddr>().map_err(|_| ApiError::bad_request("invalid_ip", "Enter a valid IPv4 or IPv6 address."))?.to_string();
    let ip_hash = hash_token(&ip);
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.ip_bans.delete_one(doc! { "_id": &ip_hash }).await.map_err(|_| ApiError::storage_unavailable())?;
    state.inner.lock().await.restricted_ips.remove(&ip_hash);
    write_admin_audit(mongo, &username, "ip_ban_released", "ip_hash", &ip_hash, None).await?;
    Ok(Json(json!({ "banned": false })))
}

async fn admin_reports(State(state): State<AppState>, headers: HeaderMap, Query(query): Query<HashMap<String, String>>) -> Result<Json<serde_json::Value>, ApiError> {
    require_admin(&headers, &state).await?;
    let status = query.get("status").map(String::as_str).unwrap_or("open");
    if !["open", "reviewed", "actioned", "dismissed", "all"].contains(&status) {
        return Err(ApiError::bad_request("invalid_report_status", "Choose a valid report status."));
    }
    let filter = if status == "all" { doc! {} } else { doc! { "status": status } };
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let mut cursor = mongo.moderation_reports.find(filter).sort(doc! { "created_at": -1 }).limit(100).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut reports = Vec::<AdminReport>::new();
    while let Some(record) = cursor.try_next().await.map_err(|_| ApiError::storage_unavailable())? {
        if let Ok(report) = mongodb::bson::from_document::<AdminReport>(record) { reports.push(report); }
    }
    Ok(Json(json!({ "reports": reports })))
}

async fn admin_update_report(State(state): State<AppState>, headers: HeaderMap, Path(report_id): Path<String>, Json(input): Json<AdminReportUpdate>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    if !["open", "reviewed", "actioned", "dismissed"].contains(&input.status.as_str()) {
        return Err(ApiError::bad_request("invalid_report_status", "Choose a valid report status."));
    }
    let note = input.note.map(|value| value.trim().chars().take(2000).collect::<String>()).filter(|value| !value.is_empty());
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let report = mongo.moderation_reports.find_one(doc! { "_id": &report_id }).await.map_err(|_| ApiError::storage_unavailable())?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "report_not_found", "That report could not be found."))?;
    mongo.moderation_reports.update_one(doc! { "_id": &report_id }, doc! { "$set": {
        "status": input.status.as_str(), "review_note": note.clone(), "reviewed_by": username.as_str(), "reviewed_at": unix_now() as i64
    }}).await.map_err(|_| ApiError::storage_unavailable())?;
    write_admin_audit(mongo, &username, &format!("report_{}", input.status), "report", &report_id, note.clone()).await?;
    if report.get_str("reason").is_ok_and(|reason| reason.eq_ignore_ascii_case("Looks under 18")) {
        let target_id = report.get_i64("target_id").ok().map(|id| id as UserId);
        if let Some(target_id) = target_id {
            if input.status == "dismissed" {
                let unresolved = mongo.moderation_reports.count_documents(doc! {
                    "target_id": target_id as i64,
                    "reason": "Looks under 18",
                    "status": { "$in": ["open", "reviewed", "actioned"] }
                }).await.map_err(|_| ApiError::storage_unavailable())?;
                let manual = mongo.moderation_restrictions.find_one(doc! { "_id": target_id.to_string() }).await.map_err(|_| ApiError::storage_unavailable())?.is_some();
                if unresolved == 0 && !manual { state.inner.lock().await.restricted_users.remove(&target_id); }
            } else {
                state.inner.lock().await.restricted_users.insert(target_id);
            }
        }
    }
    Ok(Json(json!({ "updated": true })))
}

async fn admin_restrict_user(State(state): State<AppState>, headers: HeaderMap, Path(user_id): Path<UserId>, Json(input): Json<AdminRestrictionRequest>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    let reason = input.reason.trim().chars().take(250).collect::<String>();
    if reason.len() < 3 { return Err(ApiError::bad_request("invalid_reason", "Add a short reason for the restriction.")); }
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let profile_exists = state.inner.lock().await.sessions.values().any(|session| session.profile.id == user_id && session.expires_at > Instant::now());
    if !profile_exists { return Err(ApiError::new(StatusCode::NOT_FOUND, "user_not_found", "That active user could not be found.")); }
    mongo.moderation_restrictions.update_one(doc! { "_id": user_id.to_string() }, doc! { "$set": {
        "user_id": user_id as i64, "reason": reason.as_str(), "created_at": unix_now() as i64, "created_by": username.as_str()
    }}).upsert(true).await.map_err(|_| ApiError::storage_unavailable())?;
    state.inner.lock().await.restricted_users.insert(user_id);
    disconnect_restricted_user(&state, user_id).await;
    write_admin_audit(mongo, &username, "user_restricted", "user", &user_id.to_string(), Some(reason)).await?;
    Ok(Json(json!({ "restricted": true })))
}

async fn admin_release_user(State(state): State<AppState>, headers: HeaderMap, Path(user_id): Path<UserId>) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let username = require_admin(&headers, &state).await?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.moderation_restrictions.delete_one(doc! { "_id": user_id.to_string() }).await.map_err(|_| ApiError::storage_unavailable())?;
    let underage_reports = mongo.moderation_reports.count_documents(doc! {
        "target_id": user_id as i64,
        "reason": "Looks under 18",
        "status": { "$in": ["open", "reviewed", "actioned"] }
    }).await.map_err(|_| ApiError::storage_unavailable())?;
    if underage_reports == 0 { state.inner.lock().await.restricted_users.remove(&user_id); }
    write_admin_audit(mongo, &username, "user_restriction_released", "user", &user_id.to_string(), None).await?;
    Ok(Json(json!({ "restricted": false })))
}

async fn admin_audit_log(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<serde_json::Value>, ApiError> {
    require_admin(&headers, &state).await?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let mut cursor = mongo.admin_audit.find(doc! {}).sort(doc! { "created_at": -1 }).limit(100).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut events = Vec::<AdminAuditRecord>::new();
    while let Some(record) = cursor.try_next().await.map_err(|_| ApiError::storage_unavailable())? {
        if let Ok(event) = mongodb::bson::from_document::<AdminAuditRecord>(record) { events.push(event); }
    }
    Ok(Json(json!({ "events": events })))
}

async fn disconnect_restricted_user(state: &AppState, user_id: UserId) {
    let mut guard = state.inner.lock().await;
    let clients = guard.clients.iter().filter_map(|(client_id, client)| (client.user_id == user_id).then_some(*client_id)).collect::<Vec<_>>();
    for client_id in clients {
        if let Some(peer_id) = guard.pairs.remove(&client_id) {
            guard.pairs.remove(&peer_id);
            send_event(&mut guard, peer_id, ServerEvent::PeerLeft);
        }
        send_event(&mut guard, client_id, ServerEvent::SessionEnded);
        guard.clients.remove(&client_id);
    }
    broadcast_presence(&mut guard);
}

async fn write_admin_audit(mongo: &MongoStore, actor: &str, action: &str, target_type: &str, target_id: &str, note: Option<String>) -> Result<(), ApiError> {
    mongo.admin_audit.insert_one(doc! {
        "actor": actor,
        "action": action,
        "target_type": target_type,
        "target_id": target_id,
        "note": note,
        "created_at": unix_now() as i64,
    }).await.map_err(|_| ApiError::storage_unavailable())?;
    Ok(())
}

fn admin_token_hash_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(COOKIE)?.to_str().ok()?;
    let token = cookie.split(';').filter_map(|item| item.trim().split_once('='))
        .find_map(|(name, value)| (name == "sc_admin").then_some(value))?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some(hash_token(token))
}

async fn require_admin(headers: &HeaderMap, state: &AppState) -> Result<String, ApiError> {
    let token_hash = admin_token_hash_from_headers(headers).ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "admin_unauthorized", "Sign in to access the admin portal."))?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let record = mongo.admin_sessions.find_one(doc! {
        "_id": token_hash,
        "expires_at": { "$gt": DateTime::now() },
    }).await.map_err(|_| ApiError::storage_unavailable())?
        .ok_or_else(|| ApiError::new(StatusCode::UNAUTHORIZED, "admin_unauthorized", "Sign in to access the admin portal."))?;
    Ok(record.get_str("username").unwrap_or("owner").to_string())
}

async fn create_session(
    State(state): State<AppState>,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(input): Json<CreateSessionRequest>,
) -> Result<Response, ApiError> {
    ensure_origin(&headers, &state)?;
    if input.age < 18 || input.age > 99 {
        return Err(ApiError::bad_request("invalid_age", "You must be between 18 and 99 years old."));
    }
    if !input.accepted_terms {
        return Err(ApiError::bad_request("terms_required", "Accept the terms and confirm you are 18 or older."));
    }
    verify_turnstile(&state, &input.turnstile_token, "signup").await?;
    let gender = match input.gender.trim().to_ascii_lowercase().as_str() {
        "male" => "Male",
        "female" => "Female",
        _ => return Err(ApiError::bad_request("invalid_gender", "Choose Male or Female.")),
    };

    let request_ip_address = request_ip_address(address.ip().to_string(), &headers, &state)
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "proxy_identity_unavailable", "The trusted proxy did not provide a client IP."))?;
    let request_ip = hash_token(&request_ip_address);
    let requested_username = input.username.as_deref().map(str::trim).filter(|value| !value.is_empty()).map(validate_username).transpose()?;
    let existing_browser_token = browser_token_from_headers(&headers);
    let browser_token = if let Some(token) = existing_browser_token.as_deref() {
        token.to_string()
    } else {
        let mut bytes = [0u8; 32];
        random_fill(&mut bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "session_error", "Could not create a secure browser token."))?;
        encode_hex(&bytes)
    };
    let browser_hash = hash_token(&browser_token);
    let mut token_bytes = [0u8; 32];
    random_fill(&mut token_bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "session_error", "Could not create a secure session."))?;
    let token = encode_hex(&token_bytes);
    let token_hash = hash_token(&token);

    let mut guard = state.inner.lock().await;
    let rate_key = format!("session:create:{request_ip}");
    if !consume_rate_limit(&mut guard, &rate_key, 5, Duration::from_secs(60)) {
        return Err(ApiError::rate_limited());
    }
    guard.sessions.retain(|_, session| session.expires_at > Instant::now());
    let now_unix = unix_now();
    guard.restricted_ips.retain(|_, expires_at| *expires_at > now_unix);
    if guard.restricted_ips.contains_key(&request_ip) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "restricted_pending_review", "This network is temporarily restricted while a safety report is reviewed."));
    }
    let user_id = loop {
        let id = random_user_id().map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "session_error", "Could not create a secure session."))?;
        if !guard.sessions.values().any(|session| session.profile.id == id) { break id; }
    };
    let username = requested_username.unwrap_or_else(|| format!("user{:08}", user_id % 100_000_000));
    if guard.sessions.values().any(|session| session.profile.username.eq_ignore_ascii_case(&username)) {
        return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is in use. Try another."));
    }
    drop(guard);

    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.sessions.delete_many(doc! { "expires_at": { "$lte": DateTime::now() } }).await.map_err(|_| ApiError::storage_unavailable())?;
    let day = unix_now() / (24 * 60 * 60);
    if !mongo.consume_signup_limit(&format!("ip:{day}:{request_ip}"), 5).await.map_err(|_| ApiError::storage_unavailable())?
        || !mongo.consume_signup_limit(&format!("browser:{day}:{browser_hash}"), 3).await.map_err(|_| ApiError::storage_unavailable())? {
        return Err(ApiError::new(StatusCode::TOO_MANY_REQUESTS, "account_limit_reached", "This browser or network has reached its account creation limit. Try again later."));
    }

    let now = Instant::now();
    let country = request_country(&headers, &state);
    let profile = Profile { id: user_id, display_name: username.clone(), username, bio: String::new(), relationship: String::new(), avatar_version: 0, age: input.age, gender: gender.to_string(), country, online: true, busy: false, waiting: false };
    let expires_at = DateTime::from_millis(unix_now_millis().saturating_add((SESSION_TTL_SECONDS * 1000) as i64));
    let profile_document = mongodb::bson::to_bson(&profile).map_err(|_| ApiError::storage_unavailable())?;
    let ip_ciphertext = state.ip_encryption_key.as_ref().and_then(|key| encrypt_ip(&request_ip_address, key));
    if let Err(error) = mongo.sessions.insert_one(doc! {
        "_id": token_hash.as_str(),
        "profile": profile_document,
        "email": "",
        "email_verified": false,
        "email_verification_hash": mongodb::bson::Bson::Null,
        "email_verification_expires_at_ms": mongodb::bson::Bson::Null,
        "ip_hash": request_ip.as_str(),
        "ip_ciphertext": ip_ciphertext,
        "browser_hash": browser_hash.as_str(),
        "created_at": DateTime::now(),
        "last_seen_at": DateTime::now(),
        "expires_at": expires_at,
    }).await {
        if error.to_string().contains("E11000") {
            return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is already bound to another session."));
        }
        return Err(ApiError::storage_unavailable());
    }

    let mut guard = state.inner.lock().await;
    if guard.sessions.values().any(|session| session.profile.username.eq_ignore_ascii_case(&profile.username) && session.expires_at > Instant::now()) {
        drop(guard);
        let _ = mongo.sessions.delete_one(doc! { "_id": token_hash.as_str() }).await;
        return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is in use. Try another."));
    }
    guard.sessions.insert(token_hash, StoredSession {
        profile: profile.clone(), email: String::new(), email_verified: false,
        email_verification_hash: None, email_verification_expires_at_ms: None,
        ip_hash: request_ip, browser_hash: browser_hash.clone(),
        expires_at: now + Duration::from_secs(SESSION_TTL_SECONDS), last_seen: now,
    });
    drop(guard);

    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_TTL_SECONDS}{secure}");
    let mut response = (StatusCode::CREATED, Json(json!({ "user": profile }))).into_response();
    response.headers_mut().append(SET_COOKIE, HeaderValue::from_str(&cookie).map_err(|_| ApiError::storage_unavailable())?);
    if existing_browser_token.is_none() {
        let browser_cookie = format!("sc_browser={browser_token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=15552000{secure}");
        response.headers_mut().append(SET_COOKIE, HeaderValue::from_str(&browser_cookie).map_err(|_| ApiError::storage_unavailable())?);
    }
    Ok(response)
}

async fn get_me(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    let profile = authenticated_profile(&headers, &state).await?;
    let token = session_token_from_headers(&headers).ok_or_else(ApiError::unauthorized)?;
    let token_hash = hash_token(&token);
    let (email, email_verified) = {
        let guard = state.inner.lock().await;
        let session = guard.sessions.get(&token_hash).ok_or_else(ApiError::unauthorized)?;
        (session.email.clone(), session.email_verified)
    };
    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age={SESSION_TTL_SECONDS}{secure}");
    let mut profile_json = serde_json::to_value(profile).map_err(|_| ApiError::storage_unavailable())?;
    if let Some(object) = profile_json.as_object_mut() {
        object.insert("email".to_string(), json!(email));
        object.insert("email_verified".to_string(), json!(email_verified));
    }
    let mut response = Json(profile_json).into_response();
    response.headers_mut().append(SET_COOKIE, HeaderValue::from_str(&cookie).map_err(|_| ApiError::storage_unavailable())?);
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    Ok(response)
}

async fn request_email_verification(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<RequestEmailVerification>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let email = input.email.trim().to_ascii_lowercase();
    if email.len() > 254 || email.parse::<Mailbox>().is_err() {
        return Err(ApiError::bad_request("invalid_email", "Enter a valid email address."));
    }
    let smtp_password = state.smtp_password.as_ref().ok_or_else(|| {
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "email_unavailable", "Email verification is not configured yet. Please try again later.")
    })?;
    {
        let mut guard = state.inner.lock().await;
        if !consume_rate_limit(&mut guard, &format!("email-verify:{token_hash}"), 3, Duration::from_secs(15 * 60)) {
            return Err(ApiError::rate_limited());
        }
        let session = guard.sessions.get(&token_hash).ok_or_else(ApiError::unauthorized)?;
        if session.email_verified && session.email == email {
            return Ok(Json(json!({ "email": email, "email_verified": true })));
        }
    }
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let hour = unix_now() / 3600;
    let email_bucket = hash_token(&email);
    if !mongo.consume_signup_limit(&format!("email-verify:{hour}:{email_bucket}"), 3)
        .await.map_err(|_| ApiError::storage_unavailable())? {
        return Err(ApiError::rate_limited());
    }

    let mut code_bytes = [0u8; 4];
    random_fill(&mut code_bytes).map_err(|_| ApiError::storage_unavailable())?;
    let code = format!("{:08}", u32::from_le_bytes(code_bytes) % 100_000_000);
    let hash_code = code.clone();
    let code_hash = tokio::task::spawn_blocking(move || hash_email_verification_code(&hash_code))
        .await.map_err(|_| ApiError::storage_unavailable())??;
    let recipient = email.parse::<Mailbox>().map_err(|_| ApiError::bad_request("invalid_email", "Enter a valid email address."))?;
    let sender = "StrangerChat <noreply@strangerchat.help>".parse::<Mailbox>()
        .map_err(|_| ApiError::storage_unavailable())?;
    let message = EmailMessage::builder().from(sender).to(recipient)
        .subject("Your StrangerChat verification code")
        .header(ContentType::TEXT_PLAIN)
        .body(format!("Your StrangerChat verification code is {code}.\n\nIt expires in 10 minutes. If you did not request this email, you can ignore it."))
        .map_err(|_| ApiError::storage_unavailable())?;
    let mailer = AsyncSmtpTransport::<Tokio1Executor>::relay("smtp.mx.cloudflare.net")
        .map_err(|_| ApiError::storage_unavailable())?
        .credentials(Credentials::new("api_token".to_string(), smtp_password.clone()))
        .timeout(Some(Duration::from_secs(15)))
        .build();
    mailer.send(message).await.map_err(|error| {
        eprintln!("Cloudflare SMTP verification email delivery failed: {error:?}");
        ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "email_delivery_failed", "We could not send the verification email. Check the email address and try again later.")
    })?;

    let expires_at_ms = unix_now_millis().saturating_add(10 * 60 * 1000);
    mongo.sessions.update_one(doc! { "_id": &token_hash }, doc! { "$set": {
        "email": &email,
        "email_verified": false,
        "email_verification_hash": &code_hash,
        "email_verification_expires_at_ms": expires_at_ms,
    } }).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut guard = state.inner.lock().await;
    let session = guard.sessions.get_mut(&token_hash).ok_or_else(ApiError::unauthorized)?;
    session.email = email.clone();
    session.email_verified = false;
    session.email_verification_hash = Some(code_hash);
    session.email_verification_expires_at_ms = Some(expires_at_ms);
    Ok(Json(json!({ "email": email, "email_verified": false, "expires_in_seconds": 600 })))
}

async fn confirm_email_verification(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ConfirmEmailVerification>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let code = input.code.trim().to_string();
    if code.len() != 8 || !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(ApiError::bad_request("invalid_verification_code", "Enter the eight-digit code from your email."));
    }
    let (email, stored_hash, expiry) = {
        let mut guard = state.inner.lock().await;
        if !consume_rate_limit(&mut guard, &format!("email-code:{token_hash}"), 8, Duration::from_secs(15 * 60)) {
            return Err(ApiError::rate_limited());
        }
        let session = guard.sessions.get(&token_hash).ok_or_else(ApiError::unauthorized)?;
        let email = session.email.clone();
        let hash = session.email_verification_hash.clone().ok_or_else(|| ApiError::bad_request("verification_not_requested", "Request a verification code first."))?;
        let expiry = session.email_verification_expires_at_ms.unwrap_or_default();
        (email, hash, expiry)
    };
    if expiry <= unix_now_millis() {
        clear_email_verification_code(&state, &token_hash, &stored_hash).await?;
        return Err(ApiError::bad_request("verification_code_expired", "That code has expired. Request a new one."));
    }
    let candidate_hash = stored_hash.clone();
    let valid = tokio::task::spawn_blocking(move || verify_email_verification_code(&code, &candidate_hash))
        .await.map_err(|_| ApiError::storage_unavailable())?;
    if !valid {
        return Err(ApiError::bad_request("verification_code_invalid", "That code does not match. Check it and try again."));
    }
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    if mongo.sessions.find_one(doc! { "email": &email, "email_verified": true, "_id": { "$ne": &token_hash } })
        .await.map_err(|_| ApiError::storage_unavailable())?.is_some() {
        clear_email_verification_code(&state, &token_hash, &stored_hash).await?;
        return Err(ApiError::new(StatusCode::CONFLICT, "email_already_verified", "This email is already verified on another profile."));
    }
    let now = DateTime::now();
    let result = mongo.sessions.update_one(doc! {
        "_id": &token_hash,
        "email": &email,
        "email_verification_hash": &stored_hash,
        "email_verification_expires_at_ms": { "$gt": unix_now_millis() },
    }, doc! { "$set": { "email_verified": true }, "$unset": {
        "email_verification_hash": "",
        "email_verification_expires_at_ms": "",
    } }).await.map_err(|_| ApiError::storage_unavailable())?;
    if result.matched_count == 0 {
        clear_email_verification_code(&state, &token_hash, &stored_hash).await?;
        return Err(ApiError::bad_request("verification_code_expired", "That code has expired or was replaced. Request a new one."));
    }
    let mut guard = state.inner.lock().await;
    let session = guard.sessions.get_mut(&token_hash).ok_or_else(ApiError::unauthorized)?;
    session.email_verified = true;
    session.email_verification_hash = None;
    session.email_verification_expires_at_ms = None;
    Ok(Json(json!({ "email": email, "email_verified": true, "verified_at": now.timestamp_millis() })))
}

async fn clear_email_verification_code(state: &AppState, token_hash: &str, expected_hash: &str) -> Result<(), ApiError> {
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.sessions.update_one(doc! { "_id": token_hash, "email_verification_hash": expected_hash }, doc! { "$unset": {
        "email_verification_hash": "",
        "email_verification_expires_at_ms": "",
    } }).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut guard = state.inner.lock().await;
    if let Some(session) = guard.sessions.get_mut(token_hash) {
        if session.email_verification_hash.as_deref() == Some(expected_hash) {
            session.email_verification_hash = None;
            session.email_verification_expires_at_ms = None;
        }
    }
    Ok(())
}

fn hash_email_verification_code(code: &str) -> Result<String, ApiError> {
    let mut salt_bytes = [0u8; 16];
    random_fill(&mut salt_bytes).map_err(|_| ApiError::storage_unavailable())?;
    let salt = SaltString::encode_b64(&salt_bytes).map_err(|_| ApiError::storage_unavailable())?;
    Argon2::default().hash_password(code.as_bytes(), &salt).map(|hash| hash.to_string())
        .map_err(|_| ApiError::storage_unavailable())
}

fn verify_email_verification_code(code: &str, stored_hash: &str) -> bool {
    let Ok(parsed_hash) = PasswordHash::new(stored_hash) else { return false };
    Argon2::default().verify_password(code.as_bytes(), &parsed_hash).is_ok()
}

async fn update_profile_details(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UpdateProfileRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let display_name = input.display_name.trim();
    if display_name.is_empty() || display_name.chars().count() > 40 || display_name.chars().any(char::is_control) {
        return Err(ApiError::bad_request("invalid_display_name", "Display name must be 1–40 characters and cannot contain control characters."));
    }
    let bio = input.bio.trim();
    if bio.chars().count() > 180 || bio.chars().any(|character| character.is_control() && character != '\n' && character != '\t') {
        return Err(ApiError::bad_request("invalid_bio", "Bio must be 180 characters or fewer."));
    }
    let relationship = match input.relationship.trim().to_ascii_lowercase().as_str() {
        "single" => "Single", "taken" => "Taken", "complicated" => "Complicated",
        _ => return Err(ApiError::bad_request("invalid_relationship", "Choose Single, Taken, or Complicated.")),
    };
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let mut profile = authenticated_profile(&headers, &state).await?;
    profile.display_name = display_name.to_string();
    profile.bio = bio.to_string();
    profile.relationship = relationship.to_string();
    persist_session_profile(&state, &token_hash, profile.clone()).await?;
    Ok(Json(json!({ "user": profile })))
}

async fn upload_profile_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    mut multipart: Multipart,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let current = authenticated_profile(&headers, &state).await?;
    {
        let mut guard = state.inner.lock().await;
        if !consume_rate_limit(&mut guard, &format!("avatar:{}", current.id), 4, Duration::from_secs(60)) {
            return Err(ApiError::rate_limited());
        }
    }
    let mut image_bytes = None;
    let mut mime_type = String::new();
    while let Some(field) = multipart.next_field().await.map_err(|_| ApiError::bad_request("invalid_avatar", "Could not read the uploaded image."))? {
        if field.name() != Some("avatar") { continue; }
        mime_type = field.content_type().unwrap_or_default().to_ascii_lowercase();
        let bytes = field.bytes().await.map_err(|_| ApiError::bad_request("invalid_avatar", "Could not read the uploaded image."))?;
        if bytes.is_empty() || bytes.len() >= MAX_AVATAR_BYTES {
            return Err(ApiError::bad_request("avatar_too_large", "Choose an image smaller than 2 MB."));
        }
        image_bytes = Some(bytes.to_vec());
        break;
    }
    let image_bytes = image_bytes.ok_or_else(|| ApiError::bad_request("avatar_required", "Choose an image to upload."))?;
    let mut reader = ImageReader::new(std::io::Cursor::new(image_bytes.as_slice())).with_guessed_format()
        .map_err(|_| ApiError::bad_request("invalid_avatar", "Choose a valid JPEG, PNG, or WebP image."))?;
    let format = reader.format().ok_or_else(|| ApiError::bad_request("invalid_avatar", "Choose a valid JPEG, PNG, or WebP image."))?;
    let expected_mime = match format {
        ImageFormat::Jpeg => "image/jpeg", ImageFormat::Png => "image/png", ImageFormat::WebP => "image/webp",
        _ => return Err(ApiError::bad_request("invalid_avatar", "Only JPEG, PNG, or WebP images are supported.")),
    };
    if mime_type != expected_mime && !(format == ImageFormat::Jpeg && mime_type == "image/jpg") {
        return Err(ApiError::bad_request("invalid_avatar", "The uploaded file type does not match the image."));
    }
    let mut limits = Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|_| ApiError::bad_request("invalid_avatar", "That image could not be decoded."))?;
    let (width, height) = decoded.dimensions();
    if u64::from(width) * u64::from(height) > 16_000_000 {
        return Err(ApiError::bad_request("invalid_avatar", "Choose an image with 16 megapixels or fewer."));
    }
    let resized = decoded.resize(512, 512, FilterType::Lanczos3);
    let mut jpeg = Vec::new();
    image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 84).encode_image(&resized)
        .map_err(|_| ApiError::bad_request("invalid_avatar", "That image could not be processed."))?;

    let version = current.avatar_version.saturating_add(1).max(1);
    let file_path = state.profile_avatar_dir.join(format!("{}-{version}.jpg", current.id));
    tokio::fs::create_dir_all(state.profile_avatar_dir.as_ref()).await.map_err(|_| ApiError::storage_unavailable())?;
    tokio::fs::write(&file_path, jpeg).await.map_err(|_| ApiError::storage_unavailable())?;
    let mut updated = current.clone();
    updated.avatar_version = version;
    if let Err(error) = persist_session_profile(&state, &token_hash, updated.clone()).await {
        let _ = tokio::fs::remove_file(file_path).await;
        return Err(error);
    }
    if current.avatar_version > 0 {
        let previous_path = state.profile_avatar_dir.join(format!("{}-{}.jpg", current.id, current.avatar_version));
        let _ = tokio::fs::remove_file(previous_path).await;
    }
    Ok(Json(json!({ "user": updated })))
}

async fn delete_profile_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let current = authenticated_profile(&headers, &state).await?;
    let mut updated = current.clone();
    updated.avatar_version = 0;
    persist_session_profile(&state, &token_hash, updated.clone()).await?;
    if current.avatar_version > 0 {
        let path = state.profile_avatar_dir.join(format!("{}-{}.jpg", current.id, current.avatar_version));
        let _ = tokio::fs::remove_file(path).await;
    }
    Ok(Json(json!({ "user": updated })))
}

async fn get_profile_avatar(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(user_id): Path<UserId>,
) -> Result<Response, ApiError> {
    let current = authenticated_profile(&headers, &state).await?;
    let target = {
        let guard = state.inner.lock().await;
        if guard.blocks.contains(&(current.id, user_id)) || guard.blocks.contains(&(user_id, current.id)) {
            return Err(ApiError::new(StatusCode::NOT_FOUND, "avatar_not_found", "That profile image is unavailable."));
        }
        profile_for_user(&guard, user_id)
    }.ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "avatar_not_found", "That profile image is unavailable."))?;
    if target.avatar_version == 0 {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "avatar_not_found", "That profile image is unavailable."));
    }
    let path = state.profile_avatar_dir.join(format!("{}-{}.jpg", target.id, target.avatar_version));
    let image = tokio::fs::read(path).await.map_err(|_| ApiError::new(StatusCode::NOT_FOUND, "avatar_not_found", "That profile image is unavailable."))?;
    let mut response = image.into_response();
    response.headers_mut().insert(CONTENT_TYPE, HeaderValue::from_static("image/jpeg"));
    response.headers_mut().insert(CACHE_CONTROL, HeaderValue::from_static("private, max-age=3600"));
    Ok(response)
}

async fn persist_session_profile(state: &AppState, token_hash: &str, profile: Profile) -> Result<(), ApiError> {
    let profile_document = mongodb::bson::to_bson(&profile).map_err(|_| ApiError::storage_unavailable())?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let previous = {
        let mut guard = state.inner.lock().await;
        let session = guard.sessions.get_mut(token_hash).ok_or_else(ApiError::unauthorized)?;
        if !session.email_verified {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "email_verification_required", "Verify your email address before changing profile details."));
        }
        if session.profile.username != profile.username || session.profile.age != profile.age || session.profile.gender != profile.gender {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "profile_fields_locked", "Username, age, and gender cannot be changed after account creation."));
        }
        let previous = session.profile.clone();
        session.profile = profile.clone();
        previous
    };
    let result = mongo.sessions.update_one(doc! { "_id": token_hash }, doc! { "$set": { "profile": profile_document } }).await;
    if !result.is_ok() || result.as_ref().ok().is_some_and(|value| value.matched_count == 0) {
        let mut guard = state.inner.lock().await;
        if let Some(session) = guard.sessions.get_mut(token_hash) { session.profile = previous; }
        return Err(ApiError::storage_unavailable());
    }
    let mut guard = state.inner.lock().await;
    broadcast_presence(&mut guard);
    Ok(())
}

async fn update_me(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateSessionRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    if input.age < 18 || input.age > 99 { return Err(ApiError::bad_request("invalid_age", "You must be between 18 and 99 years old.")); }
    if !input.accepted_terms { return Err(ApiError::bad_request("terms_required", "Accept the terms and confirm you are 18 or older.")); }
    let gender = match input.gender.trim().to_ascii_lowercase().as_str() {
        "male" => "Male", "female" => "Female",
        _ => return Err(ApiError::bad_request("invalid_gender", "Choose Male or Female.")),
    };
    let token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    let mut guard = state.inner.lock().await;
    let current_session = guard.sessions.get(&token_hash).cloned().ok_or_else(ApiError::unauthorized)?;
    let current = current_session.profile.clone();
    if input.age != current.age || gender != current.gender {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "profile_fields_locked", "Username, age, and gender cannot be changed after account creation."));
    }
    let username = immutable_username(&current.username, input.username.as_deref())?;
    let session = guard.sessions.get_mut(&token_hash).ok_or_else(ApiError::unauthorized)?;
    session.profile.username = username;
    session.last_seen = Instant::now();
    session.expires_at = session.last_seen + Duration::from_secs(SESSION_TTL_SECONDS);
    let profile = session.profile.clone();
    let expires_at = DateTime::from_millis(unix_now_millis().saturating_add((SESSION_TTL_SECONDS * 1000) as i64));
    drop(guard);
    let profile_document = mongodb::bson::to_bson(&profile).map_err(|_| ApiError::storage_unavailable())?;
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    mongo.sessions.delete_many(doc! { "expires_at": { "$lte": DateTime::now() } }).await.map_err(|_| ApiError::storage_unavailable())?;
    let update = mongo.sessions.update_one(
        doc! { "_id": token_hash.as_str() },
        doc! { "$set": { "profile": profile_document, "last_seen_at": DateTime::now(), "expires_at": expires_at } },
    ).await;
    if let Err(error) = update {
        let mut guard = state.inner.lock().await;
        if let Some(session) = guard.sessions.get_mut(&token_hash) {
            *session = current_session;
        }
        drop(guard);
        if error.to_string().contains("E11000") {
            return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is already bound to another session."));
        }
        return Err(ApiError::storage_unavailable());
    }
    Ok(Json(json!({ "user": profile })))
}

async fn end_session(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    ensure_origin(&headers, &state)?;
    let _token_hash = bound_session_hash(&headers, &state).await.ok_or_else(ApiError::unauthorized)?;
    Err(ApiError::new(StatusCode::FORBIDDEN, "admin_required", "Only an administrator can delete a user profile."))
}

async fn list_users(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<UserQuery>,
) -> Result<Json<UsersResponse>, ApiError> {
    let current = authenticated_profile(&headers, &state).await?;
    let guard = state.inner.lock().await;
    let mut user_ids = HashSet::new();
    let mut users = Vec::new();
    let now = Instant::now();
    for session in guard.sessions.values() {
        let user_id = session.profile.id;
        if user_id == current.id || session.expires_at <= now || !user_ids.insert(user_id) { continue; }
        if guard.blocks.contains(&(current.id, user_id)) || guard.blocks.contains(&(user_id, current.id)) { continue; }
        let mut profile = session.profile.clone();
        if query.gender.as_deref().is_some_and(|gender| !profile.gender.eq_ignore_ascii_case(gender)) { continue; }
        profile.online = guard.clients.values().any(|client| client.user_id == user_id);
        profile.busy = guard.clients.iter().any(|(client_id, client)| client.user_id == user_id && guard.pairs.contains_key(client_id));
        profile.waiting = false;
        users.push(profile);
    }
    users.sort_by(|left, right| right.online.cmp(&left.online).then_with(|| left.username.cmp(&right.username)));
    let online_count = users.iter().filter(|profile| profile.online).count();
    Ok(Json(UsersResponse { users, online_count }))
}

async fn list_inbox(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<InboxResponse>, ApiError> {
    let current = authenticated_profile(&headers, &state).await?;
    let guard = state.inner.lock().await;
    let mut user_ids = HashSet::new();
    let mut conversations = Vec::new();
    let blocked_users = guard.blocks.iter().filter_map(|(blocker, blocked)| {
        if *blocker == current.id { Some(*blocked) }
        else if *blocked == current.id { Some(*blocker) }
        else { None }
    }).collect::<HashSet<_>>();
    for (client_id, client) in &guard.clients {
        if client.user_id != current.id { continue; }
        let Some(peer_id) = guard.pairs.get(client_id) else { continue };
        let Some(peer) = guard.clients.get(peer_id) else { continue };
        if !user_ids.insert(peer.user_id) { continue; }
        if guard.blocks.contains(&(current.id, peer.user_id)) || guard.blocks.contains(&(peer.user_id, current.id)) { continue; }
        if let Some(profile) = profile_for_user(&guard, peer.user_id) { conversations.push(profile); }
    }
    drop(guard);
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let mut cursor = mongo.chat_history.find(doc! {
        "participants": current.id as i64,
        "expires_at": { "$gt": DateTime::now() },
    }).sort(doc! { "last_activity_at": -1 }).limit(50).await.map_err(|_| ApiError::storage_unavailable())?;
    while let Some(chat) = cursor.try_next().await.map_err(|_| ApiError::storage_unavailable())? {
        let Some(profiles) = chat.get_array("profiles").ok() else { continue };
        for value in profiles {
            let Some(profile_doc) = value.as_document() else { continue };
            let Ok(mut profile) = mongodb::bson::from_document::<Profile>(profile_doc.clone()) else { continue };
            if profile.id == current.id || blocked_users.contains(&profile.id) || !user_ids.insert(profile.id) { continue; }
            profile.online = false;
            profile.busy = false;
            profile.waiting = false;
            conversations.push(profile);
        }
    }
    Ok(Json(InboxResponse { conversations }))
}

async fn list_chat_messages(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(peer_id): Path<UserId>,
) -> Result<Json<ChatHistoryResponse>, ApiError> {
    let current = authenticated_profile(&headers, &state).await?;
    if peer_id == current.id { return Err(ApiError::bad_request("invalid_target", "You cannot open a chat with yourself.")); }
    let guard = state.inner.lock().await;
    if guard.blocks.contains(&(current.id, peer_id)) || guard.blocks.contains(&(peer_id, current.id)) {
        return Ok(Json(ChatHistoryResponse { messages: Vec::new() }));
    }
    drop(guard);
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let lo = current.id.min(peer_id);
    let hi = current.id.max(peer_id);
    let conversation_id = format!("{lo}:{hi}");
    let Some(_chat) = mongo.chat_history.find_one(doc! {
        "_id": &conversation_id,
        "participants": current.id as i64,
        "expires_at": { "$gt": DateTime::now() },
    }).await.map_err(|_| ApiError::storage_unavailable())? else {
        let history_lock = state.chat_history_lock(&conversation_id).await;
        let _history_guard = history_lock.lock().await;
        if let Some(path) = chat_file_path(&state.chat_history_dir, &conversation_id) { let _ = tokio::fs::remove_file(path).await; }
        return Ok(Json(ChatHistoryResponse { messages: Vec::new() }));
    };
    let history_lock = state.chat_history_lock(&conversation_id).await;
    let _history_guard = history_lock.lock().await;
    let path = chat_file_path(&state.chat_history_dir, &conversation_id).ok_or_else(ApiError::storage_unavailable)?;
    let stored_messages = read_chat_history_file(&path).await.map_err(|_| ApiError::storage_unavailable())?;
    let messages = stored_messages.into_iter().map(|message| ChatHistoryMessage {
        id: message.id,
        text: message.text,
        from: if message.sender_id == current.id { "me" } else { "them" },
        ts: message.created_at_ms / 1000,
    }).collect();
    Ok(Json(ChatHistoryResponse { messages }))
}

async fn create_report(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<ReportRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    ensure_origin(&headers, &state)?;
    let reporter = authenticated_profile(&headers, &state).await?;
    let reason = input.reason.trim();
    let accepted_reason = ["Inappropriate messages", "Harassment or bullying", "Looks under 18", "Spam or scam", "Something else"];
    if !accepted_reason.iter().any(|accepted| accepted.eq_ignore_ascii_case(reason)) {
        return Err(ApiError::bad_request("invalid_reason", "Choose a valid report reason."));
    }
    let note = input.note.map(|value| value.trim().chars().take(1000).collect::<String>()).filter(|value| !value.is_empty());

    let (target_id, target_username, target_ip_hash) = {
        let mut guard = state.inner.lock().await;
        if !consume_rate_limit(&mut guard, &format!("report:{}", reporter.id), 5, Duration::from_secs(3600)) {
            return Err(ApiError::rate_limited());
        }
        let mut target = None;
        for (client_id, client) in &guard.clients {
            if client.user_id != reporter.id { continue; }
            if let Some(peer_id) = guard.pairs.get(client_id) {
                if let Some(peer) = guard.clients.get(peer_id) { target = Some(peer.user_id); break; }
            }
        }
        let target_id = target.ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "no_active_chat", "Reports are available during an active chat."))?;
        let target_session = guard.sessions.values().find(|session| session.profile.id == target_id)
            .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "user_not_found", "That user is no longer available."))?;
        (target_id, target_session.profile.username.clone(), target_session.ip_hash.clone())
    };
    let record = ReportRecord {
        report_id: random_u64().map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "report_error", "The report could not be saved."))? & ((1u64 << 53) - 1),
        reporter_id: reporter.id,
        reporter_username: reporter.username.clone(),
        target_id,
        target_username,
        target_ip_hash: Some(target_ip_hash.clone()),
        reason: reason.to_string(),
        note,
        created_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0),
    };
    let mongo = state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?;
    let mut report_document = mongodb::bson::to_document(&record).map_err(|_| ApiError::storage_unavailable())?;
    report_document.insert("_id", record.report_id.to_string());
    report_document.insert("status", "open");
    report_document.insert("review_note", mongodb::bson::Bson::Null);
    report_document.insert("reviewed_by", mongodb::bson::Bson::Null);
    report_document.insert("reviewed_at", mongodb::bson::Bson::Null);
    mongo.moderation_reports.insert_one(report_document).await.map_err(|_| ApiError::storage_unavailable())?;
    if let Ok(mut file) = tokio::fs::OpenOptions::new().create(true).append(true).open(state.reports_path.as_ref()).await {
        if let Ok(mut encoded) = serde_json::to_vec(&record) {
            encoded.push(b'\n');
            if let Err(error) = file.write_all(&encoded).await {
                eprintln!("warning: moderation report {} was saved to MongoDB but not to the legacy JSONL mirror: {error}", record.report_id);
            }
        }
    } else {
        eprintln!("warning: moderation report {} was saved to MongoDB but its legacy JSONL mirror could not be opened", record.report_id);
    }
    if reason.eq_ignore_ascii_case("Looks under 18") {
        let mut guard = state.inner.lock().await;
        guard.restricted_users.insert(target_id);
        guard.restricted_ips.insert(target_ip_hash, unix_now().saturating_add(24 * 60 * 60));
        let client_ids = guard.clients.iter().filter_map(|(id, client)| (client.user_id == target_id).then_some(*id)).collect::<Vec<_>>();
        for client_id in client_ids {
            if let Some(peer_id) = guard.pairs.remove(&client_id) { guard.pairs.remove(&peer_id); send_event(&mut guard, peer_id, ServerEvent::PeerLeft); }
            send_event(&mut guard, client_id, ServerEvent::SessionEnded);
            guard.clients.remove(&client_id);
        }
        broadcast_presence(&mut guard);
    }
    Ok(Json(json!({ "received": true })))
}

async fn block_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_id): Path<UserId>,
) -> Result<Json<serde_json::Value>, ApiError> {
    update_block(state, headers, target_id, true).await?;
    Ok(Json(json!({ "blocked": true })))
}

async fn unblock_user(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(target_id): Path<UserId>,
) -> Result<Json<serde_json::Value>, ApiError> {
    update_block(state, headers, target_id, false).await?;
    Ok(Json(json!({ "blocked": false })))
}

async fn update_block(state: AppState, headers: HeaderMap, target_id: UserId, block: bool) -> Result<(), ApiError> {
    ensure_origin(&headers, &state)?;
    let current = authenticated_profile(&headers, &state).await?;
    if target_id == current.id { return Err(ApiError::bad_request("invalid_target", "You cannot block yourself.")); }
    let mut guard = state.inner.lock().await;
    if profile_for_user(&guard, target_id).is_none() {
        return Err(ApiError::new(StatusCode::NOT_FOUND, "user_not_found", "That user is no longer available."));
    }
    if block { guard.blocks.insert((current.id, target_id)); } else { guard.blocks.remove(&(current.id, target_id)); }
    if block {
        let pair_ids = guard.clients.iter().filter_map(|(client_id, client)| {
            if client.user_id != current.id { return None; }
            let peer_id = guard.pairs.get(client_id).copied()?;
            let peer = guard.clients.get(&peer_id)?;
            (peer.user_id == target_id).then_some((*client_id, peer_id))
        }).collect::<Vec<_>>();
        for (client_id, peer_id) in pair_ids {
            guard.pairs.remove(&client_id);
            guard.pairs.remove(&peer_id);
            send_event(&mut guard, peer_id, ServerEvent::PeerLeft);
            send_event(&mut guard, client_id, ServerEvent::PeerLeft);
        }
    }
    broadcast_presence(&mut guard);
    Ok(())
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    headers: HeaderMap,
    ConnectInfo(address): ConnectInfo<SocketAddr>,
) -> Response {
    if !origin_allowed(&headers, &state) { return ApiError::forbidden().into_response(); }
    let Some(session_hash) = token_hash_from_headers(&headers) else { return ApiError::unauthorized().into_response() };
    let Some(request_ip) = request_ip_hash(address.ip().to_string(), &headers, &state) else {
        return ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "proxy_identity_unavailable", "The trusted proxy did not provide a client IP.").into_response();
    };
    let user_id = {
        let mut guard = state.inner.lock().await;
        let Some(session) = guard.sessions.get(&session_hash) else { return ApiError::unauthorized().into_response() };
        let Some(browser_token) = browser_token_from_headers(&headers) else { return ApiError::unauthorized().into_response() };
        if session.browser_hash != hash_token(&browser_token) { return ApiError::unauthorized().into_response(); }
        if session.expires_at <= Instant::now() { return ApiError::unauthorized().into_response(); }
        let user_id = session.profile.id;
        if guard.restricted_users.contains(&user_id) { return ApiError::new(StatusCode::FORBIDDEN, "restricted_pending_review", "This session is temporarily restricted while a safety report is reviewed.").into_response(); }
        if !consume_rate_limit(&mut guard, &format!("ws:{user_id}:{request_ip}"), 10, Duration::from_secs(60)) {
            return ApiError::rate_limited().into_response();
        }
        if let Some(session) = guard.sessions.get_mut(&session_hash) {
            session.last_seen = Instant::now();
            session.expires_at = session.last_seen + Duration::from_secs(SESSION_TTL_SECONDS);
            let country = request_country(&headers, &state);
            if session.profile.country == "ZZ" && country != "ZZ" { session.profile.country = country; }
        }
        if guard.clients.values().any(|client| client.user_id == user_id) {
            return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "already_connected", "message": "This session already has an active chat connection." } }))).into_response();
        }
        user_id
    };
    let profile = {
        let guard = state.inner.lock().await;
        guard.sessions.get(&session_hash).map(|session| session.profile.clone())
    };
    let Some(profile) = profile else { return ApiError::unauthorized().into_response() };
    let profile_document = match mongodb::bson::to_bson(&profile) {
        Ok(value) => value,
        Err(_) => return ApiError::storage_unavailable().into_response(),
    };
    let Some(mongo) = state.mongo.as_ref() else { return ApiError::storage_unavailable().into_response() };
    if mongo.sessions.update_one(
        doc! { "_id": session_hash.as_str() },
        doc! { "$set": { "profile": profile_document, "last_seen_at": DateTime::now(), "expires_at": DateTime::from_millis(unix_now_millis().saturating_add((SESSION_TTL_SECONDS * 1000) as i64)) } },
    ).await.is_err() {
        return ApiError::storage_unavailable().into_response();
    }
    ws.max_message_size(16 * 1024)
        .max_frame_size(16 * 1024)
        .on_upgrade(move |socket| handle_socket(socket, state, user_id, session_hash))
        .into_response()
}

async fn handle_socket(mut socket: WebSocket, state: AppState, user_id: UserId, session_hash: String) {
    let client_id = state.next_client_id.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = mpsc::channel::<ServerEvent>(64);
    let valid_session = {
        let mut guard = state.inner.lock().await;
        let valid_session = guard.sessions.get(&session_hash).is_some_and(|session| session.expires_at > Instant::now());
        if valid_session {
            if let Some(session) = guard.sessions.get_mut(&session_hash) { session.last_seen = Instant::now(); }
            guard.clients.insert(client_id, ClientEntry { tx, user_id, session_hash: session_hash.clone() });
            broadcast_presence(&mut guard);
        }
        valid_session
    };
    if !valid_session { let _ = socket.send(Message::Close(None)).await; return; }

    let mut last_activity = Instant::now();
    let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
    heartbeat.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    heartbeat.tick().await;
    loop {
        tokio::select! {
            _ = heartbeat.tick() => {
                if last_activity.elapsed() > Duration::from_secs(60) { break; }
                if socket.send(Message::Ping(Vec::new().into())).await.is_err() { break; }
            }
            incoming = socket.recv() => {
                last_activity = Instant::now();
                match incoming {
                    Some(Ok(Message::Text(raw))) => {
                        if raw.len() > 8 * 1024 { break; }
                        if let Ok(event) = serde_json::from_str::<ClientEvent>(&raw) {
                            handle_client_event(client_id, event, &state).await;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            outgoing = rx.recv() => match outgoing {
                Some(event) => {
                    if let Ok(json) = serde_json::to_string(&event) {
                        if socket.send(Message::Text(json.into())).await.is_err() { break; }
                        if matches!(event, ServerEvent::SessionEnded) { break; }
                    }
                }
                None => break,
            },
        }
    }
    cleanup_client(client_id, &state).await;
}

async fn handle_client_event(client_id: ClientId, event: ClientEvent, state: &AppState) {
    match event {
        ClientEvent::StartChat { target_user_id } => {
            if !allow_client_event(client_id, "start_chat", 5, Duration::from_secs(60), state).await { return; }
            unpair_client(client_id, state, true).await;
            start_direct_chat(client_id, target_user_id, state).await;
        }
        ClientEvent::Message { text } => {
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 2000 { return; }
            let prepared = {
                let mut guard = state.inner.lock().await;
                let Some((sender_id, sender_session_hash)) = guard.clients.get(&client_id)
                    .map(|client| (client.user_id, client.session_hash.clone())) else { return };
                if !guard.sessions.get(&sender_session_hash).is_some_and(|session| session.expires_at > Instant::now()) { return; }
                if !consume_rate_limit(&mut guard, &format!("message:{sender_id}"), 30, Duration::from_secs(10)) { return; }
                let Some(peer_id) = guard.pairs.get(&client_id).copied() else { return };
                let Some(peer_user_id) = guard.clients.get(&peer_id).map(|peer| peer.user_id) else { return };
                if guard.blocks.contains(&(sender_id, peer_user_id)) || guard.blocks.contains(&(peer_user_id, sender_id)) { return; }
                let Some(sender) = profile_for_user(&guard, sender_id) else { return };
                let Some(recipient) = profile_for_user(&guard, peer_user_id) else { return };
                (peer_id, sender, recipient)
            };
            let message_id = match random_u64() {
                Ok(id) => id & ((1u64 << 53) - 1),
                Err(_) => return,
            };
            if state.store_chat_message(&prepared.1, &prepared.2, message_id, trimmed).await.is_err() {
                let mut guard = state.inner.lock().await;
                send_event(&mut guard, client_id, ServerEvent::Error { code: "storage_unavailable".to_string() });
                return;
            }
            let mut guard = state.inner.lock().await;
            if guard.pairs.get(&client_id) == Some(&prepared.0) {
                send_event(&mut guard, prepared.0, ServerEvent::Message { from: "peer", text: trimmed.to_string(), ts: unix_now() });
            }
        }
        ClientEvent::Typing { is_typing } => {
            if !allow_client_event(client_id, "typing", 80, Duration::from_secs(10), state).await { return; }
            let mut guard = state.inner.lock().await;
            if let Some(peer_id) = guard.pairs.get(&client_id).copied() {
                send_event(&mut guard, peer_id, ServerEvent::Typing { is_typing });
            }
        }
        ClientEvent::Ping => {
            if !allow_client_event(client_id, "ping", 10, Duration::from_secs(30), state).await { return; }
            let mut guard = state.inner.lock().await;
            send_event(&mut guard, client_id, ServerEvent::Pong);
        }
    }
}

async fn allow_client_event(client_id: ClientId, event: &str, limit: usize, window: Duration, state: &AppState) -> bool {
    let mut guard = state.inner.lock().await;
    let Some(user_id) = guard.clients.get(&client_id).map(|client| client.user_id) else { return false };
    let allowed = consume_rate_limit(&mut guard, &format!("event:{user_id}:{event}"), limit, window);
    if !allowed { send_event(&mut guard, client_id, ServerEvent::Error { code: "rate_limited".to_string() }); }
    allowed
}

fn send_event(state: &mut ChatState, client_id: ClientId, event: ServerEvent) {
    let failed = state.clients.get(&client_id).is_some_and(|client| client.tx.try_send(event).is_err());
    if !failed { return; }

    state.clients.remove(&client_id);
    if let Some(peer_id) = state.pairs.remove(&client_id) {
        state.pairs.remove(&peer_id);
        let peer_failed = state.clients.get(&peer_id).is_some_and(|peer| peer.tx.try_send(ServerEvent::PeerLeft).is_err());
        if peer_failed {
            state.clients.remove(&peer_id);
        }
    }
}

fn broadcast_presence(state: &mut ChatState) {
    let mut profiles = HashMap::new();
    for client in state.clients.values() {
        profiles.entry(client.user_id).or_insert_with(|| profile_for_user(state, client.user_id));
    }
    let busy_users = state.pairs.keys().filter_map(|client_id| state.clients.get(client_id).map(|client| client.user_id)).collect::<HashSet<_>>();
    for (user_id, profile) in &mut profiles {
        if let Some(profile) = profile {
            profile.online = true;
            profile.busy = busy_users.contains(user_id);
            profile.waiting = false;
        }
    }
    let recipients = state.clients.iter().map(|(client_id, client)| (*client_id, client.user_id)).collect::<Vec<_>>();
    let events = recipients.into_iter().map(|(recipient_id, recipient_user_id)| {
        let users = profiles.iter().filter_map(|(user_id, profile)| {
            if *user_id == recipient_user_id
                || state.blocks.contains(&(recipient_user_id, *user_id))
                || state.blocks.contains(&(*user_id, recipient_user_id)) { return None; }
            profile.clone()
        }).collect::<Vec<_>>();
        let online_count = users.len();
        (recipient_id, ServerEvent::Presence { users, online_count })
    }).collect::<Vec<_>>();
    for (recipient_id, event) in events { send_event(state, recipient_id, event); }
}

async fn start_direct_chat(client_id: ClientId, target_user_id: UserId, state: &AppState) {
    let mut guard = state.inner.lock().await;
    let Some(client_user_id) = guard.clients.get(&client_id).map(|client| client.user_id) else { return };
    if target_user_id == client_user_id || guard.blocks.contains(&(client_user_id, target_user_id)) || guard.blocks.contains(&(target_user_id, client_user_id)) {
        send_event(&mut guard, client_id, ServerEvent::Error { code: "user_unavailable".to_string() });
        return;
    }
    let target_client_id = guard.clients.iter().find_map(|(candidate_id, candidate)| {
        (candidate.user_id == target_user_id && *candidate_id != client_id && !guard.pairs.contains_key(candidate_id)).then_some(*candidate_id)
    });
    let Some(peer_id) = target_client_id else {
        send_event(&mut guard, client_id, ServerEvent::Error { code: "user_unavailable".to_string() });
        return;
    };
    let Some(peer_profile) = profile_for_user(&guard, target_user_id) else { return };
    let Some(client_profile) = profile_for_user(&guard, client_user_id) else { return };
    guard.pairs.insert(client_id, peer_id);
    guard.pairs.insert(peer_id, client_id);
    let session_id = format!("sc-{}-{}", client_id.min(peer_id), client_id.max(peer_id));
    send_event(&mut guard, client_id, ServerEvent::ChatStarted { session_id: session_id.clone(), peer: peer_profile });
    if guard.pairs.contains_key(&peer_id) {
        send_event(&mut guard, peer_id, ServerEvent::ChatStarted { session_id, peer: client_profile });
    }
    broadcast_presence(&mut guard);
}

async fn unpair_client(client_id: ClientId, state: &AppState, notify_peer: bool) {
    let mut guard = state.inner.lock().await;
    if let Some(peer_id) = guard.pairs.remove(&client_id) {
        guard.pairs.remove(&peer_id);
        if notify_peer {
            send_event(&mut guard, peer_id, ServerEvent::PeerLeft);
        }
    }
}

async fn cleanup_client(client_id: ClientId, state: &AppState) {
    unpair_client(client_id, state, true).await;
    let mut guard = state.inner.lock().await;
    guard.clients.remove(&client_id);
    broadcast_presence(&mut guard);
}

async fn authenticated_profile(headers: &HeaderMap, state: &AppState) -> Result<Profile, ApiError> {
    let token_hash = bound_session_hash(headers, state).await.ok_or_else(ApiError::unauthorized)?;
    let profile = {
        let mut guard = state.inner.lock().await;
        let expires_at = guard.sessions.get(&token_hash).map(|session| session.expires_at).ok_or_else(ApiError::unauthorized)?;
        if expires_at <= Instant::now() { return Err(ApiError::unauthorized()); }
        let user_id = guard.sessions.get(&token_hash).map(|session| session.profile.id).ok_or_else(ApiError::unauthorized)?;
        if guard.restricted_users.contains(&user_id) {
            return Err(ApiError::new(StatusCode::FORBIDDEN, "restricted_pending_review", "This session is temporarily restricted while a safety report is reviewed."));
        }
        let country = request_country(headers, state);
        if let Some(session) = guard.sessions.get_mut(&token_hash) {
            session.last_seen = Instant::now();
            session.expires_at = session.last_seen + Duration::from_secs(SESSION_TTL_SECONDS);
            if session.profile.country == "ZZ" && country != "ZZ" { session.profile.country = country; }
            session.profile.clone()
        } else { return Err(ApiError::unauthorized()); }
    };
    let profile_document = mongodb::bson::to_bson(&profile).map_err(|_| ApiError::storage_unavailable())?;
    state.mongo.as_ref().ok_or_else(ApiError::storage_unavailable)?.sessions.update_one(
        doc! { "_id": token_hash.as_str() }, doc! { "$set": { "last_seen_at": DateTime::now(), "profile": profile_document, "expires_at": DateTime::from_millis(unix_now_millis().saturating_add((SESSION_TTL_SECONDS * 1000) as i64)) } },
    ).await.map_err(|_| ApiError::storage_unavailable())?;
    Ok(profile)
}

fn token_hash_from_headers(headers: &HeaderMap) -> Option<String> {
    let token = session_token_from_headers(headers)?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some(hash_token(&token))
}

fn session_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(COOKIE)?.to_str().ok()?;
    let token = cookie.split(';').filter_map(|item| item.trim().split_once('='))
        .find_map(|(name, value)| (name == "sc_session").then_some(value))?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some(token.to_string())
}

async fn bound_session_hash(headers: &HeaderMap, state: &AppState) -> Option<String> {
    let token_hash = token_hash_from_headers(headers)?;
    let browser_token = browser_token_from_headers(headers)?;
    let browser_hash = hash_token(&browser_token);
    let guard = state.inner.lock().await;
    guard.sessions.get(&token_hash)
        .filter(|session| session.browser_hash == browser_hash && session.expires_at > Instant::now())
        .map(|_| token_hash)
}

fn browser_token_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(COOKIE)?.to_str().ok()?;
    let token = cookie.split(';').filter_map(|item| item.trim().split_once('='))
        .find_map(|(name, value)| (name == "sc_browser").then_some(value))?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some(token.to_string())
}

fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn random_u64() -> Result<u64, getrandom::Error> {
    let mut bytes = [0u8; 8];
    random_fill(&mut bytes)?;
    Ok(u64::from_le_bytes(bytes))
}

fn random_user_id() -> Result<u64, getrandom::Error> {
    Ok(random_u64()? & ((1u64 << 53) - 1))
}

fn request_ip_hash(remote: String, headers: &HeaderMap, state: &AppState) -> Option<String> {
    request_ip_address(remote, headers, state).map(|ip| hash_token(&ip))
}

fn request_ip_address(remote: String, headers: &HeaderMap, state: &AppState) -> Option<String> {
    let ip: &str = if state.trust_proxy_headers {
        headers.get("cf-connecting-ip").and_then(|value| value.to_str().ok())
            .filter(|value| value.parse::<std::net::IpAddr>().is_ok())?
    } else {
        remote.as_str()
    };
    Some(ip.parse::<std::net::IpAddr>().ok()?.to_string())
}

fn encrypt_ip(ip: &str, key: &[u8; 32]) -> Option<String> {
    let cipher = XChaCha20Poly1305::new_from_slice(key).ok()?;
    let mut nonce = [0u8; 24];
    random_fill(&mut nonce).ok()?;
    let nonce = XNonce::try_from(&nonce[..]).ok()?;
    let encrypted = cipher.encrypt(&nonce, ip.as_bytes()).ok()?;
    let mut payload = nonce.to_vec();
    payload.extend(encrypted);
    Some(encode_hex(&payload))
}

fn decrypt_ip(value: &str, key: &[u8; 32]) -> Option<String> {
    let payload = decode_hex(value)?;
    if payload.len() <= 24 { return None; }
    let cipher = XChaCha20Poly1305::new_from_slice(key).ok()?;
    let nonce = XNonce::try_from(&payload[..24]).ok()?;
    let plaintext = cipher.decrypt(&nonce, &payload[24..]).ok()?;
    String::from_utf8(plaintext).ok()
}

fn decode_hex(value: &str) -> Option<Vec<u8>> {
    if value.len() % 2 != 0 { return None; }
    value.as_bytes().chunks_exact(2).map(|pair| {
        let high = (pair[0] as char).to_digit(16)? as u8;
        let low = (pair[1] as char).to_digit(16)? as u8;
        Some((high << 4) | low)
    }).collect()
}

fn request_country(headers: &HeaderMap, state: &AppState) -> String {
    if !state.trust_proxy_headers { return "ZZ".to_string(); }
    headers.get("cf-ipcountry").and_then(|value| value.to_str().ok())
        .filter(|value| value.len() == 2 && value.bytes().all(|byte| byte.is_ascii_alphabetic()))
        .map(str::to_ascii_uppercase).unwrap_or_else(|| "ZZ".to_string())
}

async fn load_restricted_ips(reports_path: &PathBuf) -> Result<HashMap<String, u64>, std::io::Error> {
    let contents = match tokio::fs::read_to_string(reports_path).await {
        Ok(contents) => contents,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(HashMap::new()),
        Err(error) => return Err(error),
    };
    let now = unix_now();
    let mut restricted = HashMap::new();
    for line in contents.lines() {
        let Ok(report) = serde_json::from_str::<ReportRecord>(line) else {
            eprintln!("warning: ignoring an unreadable moderation report while loading temporary restrictions");
            continue;
        };
        if report.reason.eq_ignore_ascii_case("Looks under 18") {
            if let Some(ip_hash) = report.target_ip_hash.filter(|hash| hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit())) {
                let expires_at = report.created_at.saturating_add(24 * 60 * 60);
                if expires_at > now { restricted.insert(ip_hash, expires_at); }
            }
        }
    }
    Ok(restricted)
}

fn encode_hex(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut output = String::with_capacity(bytes.len() * 2);
    for byte in bytes { output.push(HEX[(byte >> 4) as usize] as char); output.push(HEX[(byte & 0x0f) as usize] as char); }
    output
}

fn ensure_origin(headers: &HeaderMap, state: &AppState) -> Result<(), ApiError> {
    if origin_allowed(headers, state) { Ok(()) } else { Err(ApiError::forbidden()) }
}

fn origin_allowed(headers: &HeaderMap, state: &AppState) -> bool {
    headers.get(ORIGIN).and_then(|value| value.to_str().ok()).is_some_and(|origin| state.allowed_origins.contains(origin.trim_end_matches('/')))
}

fn validate_username(raw: &str) -> Result<String, ApiError> {
    let username = raw.to_ascii_lowercase();
    let valid_chars = username.bytes().all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_');
    if !(3..=20).contains(&username.len()) || !valid_chars {
        return Err(ApiError::bad_request("invalid_username", "Use 3–20 letters, numbers, or underscores."));
    }
    if ["admin", "administrator", "moderator", "mod", "support", "system"].contains(&username.as_str()) {
        return Err(ApiError::bad_request("reserved_username", "That username is reserved."));
    }
    Ok(username)
}

fn immutable_username(current: &str, requested: Option<&str>) -> Result<String, ApiError> {
    let Some(requested) = requested.map(str::trim).filter(|value| !value.is_empty()) else { return Ok(current.to_string()) };
    let requested = validate_username(requested)?;
    if !requested.eq_ignore_ascii_case(current) {
        return Err(ApiError::new(StatusCode::CONFLICT, "username_locked", "Usernames cannot be changed after profile creation. Only an administrator can delete the profile."));
    }
    Ok(current.to_string())
}

fn consume_rate_limit(state: &mut ChatState, key: &str, max_requests: usize, window: Duration) -> bool {
    let now = Instant::now();
    let allowed = {
        let events = state.rate_windows.entry(key.to_string()).or_default();
        while events.front().is_some_and(|time| now.duration_since(*time) >= window) { events.pop_front(); }
        if events.len() >= max_requests { false } else { events.push_back(now); true }
    };
    if state.rate_windows.len() > 4096 {
        state.rate_windows.retain(|_, events| events.back().is_some_and(|time| now.duration_since(*time) < Duration::from_secs(3600)));
    }
    allowed
}

fn profile_for_user(state: &ChatState, user_id: UserId) -> Option<Profile> {
    state.sessions.values().find(|session| session.profile.id == user_id && session.expires_at > Instant::now()).map(|session| session.profile.clone())
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0)
}

fn unix_now_millis() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_millis().min(i64::MAX as u128) as i64).unwrap_or(0)
}

fn instant_from_epoch_millis(timestamp: i64) -> Instant {
    let now = Instant::now();
    let difference = timestamp.abs_diff(unix_now_millis()).min(SESSION_TTL_SECONDS * 1000);
    let duration = Duration::from_millis(difference);
    if timestamp >= unix_now_millis() { now.checked_add(duration).unwrap_or(now) }
    else { now.checked_sub(duration).unwrap_or(now) }
}

#[cfg(test)]
mod tests {
    use super::{consume_rate_limit, immutable_username, request_country, request_ip_hash, validate_username, AppState, ChatState};
    use axum::http::{HeaderMap, HeaderName, HeaderValue};
    use std::collections::{HashMap, HashSet};
    use std::path::PathBuf;
    use std::time::Duration;

    #[test]
    fn usernames_follow_the_profile_rules() {
        assert_eq!(validate_username("Camilla_5").unwrap(), "camilla_5");
        assert!(validate_username("ab").is_err());
        assert!(validate_username("not a name").is_err());
        assert!(validate_username("admin").is_err());
    }

    #[test]
    fn usernames_cannot_change_after_profile_creation() {
        assert_eq!(immutable_username("ratul", Some("Ratul")).unwrap(), "ratul");
        assert_eq!(immutable_username("ratul", None).unwrap(), "ratul");
        assert_eq!(immutable_username("ratul", Some(" ")).unwrap(), "ratul");
        assert_eq!(immutable_username("ratul", Some("new_name")).unwrap_err().code, "username_locked");
    }

    #[test]
    fn rate_limits_allow_only_the_configured_window_count() {
        let mut state = ChatState::default();
        assert!(consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
        assert!(consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
        assert!(!consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
    }

    #[test]
    fn cloudflare_client_ip_is_used_only_when_proxy_headers_are_trusted() {
        let headers = HeaderMap::from_iter([(HeaderName::from_static("cf-connecting-ip"), HeaderValue::from_static("203.0.113.10"))]);
        let trusted = AppState::new("https://strangerchat.help".to_string(), HashSet::new(), PathBuf::new(), PathBuf::new(), true, HashMap::new(), None);
        let untrusted = AppState::new("https://strangerchat.help".to_string(), HashSet::new(), PathBuf::new(), PathBuf::new(), false, HashMap::new(), None);
        let trusted_ip = super::hash_token("203.0.113.10");
        let untrusted_ip = super::hash_token("127.0.0.1");
        assert_eq!(request_ip_hash("127.0.0.1".to_string(), &headers, &trusted), Some(trusted_ip));
        assert_eq!(request_ip_hash("127.0.0.1".to_string(), &headers, &untrusted), Some(untrusted_ip));
        assert_eq!(request_ip_hash("127.0.0.1".to_string(), &HeaderMap::new(), &trusted), None);
    }

    #[test]
    fn cloudflare_country_is_validated_and_requires_trust() {
        let headers = HeaderMap::from_iter([(HeaderName::from_static("cf-ipcountry"), HeaderValue::from_static("bd"))]);
        let trusted = AppState::new("https://strangerchat.help".to_string(), HashSet::new(), PathBuf::new(), PathBuf::new(), true, HashMap::new(), None);
        let untrusted = AppState::new("https://strangerchat.help".to_string(), HashSet::new(), PathBuf::new(), PathBuf::new(), false, HashMap::new(), None);
        assert_eq!(request_country(&headers, &trusted), "BD");
        assert_eq!(request_country(&headers, &untrusted), "ZZ");
    }
}
