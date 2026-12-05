// The patterns the bot knows: one JSON file each, in a folder. A file that does not pass the
// checker is left out, and said so.
use std::fs;
use std::path::{Path, PathBuf};

use indexmap::IndexMap;
use serde_json::{json, Map, Value};
use vocab::GameData;

use super::check::{check_pattern, CheckContext};
use super::schema::{range_of, Diagnostic, ExampleArg, Param, Pattern};

/** Where the built-in library is, from the root of the repository: beside the TypeScript, which reads the same files. */
pub const LIBRARY_FOLDER: &str = "src/companion/patterns/library";

/** The built-in library of a repository, given its root. */
pub fn library_in(root: &Path) -> PathBuf {
    root.join(LIBRARY_FOLDER)
}

/**
 * `DEFAULT_LIBRARY`. The TypeScript finds it beside its own source file; a compiled program has
 * none, so it is looked for from where the bot is started: the folder itself or the nearest one
 * above it that holds the library (the bot is started from the root of the repository, or from
 * `companion-rs`). When none does, the path under the starting folder is given all the same:
 * `load_library` takes a folder that is not there for an empty one.
 */
pub fn default_library() -> PathBuf {
    let start = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    start.ancestors().map(library_in).find(|folder| folder.is_dir()).unwrap_or_else(|| library_in(&start))
}

/** A file left out, with what is wrong with it. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Rejected {
    pub file: String,
    pub problems: Vec<Diagnostic>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Library {
    /** By name, in the order of their files (a `Map` in TypeScript). */
    pub patterns: IndexMap<String, Pattern>,
    /** Files left out, with what is wrong with them. */
    pub rejected: Vec<Rejected>,
}

/** `${param.default}`, `None` for a parameter that has none. */
fn default_of(param: &Param) -> Option<String> {
    match param {
        Param::Number(param) => param.default.map(|default| default.to_string()),
        Param::Choice(param) => param.default.clone(),
        Param::Flag(param) => param.default.map(|default| default.to_string()),
    }
}

/** One line per pattern, for the model: name, parameters with their range, what it is. */
pub fn catalogue(patterns: &IndexMap<String, Pattern>) -> Vec<String> {
    patterns
        .values()
        .map(|pattern| {
            // A parameter with no usual value says so: null is not a way out of it.
            let params: Vec<String> = pattern
                .params
                .iter()
                .flatten()
                .map(|(name, param)| {
                    let usual = default_of(param).map_or_else(|| "no default: ask the player when they did not say".to_string(), |default| format!("default {default}"));
                    format!("{name} {}, {usual}", range_of(param))
                })
                .collect();
            format!("{}{}: {}", pattern.name, if params.is_empty() { String::new() } else { format!(" ({})", params.join("; ")) }, pattern.doc)
        })
        .collect()
}

/** How many examples the model is shown when the TypeScript leaves `max` out. */
pub const EXAMPLES_SHOWN: usize = 4;

/** For the patterns that give one: what a player would say, and the turn that answers it. */
pub fn examples(patterns: &IndexMap<String, Pattern>, max: usize) -> Vec<String> {
    patterns
        .values()
        .filter_map(|pattern| pattern.example.as_ref().map(|example| (pattern, example)))
        .take(max)
        .map(|(pattern, example)| {
            // What the example states is written out; a null beside "5 by 7" would teach the model to drop what the player said.
            let args: Map<String, Value> = pattern
                .params
                .iter()
                .flatten()
                .map(|(name, _)| {
                    let stated = match pattern.example_args.as_ref().and_then(|given| given.get(name)) {
                        None => Value::Null,
                        Some(ExampleArg::Text(text)) => json!(text),
                        Some(ExampleArg::Flag(flag)) => json!(flag),
                        // A whole number is written as one, however the file wrote it: `5.0` is 5 to JavaScript.
                        Some(ExampleArg::Number(number)) => match number.as_f64().filter(|float| number.is_f64() && float.fract() == 0.0 && float.abs() < 9.007_199_254_740_992e15) {
                            Some(whole) => json!(whole as i64),
                            None => Value::Number(number.clone()),
                        },
                    };
                    (name.clone(), stated)
                })
                .collect();
            let turn = json!({
                "queue": "replace",
                "tasks": [{ "type": "do", "pattern": pattern.name, "args": args, "at": null, "direction": null, "site": null, "terrain": null }],
                "stance": "keep",
                "remember": [],
                "reply": "On it.",
            });
            format!("Player: \"{example}\"\n{turn}")
        })
        .collect()
}

pub fn load_library(folder: &Path, data: &dyn GameData) -> Library {
    let mut rejected: Vec<Rejected> = Vec::new();
    let mut parsed: IndexMap<String, (String, Value)> = IndexMap::new();
    let mut files: Vec<String> = fs::read_dir(folder).into_iter().flatten().flatten().filter_map(|entry| entry.file_name().into_string().ok()).filter(|name| name.ends_with(".json")).collect();
    // `Array.prototype.sort`: by UTF-16 code units.
    files.sort_by(|a, b| a.encode_utf16().cmp(b.encode_utf16()));
    for file in files {
        let read = fs::read_to_string(folder.join(&file)).map_err(|error| error.to_string()).and_then(|text| serde_json::from_str::<Value>(&text).map_err(|error| error.to_string()));
        match read {
            Ok(raw) => {
                let name = raw.get("name").and_then(Value::as_str).map_or_else(|| file.clone(), str::to_string);
                match parsed.get(&name) {
                    Some((other, _)) => rejected.push(Rejected { file, problems: vec![Diagnostic { path: "/name".to_string(), message: format!("\"{name}\" is already the name of {other}") }] }),
                    None => {
                        parsed.insert(name, (file, raw));
                    }
                }
            }
            Err(error) => rejected.push(Rejected { file, problems: vec![Diagnostic { path: "/".to_string(), message: format!("invalid JSON: {error}") }] }),
        }
    }
    // Patterns call one another: drop the broken ones until those left only call patterns that hold.
    // One that is not even shaped as a pattern cannot be read into one: it is not there for the others
    // to call, and the checker says what is wrong with its shape when its turn comes.
    let mut patterns: IndexMap<String, Pattern> = parsed.iter().filter_map(|(name, (_, raw))| serde_json::from_value::<Pattern>(raw.clone()).ok().map(|pattern| (name.clone(), pattern))).collect();
    let mut left: IndexMap<String, bool> = parsed.keys().map(|name| (name.clone(), true)).collect();
    let mut changed = true;
    while changed {
        changed = false;
        for (name, (file, raw)) in &parsed {
            if !left[name] {
                continue;
            }
            let problems = check_pattern(raw, &CheckContext { data, library: Some(&patterns) });
            if problems.is_empty() {
                continue;
            }
            patterns.shift_remove(name);
            left[name] = false;
            rejected.push(Rejected { file: file.clone(), problems });
            changed = true;
        }
    }
    Library { patterns, rejected }
}
