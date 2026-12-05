//! Starting the body: the Node process that holds the mineflayer bot (`companion-rs/body`). It is
//! the Rust bot's child and nobody else's: started here, told where to connect, and gone with us.
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use bridge::{Door, Incoming, Link};
use indexmap::IndexMap;
use serde_json::Value;
use tokio::process::{Child, Command};
use tokio::sync::mpsc::UnboundedReceiver;

/// How long Node may take to load mineflayer and knock at the door.
const BODY_STARTS_WITHIN: Duration = Duration::from_secs(60);

/// The folder that holds `settings.js`, `profiles/`, `bots/` and `companion-rs/`: the one given, or
/// the nearest above where we stand. The Node bot is always started from there; so are we, once found.
pub fn find_root(given: Option<PathBuf>) -> Result<PathBuf> {
    let holds = |dir: &Path| dir.join("settings.js").is_file() && dir.join("companion-rs/body/main.ts").is_file();
    if let Some(root) = given {
        if !holds(&root) {
            bail!("{} is not the repository: it has no settings.js or no companion-rs/body", root.display());
        }
        return Ok(root);
    }
    let here = std::env::current_dir()?;
    here.ancestors().find(|dir| holds(dir)).map(Path::to_path_buf).with_context(|| format!("no settings.js and companion-rs/body above {}: start the bot from the repository, or give --root", here.display()))
}

pub struct Body {
    pub link: Link,
    /// The settings of `settings.js`, as Node read them.
    pub settings: IndexMap<String, Value>,
    pub incoming: UnboundedReceiver<Incoming>,
    /// Kept so that the process ends with us (`kill_on_drop`), and to read how it ended.
    pub child: Child,
}

/// Start the body and wait for its hello. `NODE` names the Node binary when it is not `node` on the path.
pub async fn start_body(root: &Path) -> Result<Body> {
    let door = Door::open()?;
    let node = std::env::var("NODE").unwrap_or_else(|_| "node".to_string());
    let child = Command::new(&node)
        .arg(root.join("companion-rs/body/main.ts"))
        .current_dir(root)
        .env("BODY_PORT", door.port().to_string())
        .env("BODY_TOKEN", door.token())
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .with_context(|| format!("could not start the body with `{node}`: Node 22.18 or later must be installed (set NODE to its path)"))?;
    // Waiting for the knock blocks: done off the runtime's thread, which has the child to watch.
    let (link, settings, incoming) = tokio::task::spawn_blocking(move || door.admit(BODY_STARTS_WITHIN)).await??;
    Ok(Body { link, settings, incoming, child })
}
