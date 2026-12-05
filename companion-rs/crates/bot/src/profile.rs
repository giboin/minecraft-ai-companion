//! The profile of a bot, as the Node bot's `Prompter` loads it: the defaults, under the base profile
//! the settings name, under the profile itself. All three are plain JSON files of `profiles/`.
use std::path::Path;

use anyhow::{anyhow, Context, Result};
use serde_json::{Map, Value};

fn read(path: &Path) -> Result<Map<String, Value>> {
    let text = std::fs::read_to_string(path).with_context(|| format!("could not read the profile {}", path.display()))?;
    match serde_json::from_str(&text).with_context(|| format!("{} is not JSON", path.display()))? {
        Value::Object(fields) => Ok(fields),
        _ => Err(anyhow!("{} is not a profile", path.display())),
    }
}

/// defaults < base profile < individual profile: base overrides default, individual overrides base.
pub fn load(root: &Path, profile: &Path, base_profile: &str) -> Result<Map<String, Value>> {
    merged(root, read(profile)?, base_profile)
}

/// The same layers under a profile that is already read (a client hands one over inside the settings).
pub fn merged(root: &Path, mut profile: Map<String, Value>, base_profile: &str) -> Result<Map<String, Value>> {
    let defaults = root.join("profiles/defaults");
    let base = ["survival", "assistant", "creative", "god_mode"].into_iter().find(|name| base_profile.contains(name)).ok_or_else(|| anyhow!("base_profile \"{base_profile}\" is none of survival, assistant, creative, god_mode"))?;
    for layer in [read(&defaults.join(format!("{base}.json")))?, read(&defaults.join("_default.json"))?] {
        for (key, value) in layer {
            profile.entry(key).or_insert(value);
        }
    }
    Ok(profile)
}

/// What the profile says under a key, as text; empty when it says nothing.
pub fn text(profile: &Map<String, Value>, key: &str) -> String {
    profile.get(key).and_then(Value::as_str).unwrap_or_default().to_string()
}

/// `validateNameFormat` of the Node bot: what a Minecraft server takes for a name.
pub fn name_problem(name: &str) -> Option<String> {
    let fits = (3..=16).contains(&name.len()) && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    (!fits).then(|| format!("[LoginGuard] Invalid name '{name}'. Must be 3-16 alphanumeric/underscore characters."))
}
