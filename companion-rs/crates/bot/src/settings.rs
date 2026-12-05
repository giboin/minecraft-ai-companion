//! The settings of one run: `settings.js` as the body read it, under what the environment and the
//! command line say, as `main.js` layers them for the Node bot.
use std::path::PathBuf;

use anyhow::{bail, Result};
use indexmap::IndexMap;
use serde_json::{json, Value};

/// What the command line says.
#[derive(Debug, Default, Clone, PartialEq)]
pub struct Args {
    /// The profile to play, a path from the repository. Left out: the first of `profiles` in the settings.
    pub profile: Option<String>,
    pub root: Option<PathBuf>,
    /// Take up the conversation and the queue of the last run (`load_memory` of the settings otherwise).
    pub load_memory: bool,
    pub init_message: Option<String>,
}

pub const USAGE: &str = "Usage: bot [--profile <profile.json>] [--root <repository>] [--load-memory] [--init-message <text>]

The Rust companion bot. It starts its own body (Node, mineflayer) and its own MindServer: the Node bot must not be running.
Settings come from settings.js; MINECRAFT_PORT, MINDSERVER_PORT, PROFILES, MAX_MESSAGES, LOG_ALL and SETTINGS_JSON override them, as for the Node bot.";

pub fn parse_args(args: impl IntoIterator<Item = String>) -> Result<Args> {
    let mut parsed = Args::default();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().ok_or_else(|| anyhow::anyhow!("{name} needs a value\n\n{USAGE}"));
        match arg.as_str() {
            "--profile" | "--profiles" => parsed.profile = Some(value("--profile")?),
            "--root" => parsed.root = Some(PathBuf::from(value("--root")?)),
            "--load-memory" | "-l" => parsed.load_memory = true,
            "--init-message" | "-m" => parsed.init_message = Some(value("--init-message")?),
            "--help" | "-h" => bail!("{USAGE}"),
            other => bail!("unknown argument {other}\n\n{USAGE}"),
        }
    }
    Ok(parsed)
}

/// The environment variables `main.js` reads, laid over the settings. `env` is `std::env::var` outside tests.
pub fn overridden(mut settings: IndexMap<String, Value>, args: &Args, env: &dyn Fn(&str) -> Option<String>) -> IndexMap<String, Value> {
    let mut set = |key: &str, value: Value| {
        settings.insert(key.to_string(), value);
    };
    // A port given as text is the number it spells, as JavaScript would let it be.
    let number = |text: String| text.parse::<i64>().map(Value::from).unwrap_or(Value::String(text));
    if let Some(port) = env("MINECRAFT_PORT") {
        set("port", number(port));
    }
    if let Some(port) = env("MINDSERVER_PORT") {
        set("mindserver_port", number(port));
    }
    if let Some(profiles) = env("PROFILES").and_then(|text| serde_json::from_str::<Vec<Value>>(&text).ok()).filter(|profiles| !profiles.is_empty()) {
        set("profiles", Value::Array(profiles));
    }
    if let Some(max) = env("MAX_MESSAGES") {
        set("max_messages", number(max));
    }
    if let Some(log) = env("LOG_ALL") {
        set("log_all_prompts", json!(log));
    }
    if let Some(text) = env("SETTINGS_JSON") {
        match serde_json::from_str::<IndexMap<String, Value>>(&text) {
            Ok(given) => settings.extend(given),
            Err(err) => eprintln!("Failed to parse environment variable for SETTINGS_JSON: {err}"),
        }
    }
    if let Some(profile) = &args.profile {
        settings.insert("profiles".to_string(), json!([profile]));
    }
    if args.load_memory {
        settings.insert("load_memory".to_string(), json!(true));
    }
    if let Some(message) = &args.init_message {
        settings.insert("init_message".to_string(), json!(message));
    }
    settings
}

/// JavaScript's truthiness, for the settings a player writes as `true`, `"true"` or `1`.
pub fn truthy(value: Option<&Value>) -> bool {
    match value {
        None | Some(Value::Null) => false,
        Some(Value::Bool(flag)) => *flag,
        Some(Value::Number(number)) => number.as_f64().is_some_and(|n| n != 0.0),
        Some(Value::String(text)) => !text.is_empty(),
        Some(_) => true,
    }
}

/// A list of names in the settings; anything else is no name.
pub fn names(value: Option<&Value>) -> Vec<String> {
    value.and_then(Value::as_array).map(|list| list.iter().filter_map(|name| name.as_str().map(str::to_string)).collect()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env<'a>(pairs: &'a [(&'a str, &'a str)]) -> impl Fn(&str) -> Option<String> + 'a {
        move |key| pairs.iter().find(|(name, _)| *name == key).map(|(_, value)| value.to_string())
    }

    #[test]
    fn the_environment_goes_over_the_settings_and_the_command_line_over_both() {
        let settings: IndexMap<String, Value> = serde_json::from_value(json!({ "port": 55916, "mindserver_port": 8080, "profiles": ["./andy.json"], "load_memory": false })).unwrap();
        let args = parse_args(["--profile", "./mine.json", "--load-memory"].map(String::from)).unwrap();
        let merged = overridden(settings, &args, &env(&[("MINECRAFT_PORT", "25565"), ("PROFILES", "[\"./other.json\"]"), ("SETTINGS_JSON", "{\"wiki\":false}")]));
        assert_eq!(merged["port"], json!(25565));
        assert_eq!(merged["mindserver_port"], json!(8080));
        assert_eq!(merged["profiles"], json!(["./mine.json"]));
        assert_eq!(merged["wiki"], json!(false));
        assert_eq!(merged["load_memory"], json!(true));
    }

    #[test]
    fn an_argument_nobody_knows_is_refused_with_the_usage() {
        let refused = parse_args(["--profil".to_string()]).unwrap_err().to_string();
        assert!(refused.contains("unknown argument --profil") && refused.contains("Usage:"), "{refused}");
        assert!(parse_args(["--profile".to_string()]).is_err());
    }
}
