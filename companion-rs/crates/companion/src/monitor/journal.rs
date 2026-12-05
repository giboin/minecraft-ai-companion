// The black box: one JSON object per line, appended as it happens, in bots/<name>/events.jsonl.
// Written synchronously on purpose: the agent process dies often (crashes, restarts, the
// action manager killing it), and the last lines before a death are the ones that matter.
// A line is a few hundred bytes and the bot does a few things a second: the cost is nothing.
use std::cell::Cell;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::js;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Level {
    Debug,
    Info,
    Warn,
    Error,
}

/** Past this size the file is set aside as events.1.jsonl (the one before is dropped) and a new one begun. */
const MAX_BYTES: u64 = 20 * 1024 * 1024;
/** The size is looked at every this many lines, not every line. */
const SIZE_CHECK_EVERY: u64 = 200;
/** A string longer than this (a stack, a prompt) is cut: one line must stay readable. */
const MAX_STRING: usize = 4000;

/** What the replacer of the TypeScript does to each part: a long string cut, and a number written as JavaScript writes it. */
fn readable(part: &mut Value) {
    match part {
        Value::String(text) => {
            if js::length(text) > MAX_STRING {
                *text = format!("{}…", js::head(text, MAX_STRING));
            }
        }
        // JavaScript has one kind of number: a whole one has no ".0", whatever type it had here.
        Value::Number(number) if number.is_f64() => {
            if let Some(float) = number.as_f64().filter(|float| float.fract() == 0.0 && float.abs() < 9.007_199_254_740_992e15) {
                *part = json!(float as i64);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(readable),
        Value::Object(fields) => fields.values_mut().for_each(readable),
        _ => {}
    }
}

/**
 * JSON that never fails: what cannot be written comes out as something readable. The cycles,
 * errors and big numbers the TypeScript guards against cannot be in a value here; a number that
 * is none (NaN, infinite) is `null`, as in JavaScript.
 */
pub fn to_json<T: Serialize + ?Sized>(value: &T) -> String {
    match serde_json::to_value(value) {
        Ok(mut value) => {
            readable(&mut value);
            value.to_string()
        }
        Err(err) => json!({ "type": "unserialisable", "error": err.to_string() }).to_string(),
    }
}

/** Where the previous file goes when the current one is full. */
fn previous_of(path: &Path) -> PathBuf {
    let path = path.to_string_lossy();
    PathBuf::from(format!("{}.1.jsonl", path.strip_suffix(".jsonl").unwrap_or(&path)))
}

fn make_parent(path: &Path) -> std::io::Result<()> {
    match path.parent() {
        Some(parent) if !parent.as_os_str().is_empty() => fs::create_dir_all(parent),
        _ => Ok(()),
    }
}

/** `appendFileSync(path, line + '\n')`. */
fn append_to(path: &Path, line: &str) -> std::io::Result<()> {
    OpenOptions::new().append(true).create(true).open(path)?.write_all(format!("{line}\n").as_bytes())
}

/** Append one line to a journal file, for a process that has no Journal of its own (the MindServer). */
pub fn append_line<T: Serialize + ?Sized>(path: impl AsRef<Path>, record: &T) {
    let path = path.as_ref();
    if let Err(err) = make_parent(path).and_then(|()| append_to(path, &to_json(record))) {
        eprintln!("[journal] could not write to {}: {err}", path.display());
    }
}

pub struct Journal {
    pub path: PathBuf,
    max_bytes: u64,
    lines: Cell<u64>,
    broken: Cell<bool>,
}

impl Journal {
    /** `max_bytes`: `None` for the usual 20 MB. */
    pub fn new(path: impl Into<PathBuf>, max_bytes: Option<u64>) -> Self {
        let journal = Journal { path: path.into(), max_bytes: max_bytes.unwrap_or(MAX_BYTES), lines: Cell::new(0), broken: Cell::new(false) };
        // A failure is reported by the first write that fails.
        let _ = make_parent(&journal.path);
        journal.rotate_if_full();
        journal
    }

    /** Never fails: a journal that cannot write says so once and the bot carries on. */
    pub fn append<T: Serialize + ?Sized>(&self, record: &T) {
        self.lines.set(self.lines.get() + 1);
        if self.lines.get().is_multiple_of(SIZE_CHECK_EVERY) {
            self.rotate_if_full();
        }
        match append_to(&self.path, &to_json(record)) {
            Ok(()) => self.broken.set(false),
            Err(err) => {
                if !self.broken.get() {
                    eprintln!("[journal] could not write to {}: {err}", self.path.display());
                }
                self.broken.set(true);
            }
        }
    }

    fn rotate_if_full(&self) {
        let full = fs::metadata(&self.path).map(|file| file.len() >= self.max_bytes);
        if let Ok(true) = full {
            if let Err(err) = fs::rename(&self.path, previous_of(&self.path)) {
                eprintln!("[journal] could not set {} aside: {err}", self.path.display());
            }
        }
    }
}

// The TypeScript has no test of the journal alone: these hold what it writes and when it turns the page.
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_record_is_one_line_its_long_strings_cut_and_its_numbers_as_javascript_writes_them() {
        #[derive(Serialize)]
        struct Record {
            r#type: &'static str,
            ms: f64,
            ratio: f64,
            none: f64,
            level: Level,
            text: String,
        }
        let line = to_json(&Record { r#type: "walk", ms: 12.0, ratio: 0.5, none: f64::NAN, level: Level::Warn, text: "é".repeat(4001) });
        assert_eq!(line, format!(r#"{{"type":"walk","ms":12,"ratio":0.5,"none":null,"level":"warn","text":"{}…"}}"#, "é".repeat(4000)));
        assert!(!to_json(&json!({ "text": "é".repeat(4000) })).contains('…'));
        // What cannot be written says so instead of failing.
        let unwritable = std::collections::BTreeMap::from([((1, 2), 3)]);
        assert!(to_json(&unwritable).starts_with(r#"{"type":"unserialisable","error":""#));
    }

    #[test]
    fn lines_are_appended_and_a_full_file_is_set_aside() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("deep").join("events.jsonl");
        let journal = Journal::new(&path, Some(64));
        for index in 0..SIZE_CHECK_EVERY - 1 {
            journal.append(&json!({ "n": index }));
        }
        let before = fs::read_to_string(&path).unwrap();
        assert_eq!(before.lines().count() as u64, SIZE_CHECK_EVERY - 1);
        assert!(before.starts_with("{\"n\":0}\n"));
        // The size is looked at on the two hundredth line: the file goes aside and that line begins a new one.
        journal.append(&json!({ "n": "last" }));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"n\":\"last\"}\n");
        assert_eq!(fs::read_to_string(dir.path().join("deep").join("events.1.jsonl")).unwrap(), before);
        // A journal opened on a full file sets it aside at once.
        fs::write(&path, "x".repeat(64)).unwrap();
        Journal::new(&path, Some(64)).append(&json!({}));
        assert_eq!(fs::read_to_string(&path).unwrap(), "{}\n");
        append_line(dir.path().join("other").join("events.jsonl"), &json!({ "type": "process_exit" }));
        assert_eq!(fs::read_to_string(dir.path().join("other").join("events.jsonl")).unwrap(), "{\"type\":\"process_exit\"}\n");
    }
}
