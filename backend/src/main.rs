use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        ConnectInfo, DefaultBodyLimit, Path, Query, State,
    },
    http::{
        header::{COOKIE, ORIGIN, SET_COOKIE},
        HeaderMap, StatusCode,
    },
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use getrandom::fill as random_fill;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet, VecDeque},
    net::SocketAddr,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncWriteExt, sync::{mpsc, Mutex}};
use tower_http::services::{ServeDir, ServeFile};

type ClientId = u64;
type UserId = u64;
type Tx = mpsc::Sender<ServerEvent>;

#[derive(Clone)]
struct AppState {
    next_client_id: Arc<AtomicU64>,
    next_user_id: Arc<AtomicU64>,
    next_report_id: Arc<AtomicU64>,
    inner: Arc<Mutex<MatchmakerState>>,
    allowed_origins: Arc<HashSet<String>>,
    secure_cookie: bool,
    trust_proxy_headers: bool,
    reports_path: Arc<PathBuf>,
}

#[derive(Default)]
struct MatchmakerState {
    clients: HashMap<ClientId, ClientEntry>,
    waiting: VecDeque<ClientId>,
    pairs: HashMap<ClientId, ClientId>,
    sessions: HashMap<String, StoredSession>,
    blocks: HashSet<(UserId, UserId)>,
    restricted_users: HashSet<UserId>,
    rate_windows: HashMap<String, VecDeque<Instant>>,
}

#[derive(Clone)]
struct StoredSession {
    profile: Profile,
    expires_at: Instant,
}

#[derive(Clone, Serialize)]
struct Profile {
    id: UserId,
    username: String,
    age: u8,
    gender: String,
    country: String,
    online: bool,
}

struct ClientEntry {
    tx: Tx,
    user_id: UserId,
    session_hash: String,
    interests: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientEvent {
    FindMatch {
        #[serde(default)]
        interests: Vec<String>,
        #[serde(default)]
        target_user_id: Option<UserId>,
    },
    Message { text: String },
    Typing { is_typing: bool },
    Skip,
    Ping,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServerEvent {
    Queued { position: usize, online_users: usize },
    Matched {
        session_id: String,
        common_interests: Vec<String>,
        peer: Profile,
    },
    Message { from: &'static str, text: String, ts: u64 },
    Typing { is_typing: bool },
    StrangerLeft,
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

#[derive(Deserialize)]
struct ReportRequest {
    reason: String,
    note: Option<String>,
}

#[derive(Serialize)]
struct ReportRecord {
    report_id: u64,
    reporter_id: UserId,
    target_id: UserId,
    reason: String,
    note: Option<String>,
    created_at: u64,
}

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
    fn new(public_origin: String, allowed_origins: HashSet<String>, reports_path: PathBuf, trust_proxy_headers: bool) -> Self {
        Self {
            next_client_id: Arc::new(AtomicU64::new(1)),
            next_user_id: Arc::new(AtomicU64::new(1)),
            next_report_id: Arc::new(AtomicU64::new(1)),
            inner: Arc::new(Mutex::new(MatchmakerState::default())),
            allowed_origins: Arc::new(allowed_origins),
            secure_cookie: public_origin.starts_with("https://"),
            trust_proxy_headers,
            reports_path: Arc::new(reports_path),
        }
    }
}

#[tokio::main]
async fn main() {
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
    let trust_proxy_headers = std::env::var("TRUST_CLOUDFLARE_HEADERS").is_ok_and(|value| value.eq_ignore_ascii_case("true"));
    let state = AppState::new(public_origin.clone(), allowed_origins, reports_path, trust_proxy_headers);
    let static_dir = std::env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend/dist".to_string());
    let index_file = format!("{static_dir}/index.html");
    let spa_service = ServeDir::new(&static_dir).not_found_service(ServeFile::new(index_file));

    let app = Router::new()
        .route("/health", get(health))
        .route("/healthz", get(health))
        .route("/readyz", get(health))
        .route("/api/v1/sessions", post(create_session))
        .route("/api/v1/me", put(update_me).get(get_me).delete(end_session))
        .route("/api/v1/users", get(list_users))
        .route("/api/v1/inbox", get(list_inbox))
        .route("/api/v1/reports", post(create_report))
        .route("/api/v1/blocks/{user_id}", put(block_user).delete(unblock_user))
        .route("/ws", get(ws_handler))
        .fallback_service(spa_service)
        .layer(DefaultBodyLimit::max(16 * 1024))
        .with_state(state);

    let port: u16 = std::env::var("PORT").ok().and_then(|value| value.parse().ok()).unwrap_or(8080);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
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
    let gender = match input.gender.trim().to_ascii_lowercase().as_str() {
        "male" => "Male",
        "female" => "Female",
        _ => return Err(ApiError::bad_request("invalid_gender", "Choose Male or Female.")),
    };

    let request_ip = request_ip_hash(address.ip().to_string(), &headers, &state);
    let user_id = state.next_user_id.fetch_add(1, Ordering::Relaxed);
    let username = match input.username.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => validate_username(value)?,
        None => format!("user{:08}", user_id % 100_000_000),
    };
    let mut token_bytes = [0u8; 32];
    random_fill(&mut token_bytes).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "session_error", "Could not create a secure session."))?;
    let token = encode_hex(&token_bytes);
    let token_hash = hash_token(&token);

    let mut guard = state.inner.lock().await;
    let rate_key = format!("session:create:{request_ip}");
    if !consume_rate_limit(&mut guard, &rate_key, 5, Duration::from_secs(60)) {
        return Err(ApiError::rate_limited());
    }
    let now = Instant::now();
    guard.sessions.retain(|_, session| session.expires_at > now);
    if guard.sessions.values().any(|session| session.profile.username.eq_ignore_ascii_case(&username)) {
        return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is in use. Try another."));
    }
    let profile = Profile { id: user_id, username, age: input.age, gender: gender.to_string(), country: "ZZ".to_string(), online: true };
    guard.sessions.insert(token_hash, StoredSession { profile: profile.clone(), expires_at: now + Duration::from_secs(86_400) });
    drop(guard);

    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_session={token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400{secure}");
    Ok((StatusCode::CREATED, [(SET_COOKIE, cookie)], Json(json!({ "user": profile }))).into_response())
}

async fn get_me(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<Profile>, ApiError> {
    let profile = authenticated_profile(&headers, &state).await?;
    Ok(Json(profile))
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
    let token_hash = token_hash_from_headers(&headers).ok_or_else(ApiError::unauthorized)?;
    let mut guard = state.inner.lock().await;
    let current = guard.sessions.get(&token_hash).ok_or_else(ApiError::unauthorized)?.profile.clone();
    let username = match input.username.as_deref().map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => validate_username(value)?,
        None => current.username.clone(),
    };
    if guard.sessions.iter().any(|(key, session)| key != &token_hash && session.profile.username.eq_ignore_ascii_case(&username) && session.expires_at > Instant::now()) {
        return Err(ApiError::new(StatusCode::CONFLICT, "username_taken", "That username is in use. Try another."));
    }
    let session = guard.sessions.get_mut(&token_hash).ok_or_else(ApiError::unauthorized)?;
    session.profile.username = username;
    session.profile.age = input.age;
    session.profile.gender = gender.to_string();
    Ok(Json(json!({ "user": session.profile })))
}

async fn end_session(State(state): State<AppState>, headers: HeaderMap) -> Result<Response, ApiError> {
    ensure_origin(&headers, &state)?;
    let token_hash = token_hash_from_headers(&headers).ok_or_else(ApiError::unauthorized)?;
    let mut guard = state.inner.lock().await;
    let session = guard.sessions.remove(&token_hash).ok_or_else(ApiError::unauthorized)?;
    let user_id = session.profile.id;
    let client_ids = guard.clients.iter().filter_map(|(id, client)| (client.user_id == user_id).then_some(*id)).collect::<Vec<_>>();
    for client_id in client_ids {
        guard.waiting.retain(|waiting_id| *waiting_id != client_id);
        if let Some(peer_id) = guard.pairs.remove(&client_id) {
            guard.pairs.remove(&peer_id);
            if let Some(peer) = guard.clients.get(&peer_id) { let _ = peer.tx.try_send(ServerEvent::StrangerLeft); }
        }
        if let Some(client) = guard.clients.remove(&client_id) { let _ = client.tx.try_send(ServerEvent::SessionEnded); }
    }
    let secure = if state.secure_cookie { "; Secure" } else { "" };
    let cookie = format!("sc_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0{secure}");
    Ok((StatusCode::OK, [(SET_COOKIE, cookie)], Json(json!({ "ok": true }))).into_response())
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
    for client_id in &guard.waiting {
        let Some(client) = guard.clients.get(client_id) else { continue };
        if client.user_id == current.id || !user_ids.insert(client.user_id) { continue; }
        if guard.blocks.contains(&(current.id, client.user_id)) || guard.blocks.contains(&(client.user_id, current.id)) { continue; }
        let Some(profile) = profile_for_user(&guard, client.user_id) else { continue };
        if query.gender.as_deref().is_some_and(|gender| !profile.gender.eq_ignore_ascii_case(gender)) { continue; }
        users.push(profile);
    }
    let online_count = users.len();
    Ok(Json(UsersResponse { users, online_count }))
}

async fn list_inbox(State(state): State<AppState>, headers: HeaderMap) -> Result<Json<InboxResponse>, ApiError> {
    let current = authenticated_profile(&headers, &state).await?;
    let guard = state.inner.lock().await;
    let mut user_ids = HashSet::new();
    let mut conversations = Vec::new();
    for (client_id, client) in &guard.clients {
        if client.user_id != current.id { continue; }
        let Some(peer_id) = guard.pairs.get(client_id) else { continue };
        let Some(peer) = guard.clients.get(peer_id) else { continue };
        if !user_ids.insert(peer.user_id) { continue; }
        if guard.blocks.contains(&(current.id, peer.user_id)) || guard.blocks.contains(&(peer.user_id, current.id)) { continue; }
        if let Some(profile) = profile_for_user(&guard, peer.user_id) { conversations.push(profile); }
    }
    Ok(Json(InboxResponse { conversations }))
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

    let target_id = {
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
        target
            .ok_or_else(|| ApiError::new(StatusCode::CONFLICT, "no_active_chat", "Reports are available during an active chat."))?
    };
    let record = ReportRecord {
        report_id: state.next_report_id.fetch_add(1, Ordering::Relaxed),
        reporter_id: reporter.id,
        target_id,
        reason: reason.to_string(),
        note,
        created_at: SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0),
    };
    let mut file = tokio::fs::OpenOptions::new().create(true).append(true).open(state.reports_path.as_ref()).await
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "report_storage_unavailable", "The report could not be saved. Please try again."))?;
    let mut encoded = serde_json::to_vec(&record).map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "report_error", "The report could not be saved."))?;
    encoded.push(b'\n');
    file.write_all(&encoded).await.map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "report_storage_unavailable", "The report could not be saved. Please try again."))?;
    if reason.eq_ignore_ascii_case("Looks under 18") {
        let mut guard = state.inner.lock().await;
        guard.restricted_users.insert(target_id);
        let client_ids = guard.clients.iter().filter_map(|(id, client)| (client.user_id == target_id).then_some(*id)).collect::<Vec<_>>();
        for client_id in client_ids {
            guard.waiting.retain(|waiting| *waiting != client_id);
            if let Some(peer_id) = guard.pairs.remove(&client_id) { guard.pairs.remove(&peer_id); if let Some(peer) = guard.clients.get(&peer_id) { let _ = peer.tx.try_send(ServerEvent::StrangerLeft); } }
            if let Some(client) = guard.clients.remove(&client_id) { let _ = client.tx.try_send(ServerEvent::SessionEnded); }
        }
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
            if let Some(peer) = guard.clients.get(&peer_id) { let _ = peer.tx.try_send(ServerEvent::StrangerLeft); }
            if let Some(client) = guard.clients.get(&client_id) { let _ = client.tx.try_send(ServerEvent::StrangerLeft); }
        }
    }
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
    let user_id = {
        let mut guard = state.inner.lock().await;
        let Some(session) = guard.sessions.get(&session_hash) else { return ApiError::unauthorized().into_response() };
        if session.expires_at <= Instant::now() { return ApiError::unauthorized().into_response(); }
        let user_id = session.profile.id;
        if guard.restricted_users.contains(&user_id) { return ApiError::new(StatusCode::FORBIDDEN, "restricted_pending_review", "This session is temporarily restricted while a safety report is reviewed.").into_response(); }
        if !consume_rate_limit(&mut guard, &format!("ws:{user_id}:{}", address.ip()), 10, Duration::from_secs(60)) {
            return ApiError::rate_limited().into_response();
        }
        if guard.clients.values().any(|client| client.user_id == user_id) {
            return (StatusCode::CONFLICT, Json(json!({ "error": { "code": "already_connected", "message": "This session already has an active chat connection." } }))).into_response();
        }
        user_id
    };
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
        if valid_session { guard.clients.insert(client_id, ClientEntry { tx, user_id, session_hash: session_hash.clone(), interests: Vec::new() }); }
        valid_session
    };
    if !valid_session { let _ = socket.send(Message::Close(None)).await; return; }

    loop {
        tokio::select! {
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Text(raw))) => {
                    if raw.len() > 8 * 1024 { break; }
                    if let Ok(event) = serde_json::from_str::<ClientEvent>(&raw) {
                        handle_client_event(client_id, event, &state).await;
                    }
                }
                Some(Ok(Message::Close(_))) | None => break,
                Some(Err(_)) => break,
                _ => {}
            },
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
        ClientEvent::FindMatch { interests, target_user_id } => {
            unpair_client(client_id, state, true).await;
            enqueue_or_match(client_id, sanitize_interests(interests), target_user_id, state).await;
        }
        ClientEvent::Skip => {
            let interests = {
                let guard = state.inner.lock().await;
                guard.clients.get(&client_id).map(|client| client.interests.clone()).unwrap_or_default()
            };
            unpair_client(client_id, state, true).await;
            enqueue_or_match(client_id, interests, None, state).await;
        }
        ClientEvent::Message { text } => {
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 2000 { return; }
            let mut guard = state.inner.lock().await;
            let Some(client) = guard.clients.get(&client_id) else { return };
            let sender_id = client.user_id;
            let session_hash = client.session_hash.clone();
            if !guard.sessions.get(&session_hash).is_some_and(|session| session.expires_at > Instant::now()) { return; }
            if !consume_rate_limit(&mut guard, &format!("message:{sender_id}"), 30, Duration::from_secs(10)) { return; }
            let Some(peer_id) = guard.pairs.get(&client_id).copied() else { return };
            let Some(peer_user_id) = guard.clients.get(&peer_id).map(|peer| peer.user_id) else { return };
            if guard.blocks.contains(&(sender_id, peer_user_id)) || guard.blocks.contains(&(peer_user_id, sender_id)) { return; }
            if let Some(peer) = guard.clients.get(&peer_id) {
                let _ = peer.tx.try_send(ServerEvent::Message { from: "stranger", text: trimmed.to_string(), ts: unix_now() });
            }
        }
        ClientEvent::Typing { is_typing } => {
            let guard = state.inner.lock().await;
            if let Some(peer_id) = guard.pairs.get(&client_id).copied() {
                if let Some(peer) = guard.clients.get(&peer_id) { let _ = peer.tx.try_send(ServerEvent::Typing { is_typing }); }
            }
        }
        ClientEvent::Ping => {
            let guard = state.inner.lock().await;
            if let Some(client) = guard.clients.get(&client_id) { let _ = client.tx.try_send(ServerEvent::Pong); }
        }
    }
}

async fn enqueue_or_match(client_id: ClientId, interests: Vec<String>, target_user_id: Option<UserId>, state: &AppState) {
    let mut guard = state.inner.lock().await;
    let Some(client_user_id) = guard.clients.get(&client_id).map(|client| client.user_id) else { return };
    if let Some(entry) = guard.clients.get_mut(&client_id) { entry.interests = interests.clone(); }
    guard.waiting.retain(|waiting_id| *waiting_id != client_id);

    let mut fallback_idx = None;
    let mut overlap_idx = None;
    let mut target_idx = None;
    for (idx, candidate_id) in guard.waiting.iter().enumerate() {
        let Some(candidate) = guard.clients.get(candidate_id) else { continue };
        if candidate.user_id == client_user_id
            || guard.blocks.contains(&(client_user_id, candidate.user_id))
            || guard.blocks.contains(&(candidate.user_id, client_user_id)) { continue; }
        if target_user_id == Some(candidate.user_id) { target_idx = Some(idx); break; }
        if fallback_idx.is_none() { fallback_idx = Some(idx); }
        if !interests.is_empty() && candidate.interests.iter().any(|tag| interests.iter().any(|interest| tag.eq_ignore_ascii_case(interest))) {
            overlap_idx = Some(idx);
            break;
        }
    }

    let chosen_idx = target_idx.or(overlap_idx).or_else(|| if target_user_id.is_none() { fallback_idx } else { None });
    if let Some(idx) = chosen_idx {
        if let Some(peer_id) = guard.waiting.remove(idx) {
            let Some(peer_user_id) = guard.clients.get(&peer_id).map(|peer| peer.user_id) else { return };
            let Some(peer_profile) = profile_for_user(&guard, peer_user_id) else { return };
            let Some(client_profile) = profile_for_user(&guard, client_user_id) else { return };
            guard.pairs.insert(client_id, peer_id);
            guard.pairs.insert(peer_id, client_id);
            let peer_interests = guard.clients.get(&peer_id).map(|peer| peer.interests.clone()).unwrap_or_default();
            let common = interests.iter().filter(|interest| peer_interests.iter().any(|tag| tag.eq_ignore_ascii_case(interest))).cloned().collect::<Vec<_>>();
            let session_id = format!("sc-{}-{}", client_id.min(peer_id), client_id.max(peer_id));
            if let Some(client) = guard.clients.get(&client_id) {
                let _ = client.tx.try_send(ServerEvent::Matched { session_id: session_id.clone(), common_interests: common.clone(), peer: peer_profile });
            }
            if let Some(peer) = guard.clients.get(&peer_id) {
                let _ = peer.tx.try_send(ServerEvent::Matched { session_id, common_interests: common, peer: client_profile });
            }
            return;
        }
    }
    if let Some(target_user_id) = target_user_id {
        if let Some(client) = guard.clients.get(&client_id) { let _ = client.tx.try_send(ServerEvent::Error { code: format!("user_unavailable:{target_user_id}") }); }
        return;
    }
    guard.waiting.push_back(client_id);
    let position = guard.waiting.len();
    let online_users = guard.clients.values().map(|client| client.user_id).collect::<HashSet<_>>().len();
    if let Some(client) = guard.clients.get(&client_id) { let _ = client.tx.try_send(ServerEvent::Queued { position, online_users }); }
}

async fn unpair_client(client_id: ClientId, state: &AppState, notify_peer: bool) {
    let mut guard = state.inner.lock().await;
    guard.waiting.retain(|waiting_id| *waiting_id != client_id);
    if let Some(peer_id) = guard.pairs.remove(&client_id) {
        guard.pairs.remove(&peer_id);
        if notify_peer {
            if let Some(peer) = guard.clients.get(&peer_id) { let _ = peer.tx.try_send(ServerEvent::StrangerLeft); }
        }
    }
}

async fn cleanup_client(client_id: ClientId, state: &AppState) {
    unpair_client(client_id, state, true).await;
    let mut guard = state.inner.lock().await;
    guard.clients.remove(&client_id);
}

async fn authenticated_profile(headers: &HeaderMap, state: &AppState) -> Result<Profile, ApiError> {
    let token_hash = token_hash_from_headers(headers).ok_or_else(ApiError::unauthorized)?;
    let guard = state.inner.lock().await;
    let session = guard.sessions.get(&token_hash).ok_or_else(ApiError::unauthorized)?;
    if session.expires_at <= Instant::now() { return Err(ApiError::unauthorized()); }
    if guard.restricted_users.contains(&session.profile.id) {
        return Err(ApiError::new(StatusCode::FORBIDDEN, "restricted_pending_review", "This session is temporarily restricted while a safety report is reviewed."));
    }
    Ok(session.profile.clone())
}

fn token_hash_from_headers(headers: &HeaderMap) -> Option<String> {
    let cookie = headers.get(COOKIE)?.to_str().ok()?;
    let token = cookie.split(';').filter_map(|item| item.trim().split_once('=')).find_map(|(name, value)| (name == "sc_session").then_some(value))?;
    if token.len() != 64 || !token.bytes().all(|byte| byte.is_ascii_hexdigit()) { return None; }
    Some(hash_token(token))
}

fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

fn request_ip_hash(remote: String, headers: &HeaderMap, state: &AppState) -> String {
    let ip = if state.trust_proxy_headers {
        headers.get("cf-connecting-ip").and_then(|value| value.to_str().ok()).filter(|value| value.parse::<std::net::IpAddr>().is_ok()).unwrap_or(&remote)
    } else { &remote };
    hash_token(ip)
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

fn consume_rate_limit(state: &mut MatchmakerState, key: &str, max_requests: usize, window: Duration) -> bool {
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

fn profile_for_user(state: &MatchmakerState, user_id: UserId) -> Option<Profile> {
    state.sessions.values().find(|session| session.profile.id == user_id && session.expires_at > Instant::now()).map(|session| session.profile.clone())
}

fn sanitize_interests(interests: Vec<String>) -> Vec<String> {
    interests.into_iter().take(8).map(|item| item.trim().chars().take(30).collect::<String>()).filter(|item| !item.is_empty()).collect()
}

fn unix_now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|duration| duration.as_secs()).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::{consume_rate_limit, validate_username, MatchmakerState};
    use std::time::Duration;

    #[test]
    fn usernames_follow_the_profile_rules() {
        assert_eq!(validate_username("Camilla_5").unwrap(), "camilla_5");
        assert!(validate_username("ab").is_err());
        assert!(validate_username("not a name").is_err());
        assert!(validate_username("admin").is_err());
    }

    #[test]
    fn rate_limits_allow_only_the_configured_window_count() {
        let mut state = MatchmakerState::default();
        assert!(consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
        assert!(consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
        assert!(!consume_rate_limit(&mut state, "test", 2, Duration::from_secs(10)));
    }
}
