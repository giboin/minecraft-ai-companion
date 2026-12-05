//! The MindServer of the Rust bot: the contract of `src/mindcraft/mindserver.js`, for one bot. The
//! clients (the web page, the desktop app, `scripts/ask.ts`) only know its socket events and its HTTP
//! routes, so they drive this bot as they drive the Node one, with no Node server beside it.
//!
//! The Node MindServer is a hub between agent processes; here the one agent lives in the same process,
//! so what the hub relayed to "the agent's socket" is handed over a channel (`Ask`) and what the agent
//! emitted comes back over another (`Tell`). The server has a thread and a runtime of its own: the bot's
//! thread stops at every question it puts to its body, and a client must not wait on that.
//!
//! Not served: creating, destroying or starting other agents (`create-agent`, `destroy-agent`,
//! `start-agent`) and the talk between bots (`chat-message`). This process is one bot.
use std::collections::HashSet;
use std::net::TcpListener as StdListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use anyhow::{Context, Result};
use axum::extract::Path as UrlPath;
use axum::http::{header, StatusCode};
use axum::response::IntoResponse;
use axum::routing::get;
use serde_json::{json, Value};
use socketioxide::extract::{AckSender, Data, SocketRef};
use socketioxide::SocketIo;
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver, UnboundedSender};
use tokio::sync::oneshot;
use tower_http::services::ServeDir;

/// The room of the sockets that asked for the bot's state every second (`listen-to-agents`).
const LISTENERS: &str = "listeners";
/// How long the texture route waits for the bot's thread, which may be in the middle of a gesture.
const TEXTURE_WITHIN: Duration = Duration::from_secs(5);

/// What a client asks of the bot.
pub enum Ask {
    /// `send-message`: a player's words, as if said in the game.
    Message { from: String, message: String },
    /// `restart-agent`, or new settings to start again with.
    Restart,
    /// `stop-agent`, `stop-all-agents`, `shutdown`.
    Stop,
    /// The picture of an item, which only the body can find (`minecraft-assets` is a Node package).
    Texture { name: String, reply: oneshot::Sender<Option<Vec<u8>>> },
}

/// What the bot has to tell every client.
pub enum Tell {
    /// A record of the monitor (`companion-event`).
    Event(Value),
    /// A line the bot said (`bot-output`).
    Output(String),
    /// The state of the bot, for those that listen (`state-update`).
    State(Value),
    /// The status of the bot changed: every client is told again (`agents-status`).
    Status,
}

/// What both threads read: small, and never held across anything that waits.
pub struct Shared {
    pub name: String,
    /// The bot is in the game with its companion loop up (`companion-ping`).
    pub ready: AtomicBool,
    pub in_game: AtomicBool,
    /// Somebody listens to the state: the bot's thread only works it out then.
    pub listened: AtomicBool,
    /// The settings a client may read and replace; the bot starts again with them.
    pub settings: Mutex<Value>,
    listeners: Mutex<HashSet<String>>,
}

impl Shared {
    fn status(&self) -> Value {
        // The agent has no socket to lose here: it is this process.
        json!([{ "name": self.name, "in_game": self.in_game.load(Ordering::Relaxed), "viewerPort": 3000, "socket_connected": true }])
    }
}

/// The bot's end of the server.
#[derive(Clone)]
pub struct MindServer {
    pub shared: Arc<Shared>,
    tell: UnboundedSender<Tell>,
}

impl MindServer {
    pub fn tell(&self, message: Tell) {
        // A server that is gone has no client left to tell.
        let _ = self.tell.send(message);
    }

    pub fn set_ready(&self, ready: bool) {
        self.shared.ready.store(ready, Ordering::Relaxed);
    }

    pub fn set_in_game(&self, in_game: bool) {
        self.shared.in_game.store(in_game, Ordering::Relaxed);
        self.tell(Tell::Status);
    }
}

/// Open the server on `port`. The port is taken here, before anything else starts: when the Node
/// MindServer (or another bot) holds it, that is said at once and not found out by a silent client.
pub fn start(name: &str, port: u16, root: &Path, settings: Value) -> Result<(MindServer, UnboundedReceiver<Ask>)> {
    let taken = || format!("the MindServer port {port} is taken: is the Node bot running? (settings.js, mindserver_port, or MINDSERVER_PORT)");
    // "localhost" is one address or the other depending on who asks (Node asks for ::1 first): both are listened on.
    let mut listeners = vec![StdListener::bind(("127.0.0.1", port)).with_context(taken)?];
    match StdListener::bind(("::1", port)) {
        Ok(listener) => listeners.push(listener),
        Err(error) if error.kind() == std::io::ErrorKind::AddrInUse => return Err(error).with_context(taken),
        // A machine without IPv6 has one localhost.
        Err(_) => {}
    }
    for listener in &listeners {
        listener.set_nonblocking(true)?;
    }
    let shared = Arc::new(Shared {
        name: name.to_string(),
        ready: AtomicBool::new(false),
        in_game: AtomicBool::new(false),
        listened: AtomicBool::new(false),
        settings: Mutex::new(settings),
        listeners: Mutex::new(HashSet::new()),
    });
    let (ask, asked) = unbounded_channel();
    let (tell, told) = unbounded_channel();
    let server = MindServer { shared: shared.clone(), tell };
    let root = root.to_path_buf();
    std::thread::Builder::new().name("mindserver".to_string()).spawn(move || {
        let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
            Ok(runtime) => runtime,
            Err(error) => return eprintln!("The MindServer could not start: {error}"),
        };
        if let Err(error) = runtime.block_on(serve(listeners, shared, ask, told, root)) {
            eprintln!("The MindServer stopped: {error}");
        }
    })?;
    println!("MindServer running on port {port} on host localhost");
    Ok((server, asked))
}

async fn serve(listeners: Vec<StdListener>, shared: Arc<Shared>, ask: UnboundedSender<Ask>, mut told: UnboundedReceiver<Tell>, root: PathBuf) -> Result<()> {
    let (layer, io) = SocketIo::new_layer();

    {
        let shared = shared.clone();
        let ask = ask.clone();
        io.ns("/", async move |socket: SocketRef| connected(socket, shared, ask));
    }

    let spec_path = root.join("src/mindcraft/settings_spec.json");
    let texture_ask = ask.clone();
    let texture_shared = shared.clone();
    let app = axum::Router::new()
        // the settings a client may give to an agent: every client builds its form from it
        .route(
            "/settings_spec.json",
            get(async move || match tokio::fs::read(&spec_path).await {
                Ok(spec) => ([(header::CONTENT_TYPE, "application/json")], spec).into_response(),
                Err(_) => StatusCode::NOT_FOUND.into_response(),
            }),
        )
        .route(
            "/assets/item/{agent}/{file}",
            get(async move |UrlPath((agent, file)): UrlPath<(String, String)>| {
                let name = file.strip_suffix(".png").unwrap_or(&file).to_string();
                let found = if agent == texture_shared.name { texture(&texture_ask, name).await } else { None };
                match found {
                    Some(png) => ([(header::CONTENT_TYPE, "image/png")], png).into_response(),
                    None => (StatusCode::NOT_FOUND, [(header::CONTENT_TYPE, "image/svg+xml")], NO_TEXTURE).into_response(),
                }
            }),
        )
        // the web client, a static page
        .fallback_service(ServeDir::new(root.join("src/mindcraft/web_client")))
        .layer(layer);

    let relay = async {
        while let Some(message) = told.recv().await {
            // A client that left between two messages is nobody's loss.
            let _ = match message {
                Tell::Event(event) => io.emit("companion-event", &(&shared.name, event)).await,
                Tell::Output(line) => io.emit("bot-output", &(&shared.name, line)).await,
                Tell::State(state) => io.to(LISTENERS).emit("state-update", &json!({ shared.name.as_str(): state })).await,
                Tell::Status => io.emit("agents-status", &(shared.status(),)).await,
            };
        }
    };

    let mut servers = tokio::task::JoinSet::new();
    for listener in listeners {
        let (listener, app) = (tokio::net::TcpListener::from_std(listener)?, app.clone());
        servers.spawn(async move { axum::serve(listener, app).await });
    }
    tokio::select! {
        served = servers.join_next() => match served {
            Some(Ok(Err(error))) => Err(error).context("the HTTP server failed"),
            _ => Ok(()),
        },
        // The bot dropped its end: the process is ending.
        () = relay => Ok(()),
    }
}

const NO_TEXTURE: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="100%" height="100%" fill="#444"/><text x="50%" y="55%" font-size="12" fill="#bbb" text-anchor="middle">?</text></svg>"##;

async fn texture(ask: &UnboundedSender<Ask>, name: String) -> Option<Vec<u8>> {
    let (reply, answer) = oneshot::channel();
    ask.send(Ask::Texture { name, reply }).ok()?;
    tokio::time::timeout(TEXTURE_WITHIN, answer).await.ok()?.ok()?
}

/// One client: what it may ask, event by event, as `mindserver.js` lists them.
fn connected(socket: SocketRef, shared: Arc<Shared>, ask: UnboundedSender<Ask>) {
    println!("Client connected");
    let _ = socket.emit("agents-status", &(shared.status(),));
    let ours = {
        let shared = shared.clone();
        move |agent: &str| agent == shared.name
    };

    socket.on("create-agent", async |ack: AckSender| {
        let _ = ack.send(&json!({ "success": false, "error": "The Rust bot is one agent: it is started with its profile, not created from a client." }));
    });

    {
        let shared = shared.clone();
        socket.on("get-settings", async move |Data(agent): Data<String>, ack: AckSender| {
            let answer = if agent == shared.name { json!({ "settings": *shared.settings.lock().unwrap() }) } else { json!({ "error": format!("Agent '{agent}' not found.") }) };
            let _ = ack.send(&answer);
        });
    }

    {
        let (shared, ask, ours) = (shared.clone(), ask.clone(), ours.clone());
        socket.on("set-agent-settings", async move |Data((agent, settings)): Data<(String, Value)>| {
            if !ours(&agent) {
                return;
            }
            *shared.settings.lock().unwrap() = settings;
            let _ = ask.send(Ask::Restart);
        });
    }

    {
        let (ask, ours) = (ask.clone(), ours.clone());
        socket.on("restart-agent", async move |Data(agent): Data<String>| {
            println!("Restarting agent: {agent}");
            if ours(&agent) {
                let _ = ask.send(Ask::Restart);
            }
        });
    }

    {
        let (ask, ours) = (ask.clone(), ours.clone());
        socket.on("stop-agent", async move |Data(agent): Data<String>| {
            if ours(&agent) {
                let _ = ask.send(Ask::Stop);
            }
        });
    }
    for event in ["stop-all-agents", "shutdown"] {
        let ask = ask.clone();
        socket.on(event, async move || {
            println!("Shutting down");
            let _ = ask.send(Ask::Stop);
        });
    }

    {
        let (ask, ours) = (ask.clone(), ours.clone());
        socket.on("send-message", async move |Data((agent, data)): Data<(String, Value)>| {
            if !ours(&agent) {
                return println!("Agent {agent} not in game, cannot send message via MindServer.");
            }
            let text = |key: &str| data.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
            let _ = ask.send(Ask::Message { from: text("from"), message: text("message") });
        });
    }

    // readiness, for tools that drive a bot from outside (scripts/ask.ts)
    {
        let (shared, ours) = (shared.clone(), ours.clone());
        socket.on("companion-ping", async move |Data(agent): Data<String>, ack: AckSender| {
            let _ = ack.send(&json!({ "ready": ours(&agent) && shared.ready.load(Ordering::Relaxed) }));
        });
    }

    {
        let shared = shared.clone();
        socket.on("listen-to-agents", async move |socket: SocketRef| {
            socket.join(LISTENERS);
            shared.listeners.lock().unwrap().insert(socket.id.to_string());
            shared.listened.store(true, Ordering::Relaxed);
        });
    }

    socket.on_disconnect(async move |socket: SocketRef| {
        let mut listeners = shared.listeners.lock().unwrap();
        listeners.remove(&socket.id.to_string());
        shared.listened.store(!listeners.is_empty(), Ordering::Relaxed);
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a client does, in the client's own language: the socket.io client of the repository, as `scripts/ask.ts` uses it.
    const CLIENT: &str = r#"
        import { io } from 'socket.io-client';
        const port = process.argv[2];
        const socket = io(`http://localhost:${port}`);
        const out = {};
        socket.on('agents-status', agents => { out.agents ??= agents; });
        socket.on('connect_error', err => { console.log(JSON.stringify({ error: String(err), out })); process.exit(1); });
        socket.once('connect', async () => {
            out.before = await socket.emitWithAck('companion-ping', 'andy');
            out.stranger = await socket.emitWithAck('companion-ping', 'steve');
            out.settings = await socket.emitWithAck('get-settings', 'andy');
            out.unknown = await socket.emitWithAck('get-settings', 'steve');
            out.spec = await (await fetch(`http://localhost:${port}/settings_spec.json`)).json().then(spec => Object.keys(spec).length > 3);
            out.texture = (await fetch(`http://localhost:${port}/assets/item/andy/stick.png`)).headers.get('content-type');
            socket.on('companion-event', (name, event) => {
                out.event = [name, event];
                console.log(JSON.stringify(out));
                process.exit(0);
            });
            socket.emit('send-message', 'andy', { from: 'liandrox', message: 'hello there' });
        });
        setTimeout(() => { console.log(JSON.stringify({ error: 'timeout', out })); process.exit(1); }, 15000);
    "#;

    fn repository() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..").canonicalize().unwrap()
    }

    #[test]
    fn a_socket_io_client_pings_reads_the_settings_talks_to_the_bot_and_hears_it() {
        let root = repository();
        if !root.join("node_modules/socket.io-client").is_dir() {
            eprintln!("skipped: the repository's node_modules are not installed");
            return;
        }
        // A port nobody holds: taken, read, and given back to be taken again by the server.
        let port = StdListener::bind(("127.0.0.1", 0)).unwrap().local_addr().unwrap().port();
        let (server, mut asked) = start("andy", port, &root, json!({ "port": 55916 })).unwrap();
        server.set_ready(true);

        // The bot's side, as its loop of events would play it: a message heard is answered by an event, a texture by a picture.
        let bot = std::thread::spawn(move || {
            let mut heard = None;
            while let Some(ask) = asked.blocking_recv() {
                match ask {
                    Ask::Texture { reply, .. } => drop(reply.send(Some(vec![0x89, b'P', b'N', b'G']))),
                    Ask::Message { from, message } => {
                        heard = Some((from, message));
                        server.tell(Tell::Event(json!({ "type": "settled", "level": "info" })));
                        break;
                    }
                    Ask::Restart | Ask::Stop => break,
                }
            }
            // The server lives as long as its bot holds its end: handed back, not dropped with the thread.
            (heard, server)
        });

        // Under the repository, where Node finds the client's package.
        let script = root.join(format!("node_modules/.mindserver_test_{port}.mjs"));
        std::fs::write(&script, CLIENT).unwrap();
        let output = std::process::Command::new(std::env::var("NODE").unwrap_or_else(|_| "node".to_string())).arg(&script).arg(port.to_string()).output();
        std::fs::remove_file(&script).unwrap();
        let output = output.expect("node runs the client");
        let said: Value = serde_json::from_slice(&output.stdout).unwrap_or_else(|_| panic!("the client said {:?} {:?}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr)));

        assert_eq!(said["agents"], json!([{ "name": "andy", "in_game": false, "viewerPort": 3000, "socket_connected": true }]), "{said}");
        assert_eq!(said["before"], json!({ "ready": true }));
        assert_eq!(said["stranger"], json!({ "ready": false }));
        assert_eq!(said["settings"], json!({ "settings": { "port": 55916 } }));
        assert_eq!(said["unknown"], json!({ "error": "Agent 'steve' not found." }));
        assert_eq!(said["spec"], json!(true));
        assert_eq!(said["texture"], json!("image/png"));
        assert_eq!(said["event"], json!(["andy", { "type": "settled", "level": "info" }]));
        assert_eq!(bot.join().unwrap().0, Some(("liandrox".to_string(), "hello there".to_string())));
    }
}
