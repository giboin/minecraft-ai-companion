// What a pattern means: the tasks it turns into, which the engine already knows how to carry
// out. There is no other semantics. Pure: nothing here touches the game.
use std::cell::Cell;
use std::time::{SystemTime, UNIX_EPOCH};

use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;
use regex::{Captures, Regex};
use serde_json::{json, Map, Value};
use vocab::items::{resolve_item, ItemResolution};
use vocab::js;
use vocab::room::Facing;
use vocab::shapes::{shape_extent, Heading, Shape};
use vocab::site::{Footprint, Terrain};
use vocab::{BuildLocation, BuildMark, BuildSite, GameData, Purpose, ScriptGoal, ScriptTask, Task, Work, INSIDE, OUTSIDE};

use super::expr::{evaluate, name_of, Env, EnvValue, Named};
use super::schema::{mark_place, range_of, Arg, Diagnostic, Ensures, ExampleArg, Expr, Param, Pattern, ScriptStep, SCRIPT_STEP, STRUCTURE_STEP};
use super::structure::lay_out;
use crate::schema::{self, explain_variant, kind_of, whole_numbers, BoxRequest, BuildRequest, TaskRequest, TASK_REQUESTS};
use crate::typebox::{self as ty, js_keys, js_string, Schema};

/**
 * A task of a turn other than the call of a pattern. TypeScript takes the call out of the type
 * (`Exclude<TaskRequest, { type: 'do' }>`); here it is the same type, and `resolve` is never
 * handed a `TaskRequest::Do`.
 */
pub type PlainRequest = TaskRequest;

/**
 * Turns one task of a turn into a task of the engine, or says why it cannot: the very
 * check a turn of the model goes through. Its second argument is the places the steps before made known.
 */
pub type Resolve<'a> = dyn Fn(&PlainRequest, &[String]) -> Result<Task, String> + 'a;

pub struct ExpandContext<'a> {
    pub data: &'a dyn GameData,
    /** The patterns that can be called, in the order they were taught (a `Map` in TypeScript). */
    pub library: &'a IndexMap<String, Pattern>,
    /** Where and which way, as the caller wrote them: the default of every step that does not say. */
    pub at: Option<String>,
    pub direction: Option<Facing>,
    /** Right on the spot asked for rather than on the nearest clear one; and what is done to the ground first. */
    pub exact: bool,
    pub terrain: Option<Terrain>,
    pub resolve: &'a Resolve<'a>,
    /** Places made known before this pattern starts. */
    pub places: Vec<String>,
    /** The time the frame of the call is named after, in milliseconds: `Date.now` when left out. */
    pub clock: Option<&'a dyn Fn() -> i64>,
}

/** What a pattern turned into: `{ ok: true, tasks, places }` in TypeScript. */
#[derive(Debug, Clone, PartialEq)]
pub struct Expanded {
    pub tasks: Vec<Task>,
    pub places: Vec<String>,
}

/** The tasks and the places they make known, or everything that is wrong (`{ ok: false, errors }`). */
pub type Expansion = Result<Expanded, Vec<Diagnostic>>;

const MAX_DEPTH: usize = 8;
/** What a pattern may not do: what may be taken out of chests, and from which, is the player's word, never that of a pattern someone wrote. */
const PLAYER_ONLY: [&str; 2] = ["reserve", "take"];
static STEP_TASKS: Lazy<Vec<&'static Schema>> = Lazy::new(|| TASK_REQUESTS.iter().filter(|variant| !kind_of(variant).is_some_and(|kind| PLAYER_ONLY.contains(&kind))).collect());
/** Every kind of step: the tasks of a turn, and the two that only a pattern has. */
pub static STEP_TYPES: Lazy<Vec<&'static str>> = Lazy::new(|| STEP_TASKS.iter().filter_map(|variant| kind_of(variant)).chain(["structure", "script"]).collect());

thread_local! {
    /// How many calls were laid out by this process: the companion runs on one thread.
    static SITES: Cell<u64> = const { Cell::new(0) };
}

/** `Date.now()`. */
fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as i64)
}

/** `number.toString(36)`, for a whole number. */
fn base36(number: i64) -> String {
    const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";
    let mut rest = number.unsigned_abs();
    let mut digits = Vec::new();
    loop {
        digits.push(DIGITS[(rest % 36) as usize]);
        rest /= 36;
        if rest == 0 {
            break;
        }
    }
    if number < 0 {
        digits.push(b'-');
    }
    digits.iter().rev().map(|digit| *digit as char).collect()
}

/** A key JavaScript treats as an array index: such keys come first in an object, in ascending order. */
fn index_key(key: &str) -> Option<u32> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|index| *index < u32::MAX)
}

/** `Object.entries`: nothing keeps an argument from being called "1", and JavaScript goes through such keys first. */
fn entries<V>(object: &IndexMap<String, V>) -> Vec<(&String, &V)> {
    let mut indices: Vec<(u32, (&String, &V))> = object.iter().filter_map(|entry| index_key(entry.0).map(|index| (index, entry))).collect();
    indices.sort_by_key(|(index, _)| *index);
    let mut all: Vec<(&String, &V)> = indices.into_iter().map(|(_, entry)| entry).collect();
    all.extend(object.iter().filter(|entry| index_key(entry.0).is_none()));
    all
}

/** `JSON.stringify` of a string. */
fn quoted(text: &str) -> String {
    Value::String(text.to_string()).to_string()
}

/** The usual value of a parameter, `None` when it has none. */
fn default_of(param: &Param) -> Option<EnvValue> {
    match param {
        Param::Number(param) => param.default.map(EnvValue::Number),
        Param::Choice(param) => param.default.clone().map(EnvValue::Name),
        Param::Flag(param) => param.default.map(EnvValue::Flag),
    }
}

/** What a small model writes for a yes or a no. */
fn flag_word(word: &str) -> Option<bool> {
    match word {
        "true" | "yes" | "1" => Some(true),
        "false" | "no" | "0" => Some(false),
        _ => None,
    }
}

/** `{ env, errors }`: the parameters of a call, and what is wrong with its arguments. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bound {
    pub env: Env,
    pub errors: Vec<String>,
}

static NO_PARAMS: Lazy<IndexMap<String, Param>> = Lazy::new(IndexMap::new);

fn params_of(pattern: &Pattern) -> &IndexMap<String, Param> {
    pattern.params.as_ref().unwrap_or(&NO_PARAMS)
}

/** What a parameter is given, by a call (`Arg`) or by the example of a pattern, where a number may be any number. */
enum Given {
    Null,
    Integer(i64),
    /** A number that is not whole: only an example can hold one, a call is held to whole numbers by its schema. */
    Fraction(f64),
    Text(String),
    Flag(bool),
}

/** The parameters of a call: the defaults, overridden by the arguments given. */
pub fn bind(pattern: &Pattern, args: &IndexMap<String, Arg>) -> Bound {
    let given = entries(args)
        .into_iter()
        .map(|(name, value)| {
            let value = match value {
                Arg::Null => Given::Null,
                Arg::Integer(number) => Given::Integer(*number),
                Arg::Text(text) => Given::Text(text.clone()),
                Arg::Flag(flag) => Given::Flag(*flag),
            };
            (name, value)
        })
        .collect();
    bind_given(pattern, given)
}

/** The same for what `exampleArgs` gives: `bind(pattern, pattern.exampleArgs)` in TypeScript, where both are one type. */
pub fn bind_example(pattern: &Pattern, args: &IndexMap<String, ExampleArg>) -> Bound {
    let given = entries(args)
        .into_iter()
        .map(|(name, value)| {
            let value = match value {
                ExampleArg::Text(text) => Given::Text(text.clone()),
                ExampleArg::Flag(flag) => Given::Flag(*flag),
                ExampleArg::Number(number) => match number.as_i64().or_else(|| number.as_f64().filter(|float| float.fract() == 0.0 && float.abs() < 9.007_199_254_740_992e15).map(|float| float as i64)) {
                    Some(whole) => Given::Integer(whole),
                    None => Given::Fraction(number.as_f64().unwrap_or(f64::NAN)),
                },
            };
            (name, value)
        })
        .collect();
    bind_given(pattern, given)
}

fn bind_given(pattern: &Pattern, given: Vec<(&String, Given)>) -> Bound {
    let mut errors: Vec<String> = Vec::new();
    let params = params_of(pattern);
    let mut env: Env = entries(params).into_iter().filter_map(|(name, param)| default_of(param).map(|value| (name.clone(), value))).collect();
    let known: Vec<&str> = entries(params).into_iter().map(|(name, _)| name.as_str()).collect();
    let of = &pattern.name;
    for (name, value) in &given {
        let name = *name;
        // `String(value)`, and `JSON.stringify(value)`.
        let (said, written) = match value {
            Given::Null => continue,
            Given::Integer(number) => (number.to_string(), number.to_string()),
            Given::Fraction(number) => (ty::js_number(&json!(number)), ty::js_number(&json!(number))),
            Given::Text(text) => (text.clone(), quoted(text)),
            Given::Flag(flag) => (flag.to_string(), flag.to_string()),
        };
        let Some(param) = params.get(name) else {
            errors.push(format!("\"{of}\" has no parameter \"{name}\"{}.", if known.is_empty() { " (it has none)".to_string() } else { format!(" (it has: {})", known.join(", ")) }));
            continue;
        };
        match (param, value) {
            (Param::Flag(_), _) => {
                // Small models write a yes or a no in many ways.
                let flag = match value {
                    Given::Flag(flag) => Some(*flag),
                    _ => flag_word(&js::trim(&said).to_lowercase()),
                };
                match flag {
                    Some(flag) => {
                        env.insert(name.clone(), EnvValue::Flag(flag));
                    }
                    None => errors.push(format!("\"{name}\" of \"{of}\" is true or false, not {written}.")),
                }
            }
            (Param::Choice(param), Given::Flag(flag)) => errors.push(format!("\"{name}\" of \"{of}\" is one of {}, not {flag}.", param.choices.join(", "))),
            (Param::Number(param), Given::Flag(flag)) => errors.push(format!("\"{name}\" of \"{of}\" is a number from {} to {}, not {flag}.", param.min, param.max)),
            (Param::Choice(param), _) => {
                // Written the way a player says it: "Sugar Cane" is sugar_cane.
                let chosen = js::one_word(&said);
                if param.choices.contains(&chosen) {
                    env.insert(name.clone(), EnvValue::Name(chosen));
                } else {
                    errors.push(format!("\"{name}\" of \"{of}\" is one of {}, not {written}.", param.choices.join(", ")));
                }
            }
            (Param::Number(param), Given::Text(_)) => errors.push(format!("\"{name}\" of \"{of}\" is a number from {} to {}, not {written}.", param.min, param.max)),
            (Param::Number(param), Given::Integer(number)) if *number >= param.min && *number <= param.max => {
                env.insert(name.clone(), EnvValue::Number(*number));
            }
            (Param::Number(param), _) => errors.push(format!("\"{name}\" of \"{of}\" goes from {} to {}, not {said}.", param.min, param.max)),
        }
    }
    // Those without a default, left out or null.
    for (name, param) in entries(params) {
        if default_of(param).is_none() && !given.iter().any(|(known, value)| *known == name && !matches!(value, Given::Null)) {
            errors.push(format!("\"{name}\" of \"{of}\" has no usual value and was not given: it is {}.", range_of(param)));
        }
    }
    Bound { env, errors }
}

/** The parameters a call has to give and does not: those without a default, left out or null. */
pub fn missing_params(pattern: &Pattern, args: &IndexMap<String, Arg>) -> Vec<String> {
    entries(params_of(pattern)).into_iter().filter(|(name, param)| default_of(param).is_none() && matches!(args.get(*name), None | Some(Arg::Null))).map(|(name, _)| name.clone()).collect()
}

/** The spaces of JavaScript's `\s`, which are not quite those of the `regex` crate. */
const SPACE: &str = r"[\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}]";
/** /(^|\s)@([a-z][a-z0-9_]*)/g */
static MARK_WORD: Lazy<Regex> = Lazy::new(|| Regex::new(&format!("(^|{SPACE})@([a-z][a-z0-9_]*)")).expect("a pattern that is read"));
/** /^\s*(say|write)\b/ */
static FREE_TEXT: Lazy<Regex> = Lazy::new(|| Regex::new(&format!(r"^{SPACE}*(say|write)(?-u:\b)")).expect("a pattern that is read"));

/** One call of a pattern: what the formulas and the marks of its steps are read with. */
struct Call<'a> {
    pattern: &'a Pattern,
    env: &'a Env,
    mark_names: &'a IndexSet<String>,
}

impl Call<'_> {
    fn place(&self, mark: &str) -> String {
        mark_place(&self.pattern.name, mark)
    }

    fn number(&self, expr: Option<&Expr>, fallback: i64, at: &str, errors: &mut Vec<Diagnostic>) -> i64 {
        let Some(expr) = expr else { return fallback };
        match evaluate(expr, self.env) {
            Ok(value) => value,
            Err(error) => {
                errors.push(Diagnostic { path: at.to_string(), message: error });
                fallback
            }
        }
    }

    fn not_a_mark(&self, mark: &str) -> String {
        let marks = if self.mark_names.is_empty() { String::new() } else { format!(" (marks: {})", self.mark_names.iter().map(String::as_str).collect::<Vec<_>>().join(", ")) };
        format!("\"{mark}\" is not a mark of this pattern{marks}")
    }

    /** Formulas become numbers and marks become places, wherever they are written in the step. */
    fn filled(&self, value: &Value, at: &str, errors: &mut Vec<Diagnostic>) -> Value {
        match value {
            Value::String(text) if text.starts_with('=') => match name_of(text, self.env) {
                Some(Named::Name(name)) => Value::String(name),
                Some(Named::Flag(flag)) => Value::Bool(flag),
                None => json!(self.number(Some(&Expr::Formula(text.clone())), 0, at, errors)),
            },
            Value::String(text) if text.starts_with('@') => {
                let mark = &text[1..];
                if self.mark_names.contains(mark) {
                    return Value::String(self.place(mark));
                }
                errors.push(Diagnostic { path: at.to_string(), message: self.not_a_mark(mark) });
                value.clone()
            }
            Value::Array(items) => Value::Array(items.iter().enumerate().map(|(index, entry)| self.filled(entry, &format!("{at}/{index}"), errors)).collect()),
            Value::Object(fields) => Value::Object(js_keys(fields).into_iter().map(|key| (key.clone(), self.filled(&fields[key], &format!("{at}/{key}"), errors))).collect()),
            _ => value.clone(),
        }
    }

    /** The place a mark is, for a script: one that is a mark of the pattern, and already laid out. */
    fn known(&self, mark: &str, at: &str, laid_out: bool, errors: &mut Vec<Diagnostic>) -> String {
        if !self.mark_names.contains(mark) {
            errors.push(Diagnostic { path: at.to_string(), message: self.not_a_mark(mark) });
        } else if !laid_out {
            errors.push(Diagnostic { path: at.to_string(), message: format!("\"{mark}\" is known only once a structure is built: put a \"structure\" step before") });
        }
        self.place(mark)
    }
}

fn facing_of(heading: Heading) -> schema::Facing {
    match heading {
        Heading::Forward => schema::Facing::Forward,
        Heading::Back => schema::Facing::Back,
        Heading::Left => schema::Facing::Left,
        Heading::Right => schema::Facing::Right,
    }
}

fn direction_of(facing: Facing) -> schema::Direction {
    match facing {
        Facing::North => schema::Direction::North,
        Facing::South => schema::Direction::South,
        Facing::East => schema::Direction::East,
        Facing::West => schema::Direction::West,
    }
}

/** Turn a pattern into tasks. Every error says which step it comes from. */
pub fn expand(pattern: &Pattern, args: &IndexMap<String, Arg>, context: &ExpandContext, depth: usize) -> Expansion {
    let Bound { env, errors: wrong_args } = bind(pattern, args);
    let mut errors: Vec<Diagnostic> = wrong_args.into_iter().map(|message| Diagnostic { path: "/args".to_string(), message }).collect();
    if depth > MAX_DEPTH {
        errors.push(Diagnostic { path: "/steps".to_string(), message: format!("\"{}\" calls too many patterns inside one another.", pattern.name) });
    }
    if !errors.is_empty() {
        return Err(errors);
    }

    let no_structures = IndexMap::new();
    let structures = pattern.structures.as_ref().unwrap_or(&no_structures);
    let laid = lay_out(structures, &env);
    let mark_names: IndexSet<String> = entries(structures).into_iter().flat_map(|(_, structure)| structure.marks.iter().flat_map(|marks| entries(marks)).map(|(mark, _)| mark.clone())).collect();
    let call = Call { pattern, env: &env, mark_names: &mark_names };
    // All the structures of this call share one frame, fixed by the first one built.
    // Unique across restarts too: a queue saved before one must not share its frame with a call made after.
    let count = SITES.with(|sites| {
        sites.set(sites.get() + 1);
        sites.get()
    });
    let site = format!("{}#{}.{count}", pattern.name, base36(context.clock.map_or_else(now, |clock| clock())));
    // Room is looked for once, for everything the pattern builds.
    let mut footprint: Option<Footprint> = None;
    for cell in laid.structures.values().flatten() {
        footprint = Some(match footprint {
            None => Footprint { min: cell.at, max: cell.at },
            Some(bounds) => Footprint { min: [0, 1, 2].map(|axis| bounds.min[axis].min(cell.at[axis])), max: [0, 1, 2].map(|axis| bounds.max[axis].max(cell.at[axis])) },
        });
    }
    let mut places: Vec<String> = context.places.clone();
    let mut tasks: Vec<Task> = Vec::new();
    let mut laid_out = false;

    for (index, step) in pattern.steps.iter().enumerate() {
        let path = format!("/steps/{index}");
        let fail = |errors: &mut Vec<Diagnostic>, message: String, at: &str| errors.push(Diagnostic { path: at.to_string(), message });
        let written = step.to_value();

        if step.kind() == "structure" {
            if !ty::check(&STRUCTURE_STEP, &written) {
                fail(&mut errors, "a \"structure\" step has exactly these fields: type, name".to_string(), &path);
                continue;
            }
            let name = step.get("name").and_then(Value::as_str).unwrap_or("");
            let Some(cells) = laid.structures.get(name) else {
                let names = if laid.structures.is_empty() { String::new() } else { format!(" (structures: {})", laid.structures.keys().map(String::as_str).collect::<Vec<_>>().join(", ")) };
                fail(&mut errors, format!("\"{name}\" is not a structure of this pattern{names}"), &format!("{path}/name"));
                continue;
            };
            if !laid_out {
                errors.extend(laid.problems.iter().cloned());
            }
            let request = TaskRequest::Build(BuildRequest {
                shape: schema::Shape::Boxes,
                block: None,
                width: None,
                length: None,
                height: None,
                at: context.at.clone(),
                direction: context.direction.map(direction_of),
                irrigate: None,
                boxes: cells.iter().map(|cell| BoxRequest { block: cell.block.clone(), from: cell.at, to: cell.at, facing: cell.facing.map(facing_of) }).collect(),
            });
            let built = match (context.resolve)(&request, &places) {
                Ok(task) => task,
                Err(message) => {
                    fail(&mut errors, message, &path);
                    continue;
                }
            };
            let Work::Build(build) = built.work else { continue };
            // Said by the name its writer gave it: its boxes tell nobody what it is.
            let purpose = Some(Purpose { part: Some(name.to_string()), ..Purpose::default() });
            // The first task laid out fixes the frame, and with it where every mark is.
            let shared = BuildSite { key: site.clone(), frame: None, footprint, exact: context.exact };
            let marks: Option<Vec<BuildMark>> = if laid_out { None } else { Some(laid.marks.iter().map(|(mark, at)| BuildMark { place: call.place(mark), at: *at }).collect()) };
            // Room is made first, once, for everything the pattern builds.
            let terrain = context.terrain.unwrap_or(if context.exact { Terrain::Clear } else { Terrain::None });
            match terrain.mode().filter(|_| !laid_out) {
                Some(mode) => {
                    let mut room = build.clone();
                    room.shape = Shape::Boxes { boxes: Vec::new() };
                    room.site = Some(shared.clone());
                    room.terrain = Some(mode);
                    room.marks = marks.or(room.marks);
                    tasks.push(Task { work: Work::Build(room), purpose: purpose.clone() });
                    let mut whole = build;
                    whole.site = Some(shared);
                    tasks.push(Task { work: Work::Build(whole), purpose });
                }
                None => {
                    let mut whole = build;
                    whole.site = Some(shared);
                    whole.marks = marks.or(whole.marks);
                    tasks.push(Task { work: Work::Build(whole), purpose });
                }
            }
            if !laid_out {
                places.extend(laid.marks.keys().map(|mark| call.place(mark)));
            }
            laid_out = true;
            continue;
        }

        if step.kind() == "script" {
            if let Some(first) = ty::first_error(&SCRIPT_STEP, &written) {
                fail(&mut errors, format!("{} (a \"script\" has exactly these fields: type, ensures, do)", first.message), &format!("{path}{}", first.path));
                continue;
            }
            let script: ScriptStep = match serde_json::from_value(written) {
                Ok(script) => script,
                // Only a number no formula can hold: the schema has let the step through.
                Err(_) => {
                    fail(&mut errors, "not a valid script (a \"script\" has exactly these fields: type, ensures, do)".to_string(), &path);
                    continue;
                }
            };
            let goal = match &script.ensures {
                Ensures::Has { has, count } => {
                    let items = match resolve_item(has, context.data) {
                        ItemResolution::Found { items } => items,
                        ItemResolution::Unknown { suggestions } => {
                            let closest = if suggestions.is_empty() { String::new() } else { format!(". Closest names: {}", suggestions.join(", ")) };
                            fail(&mut errors, format!("\"{has}\" is not an item{closest}"), &format!("{path}/ensures/has"));
                            Vec::new()
                        }
                    };
                    ScriptGoal::Has { items, count: call.number(count.as_ref(), 1, &format!("{path}/ensures/count"), &mut errors) }
                }
                Ensures::Block { block, is } => {
                    // A family named there means any of its members.
                    let blocks = is
                        .iter()
                        .flat_map(|name| match resolve_item(name, context.data) {
                            ItemResolution::Found { items } => items,
                            ItemResolution::Unknown { .. } => vec![name.clone()],
                        })
                        .collect();
                    ScriptGoal::Block { place: call.known(block.get(1..).unwrap_or(""), &format!("{path}/ensures/block"), laid_out, &mut errors), blocks }
                }
                Ensures::Creatures { creatures, near, within, count } => ScriptGoal::Creatures {
                    mob: js::one_word(creatures),
                    place: call.known(near.get(1..).unwrap_or(""), &format!("{path}/ensures/near"), laid_out, &mut errors),
                    within: call.number(within.as_ref(), 4, &format!("{path}/ensures/within"), &mut errors),
                    count: call.number(count.as_ref(), 1, &format!("{path}/ensures/count"), &mut errors),
                },
            };
            // Marks are spelled out as places; "say" and "write" carry free text, where an @ may be just an @.
            let bricks = script
                .r#do
                .iter()
                .enumerate()
                .map(|(at, line)| {
                    let free = FREE_TEXT.is_match(line);
                    MARK_WORD
                        .replace_all(line, |found: &Captures| {
                            let (space, mark) = (&found[1], &found[2]);
                            if free && !mark_names.contains(mark) {
                                found[0].to_string()
                            } else {
                                format!("{space}@{}", call.known(mark, &format!("{path}/do/{at}"), laid_out, &mut errors))
                            }
                        })
                        .into_owned()
                })
                .collect();
            tasks.push(Task::from(ScriptTask { label: format!("{}, step {}", pattern.name, index + 1), ensures: goal, bricks }));
            continue;
        }

        let Some(variant) = STEP_TASKS.iter().copied().find(|candidate| kind_of(candidate) == Some(step.kind())) else {
            fail(&mut errors, format!("\"{}\" is not a kind of step; it is one of: {}", js_string(step.get("type")), STEP_TYPES.join(", ")), &format!("{path}/type"));
            continue;
        };

        // Fields left out are null, as the model would write them; "at" and "direction" default to those of the call.
        let before = errors.len();
        let mut request: Map<String, Value> = js_keys(&step.0).into_iter().map(|key| (key.clone(), call.filled(&step.0[key], &format!("{path}/{key}"), &mut errors))).collect();
        if errors.len() > before {
            continue;
        }
        let properties = variant.get("properties").and_then(Value::as_object);
        let required: Vec<&str> = variant.get("required").and_then(Value::as_array).map(|names| names.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
        for (key, schema) in properties.into_iter().flatten() {
            // An optional field ("irrigate") stays out rather than null, which it does not take.
            if request.contains_key(key) || !required.contains(&key.as_str()) {
                continue;
            }
            let blank = match schema.get("type").and_then(Value::as_str) {
                Some("array") => json!([]),
                Some("object") => json!({}),
                _ => Value::Null,
            };
            request.insert(key.clone(), blank);
        }
        let takes = |key: &str| properties.is_some_and(|properties| properties.contains_key(key));
        if takes("at") && request.get("at").is_none_or(Value::is_null) {
            request.insert("at".to_string(), json!(context.at));
        }
        if takes("direction") && request.get("direction").is_none_or(Value::is_null) {
            request.insert("direction".to_string(), json!(context.direction.map(Facing::as_str)));
        }
        let mut request = Value::Object(request);
        if let Some(problem) = explain_variant(std::slice::from_ref(variant), &request, &path) {
            fail(&mut errors, problem.message, &problem.path);
            continue;
        }
        whole_numbers(&mut request);
        let typed: TaskRequest = match serde_json::from_value(request) {
            Ok(typed) => typed,
            // Only a number too large to be one: the schema has let the step through.
            Err(error) => {
                fail(&mut errors, format!("{error} (a \"{}\" step)", step.kind()), &path);
                continue;
            }
        };

        if let TaskRequest::Do(done) = &typed {
            let Some(callee) = context.library.get(&done.pattern) else {
                let known = if context.library.is_empty() { String::new() } else { format!(" (known: {})", context.library.keys().map(String::as_str).collect::<Vec<_>>().join(", ")) };
                fail(&mut errors, format!("\"{}\" is not a known pattern{known}", done.pattern), &format!("{path}/pattern"));
                continue;
            };
            // "exact" is about where this pattern goes; one it calls finds its own room, unless the step says otherwise.
            let inner = expand(
                callee,
                &done.args,
                &ExpandContext {
                    data: context.data,
                    library: context.library,
                    at: done.at.clone(),
                    direction: done.direction.and_then(|direction| Facing::parse(direction.as_str())),
                    exact: done.site == Some(schema::Site::Exact),
                    terrain: done.terrain.and_then(|terrain| Terrain::parse(terrain.as_str())),
                    resolve: context.resolve,
                    places: places.clone(),
                    clock: context.clock,
                },
                depth + 1,
            );
            match inner {
                Err(inner) => errors.extend(inner.into_iter().map(|error| Diagnostic { path: path.clone(), message: format!("in \"{}\", {}: {}", callee.name, error.path, error.message) })),
                Ok(inner) => {
                    tasks.extend(inner.tasks);
                    places = inner.places;
                }
            }
            continue;
        }
        let mut task = match (context.resolve)(&typed, &places) {
            Ok(task) => task,
            Err(message) => {
                fail(&mut errors, message, &path);
                continue;
            }
        };
        // A build of the pattern at the spot of the call is put where there is room for it, like
        // a structure, and in the same frame as the other builds of the pattern.
        if let (Work::Build(build), TaskRequest::Build(asked)) = (&mut task.work, &typed) {
            if let Some(block) = build.block.as_deref().filter(|_| asked.at == context.at && !matches!(build.shape, Shape::Space { .. }) && build.r#where != BuildLocation::Room) {
                let own = shape_extent(&build.shape, block);
                let extent = match (own, footprint) {
                    (Some(own), Some(all)) => Some(Footprint { min: [0, 1, 2].map(|axis| own.min[axis].min(all.min[axis])), max: [0, 1, 2].map(|axis| own.max[axis].max(all.max[axis])) }),
                    (own, all) => own.or(all),
                };
                build.site = Some(BuildSite { key: site.clone(), frame: None, footprint: extent, exact: context.exact });
            }
        }
        match &task.work {
            Work::Mark(mark) => places.push(mark.place.clone()),
            // A shelter has an inside and an outside, for the steps after it.
            Work::Build(build) if matches!(build.shape, Shape::Box { hollow: true, .. }) => places.extend([INSIDE.to_string(), OUTSIDE.to_string()]),
            _ => {}
        }
        tasks.push(task);
    }
    if !errors.is_empty() {
        return Err(errors);
    }
    // Each task says which pattern it comes from: the one that was called, with the one called inside it as the part.
    let named = tasks
        .into_iter()
        .map(|task| {
            let part = task.purpose.as_ref().and_then(|purpose| purpose.pattern.clone().or_else(|| purpose.part.clone())).filter(|part| *part != pattern.name);
            Task { work: task.work, purpose: Some(Purpose { pattern: Some(pattern.name.clone()), part, ..Purpose::default() }) }
        })
        .collect();
    Ok(Expanded { tasks: named, places })
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use super::*;
    use crate::patterns::blank_world::BLANK_WORLD;
    use crate::validate::{resolve_task, ValidationContext};

    /**
     * `fixtures/expand/expanded.json` is written by `fixtures/expand/write.ts`: what `expand` of
     * TypeScript made of each call, with every question it asked `resolveTask` of validate.ts (in
     * the blank world, as `call` of patterns.test.ts) and the answer it got. Here `resolve` is
     * `resolve_task` of validate.rs: it has to be asked the same questions and to give the same answers.
     */
    static RECORDED: Lazy<Value> = Lazy::new(|| serde_json::from_str(include_str!("../../fixtures/expand/expanded.json")).expect("the fixture is JSON"));

    fn library() -> IndexMap<String, Pattern> {
        RECORDED["library"].as_array().unwrap().iter().map(|pattern| serde_json::from_value::<Pattern>(pattern.clone()).unwrap()).map(|pattern| (pattern.name.clone(), pattern)).collect()
    }

    fn case(name: &str) -> &'static Value {
        RECORDED["cases"].as_array().unwrap().iter().find(|case| case["name"] == name).unwrap_or_else(|| panic!("no case \"{name}\""))
    }

    /** The frames are named after the time and the count of calls: the first of a case is #1, whenever it was made. */
    fn renamed(mut expansion: Value) -> Value {
        let mut seen: Vec<String> = Vec::new();
        for task in expansion["tasks"].as_array_mut().into_iter().flatten() {
            let Some(key) = task.get("site").and_then(|site| site.get("key")).and_then(Value::as_str).map(str::to_string) else { continue };
            let (pattern, frame) = key.split_once('#').expect("a frame is named \"pattern#time.count\"");
            let (time, count) = frame.split_once('.').expect("a frame is named \"pattern#time.count\"");
            assert!(!time.is_empty() && time.bytes().all(|digit| digit.is_ascii_digit() || digit.is_ascii_lowercase()) && count.parse::<u64>().is_ok(), "{key}");
            let nth = seen.iter().position(|known| *known == key).unwrap_or_else(|| {
                seen.push(key.clone());
                seen.len() - 1
            });
            task["site"]["key"] = json!(format!("{pattern}#{}", nth + 1));
        }
        expansion
    }

    fn written(expansion: &Expansion) -> Value {
        match expansion {
            Ok(expanded) => json!({ "ok": true, "tasks": expanded.tasks, "places": expanded.places }),
            Err(errors) => json!({ "ok": false, "errors": errors }),
        }
    }

    /** The call of a case made again: `resolve` has to be asked the same things in the same order, and to answer what it answered then. */
    fn replay(case: &Value) -> Expansion {
        let name = case["name"].as_str().unwrap();
        let pattern: Pattern = serde_json::from_value(case["pattern"].clone()).unwrap_or_else(|error| panic!("{name}: {error}"));
        let args: IndexMap<String, Arg> = serde_json::from_value(case["args"].clone()).unwrap();
        let calls = case["calls"].as_array().unwrap();
        let asked = RefCell::new(0_usize);
        let resolve = |request: &TaskRequest, places: &[String]| -> Result<Task, String> {
            let nth = asked.replace_with(|nth| *nth + 1);
            let recorded = calls.get(nth).unwrap_or_else(|| panic!("{name}: one question too many, {}", json!(request)));
            assert_eq!(json!(request), recorded["request"], "{name}: question {nth}");
            assert_eq!(json!(places), recorded["places"], "{name}: the places known at question {nth}");
            // The answer is that of `resolve_task` itself, which has to be the one the TypeScript gave.
            let answer = resolve_task(request, &ValidationContext { known_places: places.to_vec(), has_room: true, ..ValidationContext::new(vocab::game_data::fixture(), &BLANK_WORLD, Some("louis")) });
            let said = match &answer {
                Ok(task) => json!(task),
                Err(refusal) => json!(refusal),
            };
            assert_eq!(said, recorded["answer"], "{name}: the answer to question {nth}");
            answer
        };
        let library = library();
        let context = ExpandContext {
            data: vocab::game_data::fixture(),
            library: &library,
            at: case["at"].as_str().map(str::to_string),
            direction: case["direction"].as_str().and_then(Facing::parse),
            exact: case["exact"] == true,
            terrain: case["terrain"].as_str().and_then(Terrain::parse),
            resolve: &resolve,
            places: serde_json::from_value(case["places"].clone()).unwrap(),
            clock: None,
        };
        let expansion = expand(&pattern, &args, &context, 0);
        assert_eq!(*asked.borrow(), calls.len(), "{name}: questions left unasked");
        expansion
    }

    fn expanded(name: &str) -> Expanded {
        replay(case(name)).unwrap_or_else(|errors| panic!("{name}: {errors:?}"))
    }

    fn refused(name: &str) -> Vec<String> {
        replay(case(name)).expect_err("refused").into_iter().map(|error| error.message).collect()
    }

    fn build_of(task: &Task) -> &vocab::BuildTask {
        match &task.work {
            Work::Build(build) => build,
            other => panic!("a {} where a build was expected", other.kind()),
        }
    }

    #[test]
    fn every_call_turns_into_what_the_typescript_turns_it_into() {
        let cases = RECORDED["cases"].as_array().unwrap();
        assert_eq!(cases.len(), 68);
        for case in cases {
            assert_eq!(renamed(written(&replay(case))), renamed(case["expansion"].clone()), "{}", case["name"]);
        }
    }

    #[test]
    fn the_parameters_of_a_call_are_bound_as_the_typescript_binds_them() {
        assert_eq!(json!(*STEP_TYPES), RECORDED["stepTypes"]);
        for recorded in RECORDED["binds"].as_array().unwrap() {
            let pattern: Pattern = serde_json::from_value(recorded["pattern"].clone()).unwrap();
            let args: IndexMap<String, Arg> = serde_json::from_value(recorded["args"].clone()).unwrap();
            let Bound { env, errors } = bind(&pattern, &args);
            let env: Map<String, Value> = env
                .into_iter()
                .map(|(name, value)| {
                    let value = match value {
                        EnvValue::Number(number) => json!(number),
                        EnvValue::Name(name) => json!(name),
                        EnvValue::Flag(flag) => json!(flag),
                    };
                    (name, value)
                })
                .collect();
            assert_eq!(json!({ "env": env, "errors": errors }), recorded["bound"], "{}", recorded["args"]);
            assert_eq!(json!(missing_params(&pattern, &args)), recorded["missing"]);
        }
    }

    // ---- patterns.test.ts: what its tests ask of `expand` ----

    #[test]
    fn a_choice_parameter_a_name_from_a_list_written_param_where_a_block_goes() {
        let crops = |name: &str| match replay(case(name)) {
            Ok(expanded) => vec![format!("{} {}", build_of(&expanded.tasks[0]).block.clone().unwrap(), json!(build_of(&expanded.tasks[0]).shape))],
            Err(errors) => errors.into_iter().map(|error| error.message).collect(),
        };
        assert_eq!(crops("field"), [r#"wheat {"kind":"floor","width":5,"length":5}"#]);
        // Said the way a player says it.
        assert_eq!(crops("field of carrots"), [r#"carrots {"kind":"floor","width":3,"length":5}"#]);
        assert_eq!(
            crops("field of kelp"),
            [r#""crop" of "field" is one of wheat, carrots, potatoes, beetroots, melons, pumpkins, sugar_cane, cocoa, bamboo, cactus, sweet_berries, sapling, brown_mushroom, red_mushroom, glow_berries, nether_wart, not "kelp"."#]
        );
        assert_eq!(crops("field wide"), [r#""width" of "field" is a number from 2 to 15, not "wide"."#]);
        assert!(refused("a choice is no number")[0].contains(r#""crop" is a choice (here "wheat"), not a number"#));
    }

    #[test]
    fn a_flag_parameter_true_or_false_written_param_where_a_task_takes_one() {
        let shape = |name: &str| match replay(case(name)) {
            Ok(expanded) => json!(build_of(&expanded.tasks[0]).shape).to_string(),
            Err(errors) => errors.into_iter().map(|error| error.message).collect::<Vec<_>>().join(" "),
        };
        assert_eq!(shape("field dry"), r#"{"kind":"floor","width":5,"length":5,"dry":true}"#);
        // A small model writes a no in many ways.
        assert_eq!(shape("field dry, said no"), r#"{"kind":"floor","width":5,"length":5,"dry":true}"#);
        assert_eq!(shape("field watered, said 1"), r#"{"kind":"floor","width":5,"length":5}"#);
        assert_eq!(shape("field maybe"), r#""irrigate" of "field" is true or false, not "maybe"."#);
        assert_eq!(shape("field of width true"), r#""width" of "field" is a number from 2 to 15, not true."#);
        // A flag is no number.
        assert!(refused("a flag is no number")[0].contains(r#""irrigate" is a flag (here true), not a number"#));
    }

    #[test]
    fn a_nether_portal_an_obsidian_frame_then_fire() {
        let expansion = expanded("nether portal");
        assert_eq!(expansion.tasks.iter().map(|task| format!("{} {}", build_of(task).block.clone().unwrap(), json!(build_of(task).shape))).collect::<Vec<_>>(), [r#"obsidian {"kind":"frame","width":5,"height":5}"#, r#"fire {"kind":"single"}"#]);
    }

    #[test]
    fn a_pattern_turns_into_tasks_of_the_engine() {
        let expansion = expanded("pen 3 by 3");
        assert_eq!(json!(build_of(&expansion.tasks[0]).marks), json!([{ "place": "pen.gate", "at": [0, 0, 1] }, { "place": "pen.center", "at": [0, 0, 2] }]));

        assert_eq!(refused("pen wrong"), [r#""width" of "pen" goes from 3 to 15, not 20."#, r#""pen" has no parameter "size" (it has: width, length)."#]);

        // Steps are tasks of a turn, formulas filled in; a pattern called from another is its tasks, in place.
        let settle = expanded("settle");
        assert_eq!(settle.tasks.iter().map(Task::kind).collect::<Vec<_>>(), ["obtain", "obtain", "obtain", "obtain", "build", "build"]);
        assert_eq!(build_of(&settle.tasks[4]).shape, Shape::Box { width: 7, length: 7, height: 4, hollow: true });
        assert_eq!(build_of(&settle.tasks[5]).r#where, BuildLocation::Place { place: "inside".to_string() });
        // Each task says which pattern it comes from, and the one called inside it.
        assert_eq!(settle.tasks[0].purpose, Some(Purpose { pattern: Some("settle".to_string()), part: Some("stone_age".to_string()), ..Purpose::default() }));
        assert_eq!(settle.tasks[4].purpose, Some(Purpose { pattern: Some("settle".to_string()), ..Purpose::default() }));
        assert_eq!(settle.places, [INSIDE, OUTSIDE]);
    }

    #[test]
    fn trees_felled_to_be_sown_back_the_pattern_says_so_on_its_obtain_which_the_model_does_not_write() {
        let expansion = expanded("fell and replant");
        let Work::Obtain(fell) = &expansion.tasks[0].work else { panic!("an obtain") };
        assert_eq!((fell.trees, fell.items.contains(&"oak_log".to_string())), (Some(2), true));
    }

    // ---- what the TypeScript has no test for, held here ----------------------------

    #[test]
    fn asked_for_right_there_room_is_made_first_once_for_all_the_pattern_builds() {
        let there = expanded("pen, right there");
        let (room, pen) = (build_of(&there.tasks[0]), build_of(&there.tasks[1]));
        assert_eq!((room.shape.clone(), room.terrain), (Shape::Boxes { boxes: vec![] }, Some(vocab::site::TerrainMode::Clear)));
        assert_eq!(room.marks.as_ref().map(Vec::len), Some(2));
        assert_eq!((pen.terrain, &pen.marks), (None, &None));
        assert_eq!(room.site, pen.site);
        assert!(pen.site.as_ref().is_some_and(|site| site.exact && site.frame.is_none() && site.footprint == Some(Footprint { min: [-2, 0, 1], max: [2, 0, 5] })));
        // The usual way: one task, which carries the marks.
        let beside = expanded("pen, north");
        assert_eq!(beside.tasks.len(), 1);
        assert!(build_of(&beside.tasks[0]).site.as_ref().is_some_and(|site| !site.exact));
    }

    #[test]
    fn the_frame_of_a_call_is_named_after_the_pattern_the_time_and_the_count_of_calls() {
        let library = IndexMap::new();
        let pattern: Pattern = serde_json::from_value(json!({ "format": 1, "name": "wall", "doc": "A wall.", "steps": [{ "type": "build", "shape": "wall", "block": "cobblestone", "width": 3, "height": 2.0 }, { "type": "mark", "place": "wall" }] })).unwrap();
        let requests: RefCell<Vec<Value>> = RefCell::new(Vec::new());
        let resolve = |request: &TaskRequest, places: &[String]| -> Result<Task, String> {
            requests.borrow_mut().push(json!({ "request": request, "places": places }));
            Ok(match request {
                TaskRequest::Build(_) => serde_json::from_value(json!({ "type": "build", "shape": { "kind": "wall", "width": 3, "height": 2 }, "block": "cobblestone", "where": { "kind": "here" }, "direction": null, "cells": null, "purpose": { "asked": "a wall", "nth": 1 } })).unwrap(),
                _ => serde_json::from_value(json!({ "type": "mark", "place": "wall" })).unwrap(),
            })
        };
        let clock = || 1_700_000_000_000_i64;
        let context = ExpandContext { data: vocab::game_data::fixture(), library: &library, at: Some("home".to_string()), direction: Some(Facing::East), exact: false, terrain: None, resolve: &resolve, places: vec!["home".to_string()], clock: Some(&clock) };
        let key = |expansion: Expansion| build_of(&expansion.unwrap().tasks[0]).site.clone().unwrap().key;
        let (first, second) = (key(expand(&pattern, &IndexMap::new(), &context, 0)), key(expand(&pattern, &IndexMap::new(), &context, 0)));
        // `(1700000000000).toString(36)`.
        let (name, count) = first.rsplit_once('.').unwrap();
        assert_eq!(name, "wall#loyw3v28");
        assert_eq!(second, format!("{name}.{}", count.parse::<u64>().unwrap() + 1));
        assert_eq!((base36(0), base36(35), base36(36), base36(-37)), ("0".to_string(), "z".to_string(), "10".to_string(), "-11".to_string()));
        // A whole number written 2.0 is 2; what the step leaves out is null, "at" and "direction" those of the call.
        assert_eq!(
            requests.borrow()[0],
            json!({ "request": { "type": "build", "shape": "wall", "block": "cobblestone", "width": 3, "height": 2, "length": null, "at": "home", "direction": "east", "boxes": [] }, "places": ["home"] })
        );
        assert_eq!(requests.borrow()[1], json!({ "request": { "type": "mark", "place": "wall" }, "places": ["home"] }));
        // What the task was part of is said anew: the pattern it comes from, and nothing else.
        let expansion = expand(&pattern, &IndexMap::new(), &context, 0).unwrap();
        assert_eq!(expansion.tasks[0].purpose, Some(Purpose { pattern: Some("wall".to_string()), ..Purpose::default() }));
        assert_eq!(expansion.places, ["home", "wall"]);
    }

    #[test]
    fn the_arguments_are_gone_through_in_the_order_of_javascript() {
        let pen = &library()["pen"];
        // Written in this order: JavaScript goes through "1", "2" and "10" first.
        let args: IndexMap<String, Arg> = IndexMap::from([("size".to_string(), Arg::Integer(2)), ("10".to_string(), Arg::Integer(1)), ("width".to_string(), Arg::Text("wide".to_string())), ("2".to_string(), Arg::Null), ("1".to_string(), Arg::Flag(true))]);
        assert_eq!(
            bind(pen, &args).errors,
            [
                r#""pen" has no parameter "1" (it has: width, length)."#,
                r#""pen" has no parameter "10" (it has: width, length)."#,
                r#""pen" has no parameter "size" (it has: width, length)."#,
                r#""width" of "pen" is a number from 3 to 15, not "wide"."#,
            ]
        );
    }
}
