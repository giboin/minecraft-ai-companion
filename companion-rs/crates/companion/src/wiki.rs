// The Minecraft wiki (minecraft.wiki), read for the model: what a player asks about the game, or
// what a task needs to be chosen well, is looked up and a short excerpt goes into one turn's
// prompt. For the model only: the engine and the validator never read it (prose, not data), and
// what the bot can do stays in the knowledge tables.
//
// The caller names the page ("Axolotl") and what it wants of it ("breeding"): a title found
// directly is right far more often than a full-text search, which brings up snapshot pages and
// tutorials of the wrong kind. The search is only the fallback. Pages are cached, on disk and
// in memory, for a week: a lookup the second time costs nothing and works offline.
use std::cell::RefCell;
use std::path::{Path, PathBuf};
use std::rc::Rc;

use anyhow::anyhow;
use async_trait::async_trait;
use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize, Serializer};
use serde_json::Value;
use tokio::fs;
use tokio_util::sync::CancellationToken;

use crate::embeddings::Ranker;
use crate::fetch::{fetch_within, Fetch, HttpFetch, Request};
use crate::js::{self, Clock, NOT_SPACE, SPACE};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WikiRequest {
    /** The title of the page, in English: "Axolotl", "Nether portal". */
    pub page: String,
    /** What is wanted of it, in a few English words: "breeding", "how to build". */
    pub about: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Excerpt {
    /** The title of the page the text comes from, after redirections. */
    pub page: String,
    pub text: String,
    /** The sections the text was taken from. */
    pub sections: Vec<String>,
    pub cached: bool,
}

#[async_trait(?Send)]
pub trait Wiki {
    /** `None` when no page answers; fails when the wiki cannot be reached (and the cache holds nothing). */
    async fn lookup(&self, request: &WikiRequest, signal: Option<&CancellationToken>) -> anyhow::Result<Option<Excerpt>>;
}

/** What is put in a prompt: the model is small and its context short. */
pub const EXCERPT_LENGTH: usize = 2500;
const INTRO_LENGTH: i64 = 700;
const SECTIONS_KEPT: usize = 2;
/** A page is kept this long before it is read again; the wiki changes with each version of the game. */
const MAX_AGE_MS: f64 = 7.0 * 24.0 * 3_600_000.0;
const MAX_PAGES: usize = 100;
const MAX_PAGE_LENGTH: usize = 40_000;
const TIMEOUT_MS: u64 = 3000;
const API: &str = "https://minecraft.wiki/api.php";
// Generic on purpose: the wiki asks automated clients to say what they are, nothing about who runs them.
const USER_AGENT: &str = "minecraft-companion-bot (wiki lookups for a game companion)";

fn regex(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a pattern written here")
}

/** The pages of versions, snapshots and spin-offs: what a search brings up for a name of the game's thing, and never what is asked. */
static CHANGELOG: Lazy<Regex> =
    Lazy::new(|| regex(r"(?i-u)^(Java|Bedrock) Edition|^Minecraft (Dungeons|Legends|Earth|Education)|^Pocket Edition|^Legacy Console|snapshot|pre-release|release candidate|^[0-9]|/(Before|Development|History)|^How We Make"));
/** Sections that say nothing a player asks about. */
static SKIPPED: Lazy<Regex> = Lazy::new(|| {
    regex(
        r"(?i-u)^(Sounds|Data values|ID|Entity data|Block data|Block states|Achievements|Advancements|History|Issues|Trivia|Gallery|References|See also|External links|In other media|Videos|Notes|Renders|Screenshots|Textures|Concept artwork|Mojang images|Bedrock Edition|Announcement|Fixes|Navigation)$",
    )
});
const STOP_WORDS: &[&str] = &["the", "and", "for", "how", "what", "with", "from", "that", "this", "are", "can", "does", "use", "used"];

// The zero-width non-joiner the wiki puts before its edition marks.
const ZWNJ: &str = "\u{200C}";
static BEDROCK_ONLY: Lazy<Regex> = Lazy::new(|| regex(&format!(r"{SPACE}*/?{SPACE}*{NOT_SPACE}*{ZWNJ}?\[BE{SPACE}+only\]")));
static JAVA_ONLY: Lazy<Regex> = Lazy::new(|| regex(&format!(r"{ZWNJ}?\[JE{SPACE}+only\]")));
static BLANK_LINES: Lazy<Regex> = Lazy::new(|| regex(r"\n{3,}"));
// The dot of JavaScript stops at every kind of line end.
static HEADING: Lazy<Regex> = Lazy::new(|| regex(&format!(r"^=+{SPACE}*([^\n\r\u{{2028}}\u{{2029}}]+?){SPACE}*=+$")));
static WORD: Lazy<Regex> = Lazy::new(|| regex(r"[a-z]{3,}"));
static SPACES: Lazy<Regex> = Lazy::new(|| regex(&format!(r"{SPACE}+")));
static REFERS: Lazy<Regex> = Lazy::new(|| regex(r"(?-u:\b)(may|can) (also )?refer to(?-u:\b)"));

/** The page as plain text for a Java player: the zero-width marks removed, what only Bedrock does left out. */
pub fn clean(text: &str) -> String {
    let text = BEDROCK_ONLY.replace_all(text, "");
    let text = JAVA_ONLY.replace_all(&text, "");
    let text = text.replace(ZWNJ, "");
    let text = BLANK_LINES.replace_all(&text, "\n\n");
    js::trim(&text).to_string()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Section {
    pub title: String,
    pub body: String,
}

/** The page cut at its headings (`== Breeding ==`); what comes before the first one is the "Intro". */
pub fn sections(text: &str) -> Vec<Section> {
    let mut out: Vec<Section> = Vec::new();
    let mut title = "Intro".to_string();
    let mut body: Vec<&str> = Vec::new();
    for line in text.split('\n') {
        if let Some(heading) = HEADING.captures(line) {
            out.push(Section { title, body: js::trim(&body.join("\n")).to_string() });
            title = heading[1].to_string();
            body = Vec::new();
        } else {
            body.push(line);
        }
    }
    out.push(Section { title, body: js::trim(&body.join("\n")).to_string() });
    out.retain(|section| !section.body.is_empty());
    out
}

fn words_of(text: &str) -> IndexSet<String> {
    let lower = text.to_lowercase();
    WORD.find_iter(&lower).map(|word| word.as_str()).filter(|word| !STOP_WORDS.contains(word)).map(|word| word.strip_suffix('s').unwrap_or(word).to_string()).collect()
}

/** `text` cut at the last sentence or line end that fits `length` (in UTF-16 units, negative as JavaScript reads a negative end). */
fn cut(text: &str, length: i64) -> String {
    if js::length(text) as i64 <= length {
        return text.to_string();
    }
    let head = js::slice(text, 0, Some(length));
    let last = |pattern: &str| head.rfind(pattern).map_or(-1, |byte| js::index_of_byte(&head, byte) as i64);
    let end = last(". ").max(last("\n"));
    if end as f64 > length as f64 / 2.0 {
        js::slice(&head, 0, Some(end + 1))
    } else {
        format!("{}…", js::trim_end(&head))
    }
}

/** The sections a player may ask about: the introduction apart. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidates {
    pub intro: Option<Section>,
    pub rest: Vec<Section>,
}

/** The sections a player may ask about: the page cleaned, without those that say nothing of use, and the introduction apart. */
pub fn candidates(text: &str) -> Candidates {
    let mut all: Vec<Section> = sections(&clean(text)).into_iter().filter(|section| !SKIPPED.is_match(&section.title)).collect();
    let intro = all.iter().position(|section| section.title == "Intro").map(|index| all.remove(index));
    Candidates { intro, rest: all }
}

/** What a section is shown to an embedding model as: its title and how it starts. */
pub fn as_text(section: &Section) -> String {
    format!("{}. {}", section.title, section.body)
}

/** The text of an excerpt and the sections it was taken from. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Excerpted {
    pub text: String,
    pub sections: Vec<String>,
}

/**
 * What of the page answers `about`: the introduction, then the sections closest to it, within
 * `length` characters (`EXCERPT_LENGTH` in the TypeScript when left out). `similarity` (one score
 * per section of `candidates(text).rest`, from an embedding model) says which; without it, the
 * sections that share most words with `about` do, those of the title weighing more. Worked out in
 * code, not by the model's own words: the same page gives the same excerpt.
 */
pub fn excerpt_of(text: &str, about: &str, length: usize, similarity: Option<&[f64]>) -> Excerpted {
    let length = length as i64;
    let wanted = words_of(about);
    let Candidates { intro, rest } = candidates(text);
    let shared = |text: &str| words_of(text).iter().filter(|word| wanted.contains(*word)).count() as f64;
    let mut scored: Vec<(usize, f64)> = rest
        .iter()
        .enumerate()
        .map(|(order, section)| match similarity {
            Some(similarity) if similarity.len() == rest.len() => (order, similarity[order]),
            _ => (order, shared(&section.body) + 3.0 * shared(&section.title)),
        })
        .collect();
    // The page's own order breaks a tie: its first sections are its main ones.
    scored.sort_by(|a, b| {
        let by_score = b.1 - a.1;
        // `b.score - a.score || a.order - b.order`: a score that is no number leaves it to the order too.
        if by_score == 0.0 || by_score.is_nan() {
            a.0.cmp(&b.0)
        } else if by_score < 0.0 {
            std::cmp::Ordering::Less
        } else {
            std::cmp::Ordering::Greater
        }
    });
    let chosen = intro.iter().map(|section| (section, true)).chain(scored.iter().take(SECTIONS_KEPT).map(|(order, _)| (&rest[*order], false)));
    let mut out = String::new();
    let mut used: Vec<String> = Vec::new();
    for (section, is_intro) in chosen {
        let room = (if is_intro { INTRO_LENGTH } else { length }).min(length - js::length(&out) as i64);
        if room < 80 {
            break;
        }
        out.push_str(&format!("[{}] {}\n", section.title, cut(&section.body, room - js::length(&section.title) as i64 - 3)));
        used.push(section.title.clone());
    }
    Excerpted { text: js::trim(&out).to_string(), sections: used }
}

/** JavaScript writes a whole number without a ".0": the file stays the one the TypeScript writes. */
fn whole<S: Serializer>(at: &f64, serializer: S) -> Result<S::Ok, S::Error> {
    if at.fract() == 0.0 && at.abs() < 9.007_199_254_740_992e15 {
        serializer.serialize_i64(*at as i64)
    } else {
        serializer.serialize_f64(*at)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
struct Stored {
    /** The title the page has after redirections. */
    title: String,
    text: String,
    #[serde(serialize_with = "whole")]
    at: f64,
}

#[derive(Clone, Default)]
pub struct WikiOptions {
    /** Where the pages are kept, one file each. Left out: kept in memory only. */
    pub dir: Option<PathBuf>,
    /** Left out: the network. */
    pub fetch: Option<Rc<dyn Fetch>>,
    pub now: Option<Clock>,
    pub timeout_ms: Option<u64>,
    /** Says which sections answer the request, by meaning. Left out, or failing: by the words they share. */
    pub rank: Option<Rc<dyn Ranker>>,
}

/** More than this many sections, and the first ones are the page's main ones. */
const MAX_RANKED: usize = 40;

/** Longer than this, a file name is one the disk may refuse: such a page is kept in memory only. */
const MAX_FILE_NAME: usize = 200;

/**
 * The name of the file a page is kept in, one for each title: a letter or a digit stays as it is,
 * a space becomes "-", and every other byte is written "_" and its two hex digits. A title of plain
 * words keeps the name it always had ("nether portal" is nether-portal.json); "nether-portal" and
 * "tutorials/iron farming" get one of their own, where they used to share that of another title and
 * be answered with its page. `None` for a title too long to be a file name.
 */
pub fn file_name(key: &str) -> Option<String> {
    let mut name = String::new();
    for byte in key.bytes() {
        match byte {
            b'a'..=b'z' | b'0'..=b'9' => name.push(byte as char),
            b' ' => name.push('-'),
            _ => name.push_str(&format!("_{byte:02x}")),
        }
    }
    (name.len() <= MAX_FILE_NAME).then(|| format!("{name}.json"))
}

fn normalise(title: &str) -> String {
    SPACES.replace_all(js::trim(title), " ").to_lowercase()
}

fn is_disambiguation(text: &str) -> bool {
    REFERS.is_match(&js::head(text, 300))
}

/** A key JavaScript treats as an array index: such keys come first in an object, in ascending order. */
fn index_key(key: &str) -> Option<u32> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|index| *index < u32::MAX)
}

/** `Object.values(object)[0]`. */
fn first_value(object: &serde_json::Map<String, Value>) -> Option<&Value> {
    object.iter().filter_map(|(key, value)| index_key(key).map(|index| (index, value))).min_by_key(|(index, _)| *index).map(|(_, value)| value).or_else(|| object.values().next())
}

/** A page as the wiki gave it. */
struct Found {
    title: String,
    text: String,
}

/** The wiki, read through its API and kept: what `createWiki` of the TypeScript returns. */
pub struct CachedWiki {
    dir: Option<PathBuf>,
    get: Rc<dyn Fetch>,
    now: Clock,
    timeout_ms: u64,
    rank: Option<Rc<dyn Ranker>>,
    memory: RefCell<IndexMap<String, Stored>>,
}

pub fn create_wiki(options: WikiOptions) -> CachedWiki {
    CachedWiki {
        dir: options.dir,
        get: options.fetch.unwrap_or_else(|| Rc::new(HttpFetch::new())),
        now: options.now.unwrap_or_else(|| Rc::new(js::now)),
        timeout_ms: options.timeout_ms.unwrap_or(TIMEOUT_MS),
        rank: options.rank,
        memory: RefCell::new(IndexMap::new()),
    }
}

impl CachedWiki {
    async fn api(&self, params: &[(&str, &str)], signal: Option<&CancellationToken>) -> anyhow::Result<Value> {
        let mut query = form_urlencoded::Serializer::new(String::new());
        query.append_pair("format", "json");
        for (name, value) in params {
            query.append_pair(name, value);
        }
        let request = Request::get(format!("{API}?{}", query.finish())).header("User-Agent", USER_AGENT);
        let response = fetch_within(self.get.as_ref(), &request, signal, self.timeout_ms).await?;
        if !response.ok() {
            return Err(anyhow!("the wiki answered {}", response.status));
        }
        response.json()
    }

    fn file(dir: &Path, key: &str) -> Option<PathBuf> {
        file_name(key).map(|name| dir.join(name))
    }

    async fn read(&self, key: &str) -> Option<Stored> {
        if let Some(known) = self.memory.borrow().get(key) {
            return Some(known.clone());
        }
        let dir = self.dir.as_ref()?;
        // Missing or damaged: the page is read again. The cache is an optimisation, never a failure.
        let stored: Stored = serde_json::from_str(&fs::read_to_string(Self::file(dir, key)?).await.ok()?).ok()?;
        self.memory.borrow_mut().insert(key.to_string(), stored.clone());
        Some(stored)
    }

    async fn write(&self, key: &str, stored: Stored) {
        self.memory.borrow_mut().insert(key.to_string(), stored.clone());
        let Some((dir, file)) = self.dir.as_ref().and_then(|dir| Some((dir, Self::file(dir, key)?))) else { return };
        // A failure: kept in memory for this run, and tried again at the next page.
        let _ = self.keep(dir, file, &stored).await;
    }

    async fn keep(&self, dir: &Path, file: PathBuf, stored: &Stored) -> anyhow::Result<()> {
        fs::create_dir_all(dir).await?;
        let mut partial = file.clone().into_os_string();
        partial.push(".tmp");
        fs::write(&partial, serde_json::to_string(stored)?).await?;
        fs::rename(&partial, &file).await?;
        let mut files: Vec<String> = Vec::new();
        let mut entries = fs::read_dir(dir).await?;
        while let Some(entry) = entries.next_entry().await? {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.ends_with(".json") {
                files.push(name);
            }
        }
        if files.len() > MAX_PAGES {
            let mut aged = Vec::with_capacity(files.len());
            for name in &files {
                aged.push((name, fs::metadata(dir.join(name)).await?.modified()?));
            }
            // A stable sort, as in JavaScript.
            aged.sort_by_key(|(_, at)| *at);
            for (name, _) in aged.into_iter().take(files.len() - MAX_PAGES) {
                fs::remove_file(dir.join(name)).await?;
                // By the title it was asked under, which is what names the file: not the one it has after redirections.
                self.memory.borrow_mut().retain(|asked, _| file_name(asked).as_ref() != Some(name));
            }
        }
        Ok(())
    }

    /** A page by its title, redirections followed; `None` when there is none or it only lists others. */
    async fn page(&self, title: &str, signal: Option<&CancellationToken>) -> anyhow::Result<Option<Found>> {
        let answer = self.api(&[("action", "query"), ("prop", "extracts"), ("explaintext", "1"), ("exsectionformat", "wiki"), ("redirects", "1"), ("titles", title)], signal).await?;
        let Some(found) = answer.get("query").and_then(|query| query.get("pages")).and_then(Value::as_object).and_then(first_value) else { return Ok(None) };
        let extract = found.get("extract").and_then(Value::as_str).unwrap_or_default();
        if found.get("missing").is_some() || extract.is_empty() || is_disambiguation(extract) {
            return Ok(None);
        }
        Ok(Some(Found { title: found.get("title").and_then(Value::as_str).unwrap_or(title).to_string(), text: js::head(extract, MAX_PAGE_LENGTH) }))
    }

    /** The excerpt of a page for a request, the sections chosen by meaning when there is a way to. */
    async fn excerpt(&self, title: &str, text: &str, request: &WikiRequest, cached: bool, signal: Option<&CancellationToken>) -> Excerpt {
        let mut similarity: Option<Vec<f64>> = None;
        if let Some(rank) = &self.rank {
            let Candidates { rest, .. } = candidates(text);
            if rest.len() > 1 {
                let shown: Vec<String> = rest.iter().take(MAX_RANKED).map(as_text).collect();
                // A failure (no embedding model, or too slow): the words decide.
                if let Ok(mut scores) = rank.rank(&format!("{} {}", request.about, request.page), &shown, signal).await {
                    scores.extend(rest.iter().skip(MAX_RANKED).map(|_| -1.0));
                    similarity = Some(scores);
                }
            }
        }
        let Excerpted { text, sections } = excerpt_of(text, &request.about, EXCERPT_LENGTH, similarity.as_deref());
        Excerpt { page: title.to_string(), text, sections, cached }
    }

    /** The page read from the wiki, kept, and its excerpt; `None` when no page answers. */
    async fn fresh(&self, key: &str, request: &WikiRequest, signal: Option<&CancellationToken>) -> anyhow::Result<Option<Excerpt>> {
        let WikiRequest { page: wanted, about } = request;
        let mut found = self.page(wanted, signal).await?;
        if found.is_none() {
            let hits = self.api(&[("action", "query"), ("list", "search"), ("srsearch", &format!("{wanted} {about}")), ("srlimit", "8")], signal).await?;
            let listed = hits.get("query").and_then(|query| query.get("search")).and_then(Value::as_array);
            let title = listed.into_iter().flatten().filter_map(|hit| hit.get("title").and_then(Value::as_str)).find(|candidate| !CHANGELOG.is_match(candidate));
            found = match title {
                Some(title) => self.page(title, signal).await?,
                None => None,
            };
        }
        let Some(found) = found else { return Ok(None) };
        self.write(key, Stored { title: found.title.clone(), text: found.text.clone(), at: (self.now)() as f64 }).await;
        Ok(Some(self.excerpt(&found.title, &found.text, request, false, signal).await))
    }
}

#[async_trait(?Send)]
impl Wiki for CachedWiki {
    async fn lookup(&self, request: &WikiRequest, signal: Option<&CancellationToken>) -> anyhow::Result<Option<Excerpt>> {
        let key = normalise(&request.page);
        if key.is_empty() {
            return Ok(None);
        }
        let stored = self.read(&key).await;
        if let Some(stored) = stored.as_ref().filter(|stored| ((self.now)() as f64) - stored.at < MAX_AGE_MS) {
            return Ok(Some(self.excerpt(&stored.title, &stored.text, request, true, signal).await));
        }
        match self.fresh(&key, request, signal).await {
            Ok(found) => Ok(found),
            // A week-old page beats none when the wiki cannot be reached.
            Err(err) => match stored {
                Some(stored) if !signal.is_some_and(CancellationToken::is_cancelled) => Ok(Some(self.excerpt(&stored.title, &stored.text, request, true, signal).await)),
                _ => Err(err),
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;
    use std::time::Duration;

    use serde_json::json;

    use super::*;
    use crate::fetch::Response;

    const AXOLOTL: &str = "An axolotl is a passive aquatic mob.\n\n== Spawning ==\nAxolotls spawn in lush caves.\n\n== Behavior ==\nThey attack drowned.\n=== Breeding ===\nAxolotls follow players holding buckets of tropical fish within 10\u{200C}[JE  only] / 16\u{200C}[BE  only] blocks.\nThe parents cannot be bred again for 5 minutes.\n\n== Sounds ==\nThey make sounds.\n== Trivia ==\nFun.";

    /// title (lowercase) -> (title, extract)
    type Pages = IndexMap<String, (String, String)>;

    fn pages(entries: &[(&str, &str, &str)]) -> Pages {
        entries.iter().map(|(key, title, extract)| (key.to_string(), (title.to_string(), extract.to_string()))).collect()
    }

    /// A wiki that answers `pages` by title, `hits` to a search, and counts what was asked.
    struct FakeFetch {
        pages: Pages,
        hits: Vec<&'static str>,
        asked: RefCell<Vec<String>>,
        /// Down: every request fails with "offline".
        up: Cell<bool>,
    }

    fn fake_fetch(pages: Pages, hits: &[&'static str]) -> Rc<FakeFetch> {
        Rc::new(FakeFetch { pages, hits: hits.to_vec(), asked: RefCell::default(), up: Cell::new(true) })
    }

    #[async_trait(?Send)]
    impl Fetch for FakeFetch {
        async fn fetch(&self, request: &Request) -> anyhow::Result<Response> {
            if !self.up.get() {
                return Err(anyhow!("offline"));
            }
            let query = request.url.split_once('?').map_or("", |(_, query)| query);
            let params: IndexMap<String, String> = form_urlencoded::parse(query.as_bytes()).into_owned().collect();
            self.asked.borrow_mut().push(params.get("titles").cloned().unwrap_or_else(|| format!("search:{}", params.get("srsearch").cloned().unwrap_or_default())));
            if params.get("list").map(String::as_str) == Some("search") {
                return Ok(Response::of_json(&json!({ "query": { "search": self.hits.iter().map(|title| json!({ "title": title })).collect::<Vec<_>>() } })));
            }
            let title = &params["titles"];
            let page = match self.pages.get(&title.to_lowercase()) {
                Some((title, extract)) => json!({ "title": title, "extract": extract }),
                None => json!({ "title": title, "missing": true }),
            };
            Ok(Response::of_json(&json!({ "query": { "pages": { "1": page } } })))
        }
    }

    fn request(page: &str, about: &str) -> WikiRequest {
        WikiRequest { page: page.to_string(), about: about.to_string() }
    }

    fn axolotl() -> Pages {
        pages(&[("axolotl", "Axolotl", AXOLOTL)])
    }

    fn files_of(dir: &Path) -> Vec<String> {
        std::fs::read_dir(dir).unwrap().map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned()).collect()
    }

    // clean and sections

    #[test]
    fn keeps_the_java_figure_and_drops_what_only_bedrock_does() {
        assert_eq!(clean("within 10\u{200C}[JE  only] / 16\u{200C}[BE  only] blocks."), "within 10 blocks.");
    }

    #[test]
    fn cuts_at_headings_and_calls_what_comes_first_the_intro() {
        assert_eq!(sections(AXOLOTL).iter().map(|section| section.title.as_str()).collect::<Vec<_>>(), ["Intro", "Spawning", "Behavior", "Breeding", "Sounds", "Trivia"]);
    }

    // excerptOf

    #[test]
    fn gives_the_intro_and_the_sections_that_share_words_with_what_is_asked() {
        let Excerpted { text, sections: used } = excerpt_of(AXOLOTL, "breeding", EXCERPT_LENGTH, None);
        assert_eq!(used[..2], ["Intro", "Breeding"]);
        assert!(text.contains("5 minutes"));
        assert!(!text.contains("16"));
    }

    #[test]
    fn leaves_out_sections_that_say_nothing_a_player_asks_about() {
        let text = excerpt_of(AXOLOTL, "sounds", EXCERPT_LENGTH, None).text;
        assert!(!text.contains("Trivia") && !text.contains("make sounds"));
    }

    #[test]
    fn stays_within_the_length_ending_on_a_sentence() {
        let long = format!("Intro.\n\n== Long ==\n{}", "A sentence that goes on. ".repeat(400));
        let text = excerpt_of(&long, "long", EXCERPT_LENGTH, None).text;
        assert!(js::length(&text) <= EXCERPT_LENGTH);
        assert!(text.ends_with('.'));
    }

    // Not in the TypeScript tests: the same on text that is not ASCII, counted as JavaScript counts.
    // The figures are those `excerptOf`, `clean` and `sections` of wiki.ts give for the same texts.
    #[test]
    fn counts_and_reads_a_text_as_javascript_does() {
        let long = format!("Intro.\n\n== Long ==\n{}", "Une phrase qui dure, été comme hiver 😀. ".repeat(400));
        let text = excerpt_of(&long, "long", EXCERPT_LENGTH, None).text;
        assert_eq!(js::length(&text), 2481);
        assert!(text.ends_with("me hiver 😀."));
        // Cut where no sentence ends, the mark of the cut comes on top of the length: one more than it, as in the TypeScript.
        let long = format!("Intro.\n\n== Long ==\n{}", "😀".repeat(3000));
        let text = excerpt_of(&long, "long", EXCERPT_LENGTH, None).text;
        assert_eq!(js::length(&text), 2501);
        assert!(text.ends_with("😀…"));
        assert_eq!(clean("a\u{A0}/ x\u{200C}[BE only] b\u{FEFF}"), "a b");
        assert_eq!(sections("== A\r ==\nbody\n==B==\r\nc"), [Section { title: "A".to_string(), body: "body\n==B==\r\nc".to_string() }]);
    }

    // the wiki

    #[tokio::test]
    async fn finds_a_page_by_its_title_redirections_followed_and_keeps_it() {
        let dir = tempfile::tempdir().unwrap();
        let get = fake_fetch(axolotl(), &[]);
        let options = || WikiOptions { dir: Some(dir.path().to_path_buf()), fetch: Some(get.clone()), ..WikiOptions::default() };
        let wiki = create_wiki(options());
        let first = wiki.lookup(&request("Axolotl", "breeding"), None).await.unwrap().unwrap();
        assert_eq!(first.page, "Axolotl");
        assert!(!first.cached);
        let second = create_wiki(options()).lookup(&request("axolotl", "spawning"), None).await.unwrap().unwrap();
        assert!(second.cached);
        assert!(second.text.contains("lush caves"));
        assert_eq!(get.asked.borrow().len(), 1);
    }

    #[tokio::test]
    async fn falls_back_to_a_search_that_skips_the_pages_of_versions() {
        let get = fake_fetch(pages(&[("tutorials/iron farming", "Tutorials/Iron farming", "Iron farms make iron.")]), &["Java Edition 1.14", "Java Edition 19w14b", "Tutorials/Iron farming"]);
        let found = create_wiki(WikiOptions { fetch: Some(get.clone()), ..WikiOptions::default() }).lookup(&request("Iron Farm", "how to build"), None).await.unwrap().unwrap();
        assert_eq!(found.page, "Tutorials/Iron farming");
        assert_eq!(*get.asked.borrow(), ["Iron Farm", "search:Iron Farm how to build", "Tutorials/Iron farming"]);
    }

    #[tokio::test]
    async fn is_not_fooled_by_a_page_that_only_lists_others() {
        let get = fake_fetch(pages(&[("bat", "Bat", "Bat may refer to:\n- the mob")]), &[]);
        assert_eq!(create_wiki(WikiOptions { fetch: Some(get), ..WikiOptions::default() }).lookup(&request("Bat", "x"), None).await.unwrap(), None);
    }

    #[tokio::test]
    async fn serves_an_old_page_when_the_wiki_cannot_be_reached_and_throws_when_it_holds_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let broken = fake_fetch(axolotl(), &[]);
        let clock = Rc::new(Cell::new(0i64));
        let now = clock.clone();
        let wiki = create_wiki(WikiOptions { dir: Some(dir.path().to_path_buf()), fetch: Some(broken.clone()), now: Some(Rc::new(move || now.get())), ..WikiOptions::default() });
        wiki.lookup(&request("Axolotl", "breeding"), None).await.unwrap();
        broken.up.set(false);
        clock.set(8 * 24 * 3_600_000); // past the week
        assert!(wiki.lookup(&request("Axolotl", "breeding"), None).await.unwrap().unwrap().cached);
        let failed = wiki.lookup(&request("Wolf", "taming"), None).await.expect_err("nothing kept");
        assert!(failed.to_string().contains("offline"));
    }

    #[tokio::test]
    async fn reads_a_damaged_cache_file_as_an_empty_one() {
        let dir = tempfile::tempdir().unwrap();
        let get = fake_fetch(axolotl(), &[]);
        std::fs::write(dir.path().join("axolotl.json"), "{not json").unwrap();
        let found = create_wiki(WikiOptions { dir: Some(dir.path().to_path_buf()), fetch: Some(get), now: Some(Rc::new(|| 1234)), ..WikiOptions::default() }).lookup(&request("Axolotl", "breeding"), None).await.unwrap().unwrap();
        assert!(!found.cached);
        // Not in the TypeScript test: the file written over it is the one the TypeScript writes, key for key.
        assert_eq!(std::fs::read_to_string(dir.path().join("axolotl.json")).unwrap(), json!({ "title": "Axolotl", "text": AXOLOTL, "at": 1234 }).to_string());
    }

    #[tokio::test]
    async fn keeps_two_titles_that_only_differ_by_a_sign_apart() {
        let dir = tempfile::tempdir().unwrap();
        let get = fake_fetch(pages(&[("nether portal", "Nether portal", "A portal to the Nether."), ("nether-portal", "Nether-portal", "Something else altogether."), ("nether/portal", "Nether/portal", "A third page.")]), &[]);
        let wiki = || create_wiki(WikiOptions { dir: Some(dir.path().to_path_buf()), fetch: Some(get.clone()), ..WikiOptions::default() });
        assert!(wiki().lookup(&request("Nether portal", "x"), None).await.unwrap().unwrap().text.contains("A portal to the Nether"));
        // Each is read from the wiki, not from the file of the other, and answers for itself from then on.
        for (page, text) in [("Nether-portal", "Something else"), ("Nether/portal", "A third page"), ("Nether portal", "A portal to the Nether")] {
            let found = wiki().lookup(&request(page, "x"), None).await.unwrap().unwrap();
            assert_eq!(found.cached, page == "Nether portal");
            assert!(found.text.contains(text));
            assert!(wiki().lookup(&request(page, "x"), None).await.unwrap().unwrap().text.contains(text));
        }
        assert_eq!(*get.asked.borrow(), ["Nether portal", "Nether-portal", "Nether/portal"]);
        // A title of plain words keeps the file it always had; a sign is written out, and so is what is not ASCII.
        let mut files = files_of(dir.path());
        files.sort();
        assert_eq!(files, ["nether-portal.json", "nether_2dportal.json", "nether_2fportal.json"]);
        assert_eq!(file_name("thé_1"), Some("th_c3_a9_5f1.json".to_string()));
        assert_eq!(file_name(&"a".repeat(201)), None);
    }

    #[tokio::test]
    async fn keeps_no_more_than_a_hundred_pages_the_oldest_going_first() {
        let dir = tempfile::tempdir().unwrap();
        let mut all = Pages::new();
        for i in 0..102 {
            all.insert(format!("page {i}"), (format!("Page {i}"), format!("Page {i} text.")));
        }
        let get = fake_fetch(all, &[]);
        let clock = Cell::new(1i64);
        let wiki = create_wiki(WikiOptions {
            dir: Some(dir.path().to_path_buf()),
            fetch: Some(get),
            now: Some(Rc::new(move || {
                clock.set(clock.get() + 1);
                clock.get() - 1
            })),
            ..WikiOptions::default()
        });
        for i in 0..102 {
            wiki.lookup(&request(&format!("Page {i}"), "x"), None).await.unwrap();
            tokio::time::sleep(Duration::from_millis(2)).await; // file times differ
        }
        let files = files_of(dir.path());
        assert_eq!(files.len(), 100);
        assert!(!files.contains(&"page-0.json".to_string()));
        assert!(files.contains(&"page-101.json".to_string()));
    }

    /// A ranker that gives the same scores whatever it is asked, or fails.
    struct Scores(Option<Vec<f64>>);

    #[async_trait(?Send)]
    impl Ranker for Scores {
        async fn rank(&self, _query: &str, _texts: &[String], _signal: Option<&CancellationToken>) -> anyhow::Result<Vec<f64>> {
            self.0.clone().ok_or_else(|| anyhow!("no model"))
        }
    }

    #[tokio::test]
    async fn chooses_the_sections_by_meaning_when_it_can_and_by_words_when_the_ranker_fails() {
        let get = fake_fetch(axolotl(), &[]);
        let with = |rank: Scores| create_wiki(WikiOptions { fetch: Some(get.clone()), rank: Some(Rc::new(rank)), ..WikiOptions::default() });
        // Scores follow the order of the sections kept: Spawning, Behavior, Breeding.
        let by_meaning = with(Scores(Some(vec![0.1, 0.9, 0.2]))).lookup(&request("Axolotl", "breeding"), None).await.unwrap().unwrap();
        assert_eq!(by_meaning.sections[..2], ["Intro", "Behavior"]);
        let by_words = with(Scores(None)).lookup(&request("Axolotl", "breeding"), None).await.unwrap().unwrap();
        assert_eq!(by_words.sections[..2], ["Intro", "Breeding"]);
    }

    #[tokio::test]
    async fn gives_up_when_told_to() {
        let signal = CancellationToken::new();
        signal.cancel();
        let get = fake_fetch(Pages::new(), &[]);
        let failed = create_wiki(WikiOptions { fetch: Some(get.clone()), ..WikiOptions::default() }).lookup(&request("Wolf", "x"), Some(&signal)).await.expect_err("given up");
        assert!(failed.to_string().contains("aborted"));
        assert!(get.asked.borrow().is_empty());
    }
}
