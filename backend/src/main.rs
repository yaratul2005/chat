use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
    routing::get,
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::{
    collections::{HashMap, VecDeque},
    net::SocketAddr,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::sync::{mpsc, Mutex};
use tower_http::{
    cors::CorsLayer,
    services::{ServeDir, ServeFile},
};

type ClientId = u64;
type Tx = mpsc::UnboundedSender<ServerEvent>;

#[derive(Clone)]
struct AppState {
    next_id: Arc<AtomicU64>,
    inner: Arc<Mutex<MatchmakerState>>,
}

#[derive(Default)]
struct MatchmakerState {
    clients: HashMap<ClientId, ClientEntry>,
    waiting: VecDeque<ClientId>,
    pairs: HashMap<ClientId, ClientId>,
}

struct ClientEntry {
    tx: Tx,
    interests: Vec<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ClientEvent {
    FindMatch {
        #[serde(default)]
        interests: Vec<String>,
    },
    Message {
        text: String,
    },
    Typing {
        is_typing: bool,
    },
    Skip,
    Ping,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum ServerEvent {
    Queued {
        position: usize,
        online_users: usize,
    },
    Matched {
        session_id: String,
        common_interests: Vec<String>,
    },
    Message {
        from: &'static str,
        text: String,
        ts: u64,
    },
    Typing {
        is_typing: bool,
    },
    StrangerLeft,
    Pong,
}

#[derive(Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    engine: &'static str,
    online_users: usize,
}

impl AppState {
    fn new() -> Self {
        Self {
            next_id: Arc::new(AtomicU64::new(1)),
            inner: Arc::new(Mutex::new(MatchmakerState::default())),
        }
    }
}

#[tokio::main]
async fn main() {
    let state = AppState::new();

    let static_dir =
        std::env::var("STATIC_DIR").unwrap_or_else(|_| "../frontend/dist".to_string());
    let index_file = format!("{static_dir}/index.html");
    let spa_service = ServeDir::new(&static_dir).not_found_service(ServeFile::new(index_file));

    let app = Router::new()
        .route("/health", get(health))
        .route("/ws", get(ws_handler))
        .fallback_service(spa_service)
        .layer(CorsLayer::permissive())
        .with_state(state);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(8080);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("strangerchat.help Rust engine listening on http://{addr}");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("failed to bind TCP listener");
    axum::serve(listener, app).await.expect("server error");
}

async fn health(State(state): State<AppState>) -> Json<HealthResponse> {
    let online_users = state.inner.lock().await.clients.len();
    Json(HealthResponse {
        status: "ok",
        service: "strangerchat.help",
        engine: "rust-axum-tokio",
        online_users,
    })
}

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(mut socket: WebSocket, state: AppState) {
    let client_id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let (tx, mut rx) = mpsc::unbounded_channel::<ServerEvent>();

    {
        let mut guard = state.inner.lock().await;
        guard.clients.insert(
            client_id,
            ClientEntry {
                tx: tx.clone(),
                interests: Vec::new(),
            },
        );
    }

    loop {
        tokio::select! {
            incoming = socket.recv() => {
                match incoming {
                    Some(Ok(Message::Text(raw))) => {
                        if let Ok(event) = serde_json::from_str::<ClientEvent>(&raw) {
                            handle_client_event(client_id, event, &state).await;
                        }
                    }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    _ => {}
                }
            }
            outgoing = rx.recv() => {
                match outgoing {
                    Some(event) => {
                        if let Ok(json) = serde_json::to_string(&event) {
                            if socket.send(Message::Text(json.into())).await.is_err() {
                                break;
                            }
                        }
                    }
                    None => break,
                }
            }
        }
    }

    cleanup_client(client_id, &state).await;
}

async fn handle_client_event(client_id: ClientId, event: ClientEvent, state: &AppState) {
    match event {
        ClientEvent::FindMatch { interests } => {
            unpair_client(client_id, state, true).await;
            enqueue_or_match(client_id, interests, state).await;
        }
        ClientEvent::Skip => {
            let interests = {
                let guard = state.inner.lock().await;
                guard
                    .clients
                    .get(&client_id)
                    .map(|c| c.interests.clone())
                    .unwrap_or_default()
            };
            unpair_client(client_id, state, true).await;
            enqueue_or_match(client_id, interests, state).await;
        }
        ClientEvent::Message { text } => {
            let trimmed = text.trim();
            if trimmed.is_empty() {
                return;
            }
            let clipped: String = trimmed.chars().take(2000).collect();
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs())
                .unwrap_or(0);

            let guard = state.inner.lock().await;
            if let Some(&peer_id) = guard.pairs.get(&client_id) {
                if let Some(peer) = guard.clients.get(&peer_id) {
                    let _ = peer.tx.send(ServerEvent::Message {
                        from: "stranger",
                        text: clipped,
                        ts,
                    });
                }
            }
        }
        ClientEvent::Typing { is_typing } => {
            let guard = state.inner.lock().await;
            if let Some(&peer_id) = guard.pairs.get(&client_id) {
                if let Some(peer) = guard.clients.get(&peer_id) {
                    let _ = peer.tx.send(ServerEvent::Typing { is_typing });
                }
            }
        }
        ClientEvent::Ping => {
            let guard = state.inner.lock().await;
            if let Some(client) = guard.clients.get(&client_id) {
                let _ = client.tx.send(ServerEvent::Pong);
            }
        }
    }
}

async fn enqueue_or_match(client_id: ClientId, interests: Vec<String>, state: &AppState) {
    let mut guard = state.inner.lock().await;
    if let Some(entry) = guard.clients.get_mut(&client_id) {
        entry.interests = interests.clone();
    } else {
        return;
    }

    guard.waiting.retain(|&id| id != client_id);

    // Prefer a waiting peer with overlapping interests; otherwise FIFO.
    let mut chosen_idx: Option<usize> = None;
    for (idx, &candidate_id) in guard.waiting.iter().enumerate() {
        if candidate_id == client_id {
            continue;
        }
        if let Some(candidate) = guard.clients.get(&candidate_id) {
            let has_overlap = !interests.is_empty()
                && candidate
                    .interests
                    .iter()
                    .any(|tag| interests.iter().any(|t| t.eq_ignore_ascii_case(tag)));
            if has_overlap {
                chosen_idx = Some(idx);
                break;
            }
        }
    }
    if chosen_idx.is_none() && !guard.waiting.is_empty() {
        chosen_idx = Some(0);
    }

    if let Some(idx) = chosen_idx {
        if let Some(peer_id) = guard.waiting.remove(idx) {
            guard.pairs.insert(client_id, peer_id);
            guard.pairs.insert(peer_id, client_id);

            let peer_interests = guard
                .clients
                .get(&peer_id)
                .map(|c| c.interests.clone())
                .unwrap_or_default();
            let common: Vec<String> = interests
                .into_iter()
                .filter(|t| peer_interests.iter().any(|p| p.eq_ignore_ascii_case(t)))
                .collect();

            let session_id = format!("sc-{client_id}-{peer_id}");
            let matched = ServerEvent::Matched {
                session_id,
                common_interests: common,
            };

            if let Some(c) = guard.clients.get(&client_id) {
                let _ = c.tx.send(matched.clone());
            }
            if let Some(p) = guard.clients.get(&peer_id) {
                let _ = p.tx.send(matched);
            }
            return;
        }
    }

    guard.waiting.push_back(client_id);
    let position = guard.waiting.len();
    let online_users = guard.clients.len();
    if let Some(c) = guard.clients.get(&client_id) {
        let _ = c.tx.send(ServerEvent::Queued {
            position,
            online_users,
        });
    }
}

async fn unpair_client(client_id: ClientId, state: &AppState, notify_peer: bool) {
    let mut guard = state.inner.lock().await;
    guard.waiting.retain(|&id| id != client_id);
    if let Some(peer_id) = guard.pairs.remove(&client_id) {
        guard.pairs.remove(&peer_id);
        if notify_peer {
            if let Some(peer) = guard.clients.get(&peer_id) {
                let _ = peer.tx.send(ServerEvent::StrangerLeft);
            }
        }
    }
}

async fn cleanup_client(client_id: ClientId, state: &AppState) {
    unpair_client(client_id, state, true).await;
    let mut guard = state.inner.lock().await;
    guard.clients.remove(&client_id);
}
