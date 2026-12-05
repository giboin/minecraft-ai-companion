//! The socket to the body: calls that wait for their answer, and what the body tells unasked.
//!
//! Two kinds of call share the line. Reading the world is synchronous for the engine, as it is in
//! the Node bot where the world is an object in the same process: `ask` blocks the thread until the
//! body answers, a fraction of a millisecond later. A gesture lasts minutes: `run` is a future, and
//! the thread goes on with everything else meanwhile. A thread of its own reads the socket, so an
//! answer is never waited for by the one that would have to read it.
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use indexmap::IndexMap;
use serde_json::Value;
use tokio::sync::{mpsc as tokio_mpsc, oneshot};
use vocab::Stump;

use crate::protocol::{BodyEvent, FromBody, Port, ToBody};

/// How long the body may take to answer a question about the world before it is given up for dead.
/// Far above what a path search holds its thread for: this is for a body that hangs, not a slow one.
const ASK_TIMEOUT: Duration = Duration::from_secs(60);
/// Past this, a question held the bot's thread long enough to be told.
const SLOW_ASK: Duration = Duration::from_millis(300);

/// What comes up the line unasked.
#[derive(Debug)]
pub enum Incoming {
    Spawned { version: String, game_data: Value },
    Event(BodyEvent),
    /// The socket closed: the body is gone.
    Closed(String),
}

enum Waiter {
    Blocking(mpsc::Sender<Result<Value, String>>),
    Future(oneshot::Sender<Result<Value, String>>),
}

struct Shared {
    writer: Mutex<TcpStream>,
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, Waiter>>,
    /// The `mine` calls in progress, each told of the trees it begins.
    felling: Mutex<HashMap<u64, tokio_mpsc::UnboundedSender<Stump>>>,
}

/// One end of the line. Cheap to clone: every clone speaks on the same socket.
#[derive(Clone)]
pub struct Link {
    shared: Arc<Shared>,
}

/// The door the body knocks at: bound before the body is started, so that it can be told where.
pub struct Door {
    listener: TcpListener,
    token: String,
}

impl Door {
    /// Only this machine can reach it, and only who knows the token is let in.
    pub fn open() -> Result<Door> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).context("could not open a local socket for the body")?;
        let token = format!("{:016x}{:016x}", fastrand_u64(), fastrand_u64());
        Ok(Door { listener, token })
    }

    pub fn port(&self) -> u16 {
        self.listener.local_addr().map(|addr| addr.port()).unwrap_or(0)
    }

    pub fn token(&self) -> &str {
        &self.token
    }

    /// Wait for the body to connect and say hello. Gives the line, the settings of `settings.js` it
    /// read, and the channel on which everything it tells unasked arrives.
    pub fn admit(self, within: Duration) -> Result<(Link, IndexMap<String, Value>, tokio_mpsc::UnboundedReceiver<Incoming>)> {
        self.listener.set_nonblocking(true)?;
        let deadline = std::time::Instant::now() + within;
        let stream = loop {
            match self.listener.accept() {
                Ok((stream, _)) => break stream,
                Err(err) if err.kind() == std::io::ErrorKind::WouldBlock => {
                    if std::time::Instant::now() > deadline {
                        bail!("the body did not connect within {} s", within.as_secs());
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Err(err) => return Err(err).context("the body could not connect"),
            }
        };
        stream.set_nonblocking(false)?;
        stream.set_nodelay(true)?;
        let mut reader = BufReader::new(stream.try_clone()?);
        stream.set_read_timeout(Some(within))?;
        let mut line = String::new();
        reader.read_line(&mut line).context("the body connected and said nothing")?;
        stream.set_read_timeout(None)?;
        let settings = match serde_json::from_str::<FromBody>(&line).context("the body's first words were not a hello")? {
            FromBody::Hello { token, settings } if token == self.token => settings,
            FromBody::Hello { .. } => bail!("something that is not our body knocked at the socket"),
            other => bail!("the body's first words were not a hello: {other:?}"),
        };
        let shared = Arc::new(Shared { writer: Mutex::new(stream), next: AtomicU64::new(1), waiting: Mutex::new(HashMap::new()), felling: Mutex::new(HashMap::new()) });
        let (incoming, events) = tokio_mpsc::unbounded_channel();
        let for_reader = Arc::clone(&shared);
        std::thread::Builder::new().name("body-link".into()).spawn(move || read(reader, for_reader, incoming))?;
        Ok((Link { shared }, settings, events))
    }
}

/// A token nobody can guess from outside: the address of a fresh allocation and the clock, hashed.
fn fastrand_u64() -> u64 {
    use std::hash::{BuildHasher, Hasher};
    let mut hasher = std::collections::hash_map::RandomState::new().build_hasher();
    hasher.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0));
    hasher.finish()
}

fn read(mut reader: BufReader<TcpStream>, shared: Arc<Shared>, incoming: tokio_mpsc::UnboundedSender<Incoming>) {
    let mut line = String::new();
    let why = loop {
        line.clear();
        match reader.read_line(&mut line) {
            Ok(0) => break "the body closed the socket".to_string(),
            Err(err) => break format!("the socket to the body failed: {err}"),
            Ok(_) => {}
        }
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<FromBody>(&line) {
            Ok(FromBody::Result { id, ok, value, error }) => {
                shared.felling.lock().unwrap().remove(&id);
                let answer = if ok { Ok(value) } else { Err(error) };
                match shared.waiting.lock().unwrap().remove(&id) {
                    Some(Waiter::Blocking(waiter)) => drop(waiter.send(answer)),
                    Some(Waiter::Future(waiter)) => drop(waiter.send(answer)),
                    // Whoever asked stopped waiting.
                    None => {}
                }
            }
            Ok(FromBody::Event { event: BodyEvent::Felled { call, stump } }) => {
                if let Some(teller) = shared.felling.lock().unwrap().get(&call) {
                    drop(teller.send(stump));
                }
            }
            Ok(FromBody::Event { event }) => drop(incoming.send(Incoming::Event(event))),
            Ok(FromBody::Spawned { version, game_data }) => drop(incoming.send(Incoming::Spawned { version, game_data })),
            Ok(FromBody::Hello { .. }) => {}
            // A message this side does not know is a body newer than its head: said, and passed over.
            Err(err) => eprintln!("[bridge] a line from the body was not understood ({err}): {}", line.chars().take(200).collect::<String>()),
        }
    };
    // Nobody waits for an answer that will not come.
    for (_, waiter) in shared.waiting.lock().unwrap().drain() {
        match waiter {
            Waiter::Blocking(waiter) => drop(waiter.send(Err(why.clone()))),
            Waiter::Future(waiter) => drop(waiter.send(Err(why.clone()))),
        }
    }
    shared.felling.lock().unwrap().clear();
    drop(incoming.send(Incoming::Closed(why)));
}

impl Link {
    pub fn send(&self, message: &ToBody) -> Result<()> {
        let mut line = serde_json::to_string(message)?;
        line.push('\n');
        self.shared.writer.lock().unwrap().write_all(line.as_bytes()).context("could not write to the body")
    }

    fn call(&self, port: Port, method: &str, args: Vec<Value>, waiter: Waiter) -> Result<u64> {
        let id = self.shared.next.fetch_add(1, Ordering::Relaxed);
        self.shared.waiting.lock().unwrap().insert(id, waiter);
        if let Err(err) = self.send(&ToBody::Call { id, port, method: method.to_string(), args }) {
            self.shared.waiting.lock().unwrap().remove(&id);
            return Err(err);
        }
        Ok(id)
    }

    /// Ask and wait on the spot: for reading the world.
    pub fn ask(&self, port: Port, method: &str, args: Vec<Value>) -> Result<Value> {
        let (waiter, answer) = mpsc::channel();
        let asked = std::time::Instant::now();
        let id = self.call(port, method, args, Waiter::Blocking(waiter))?;
        let answer = answer.recv_timeout(ASK_TIMEOUT);
        // Nothing else happens on this side while it waits: a question that takes long is worth a line.
        if asked.elapsed() > SLOW_ASK {
            eprintln!("[bridge] {port:?}.{method} took {} ms to answer", asked.elapsed().as_millis());
        }
        match answer {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(error)) => Err(anyhow!("{port:?}.{method}: {error}")),
            Err(_) => {
                self.shared.waiting.lock().unwrap().remove(&id);
                Err(anyhow!("{port:?}.{method}: the body did not answer within {} s", ASK_TIMEOUT.as_secs()))
            }
        }
    }

    /// Ask, and go on with something else until the answer comes: for a gesture.
    pub async fn run(&self, port: Port, method: &str, args: Vec<Value>) -> Result<Value> {
        let (waiter, answer) = oneshot::channel();
        self.call(port, method, args, Waiter::Future(waiter))?;
        match answer.await {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(error)) => Err(anyhow!("{port:?}.{method}: {error}")),
            Err(_) => Err(anyhow!("{port:?}.{method}: the body is gone")),
        }
    }

    /// A `mine` gesture: as `run`, and `felled` is told of each tree as it is begun.
    pub async fn run_mine(&self, args: Vec<Value>, felled: &dyn Fn(Stump)) -> Result<Value> {
        let (waiter, mut answer) = oneshot::channel();
        let (teller, mut stumps) = tokio_mpsc::unbounded_channel();
        // Registered under the lock the reader takes for every result, before the call can be answered.
        let id = {
            let mut felling = self.shared.felling.lock().unwrap();
            let id = self.call(Port::Skills, "mine", args, Waiter::Future(waiter))?;
            felling.insert(id, teller);
            id
        };
        let outcome = loop {
            tokio::select! {
                biased;
                Some(stump) = stumps.recv() => felled(stump),
                result = &mut answer => break result,
            }
        };
        self.shared.felling.lock().unwrap().remove(&id);
        // The trees told just before the answer: the reader passes them on in the order they came.
        while let Ok(stump) = stumps.try_recv() {
            felled(stump);
        }
        match outcome {
            Ok(Ok(value)) => Ok(value),
            Ok(Err(error)) => Err(anyhow!("Skills.mine: {error}")),
            Err(_) => Err(anyhow!("Skills.mine: the body is gone")),
        }
    }
}
