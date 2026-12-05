// What the LLM answers on every turn. The schemas here are the JSON schema sent to the inference
// server and the runtime validator; the static types beside them (`Turn`, `TaskRequest`...) are
// what a checked answer is read into. A schema is a plain JSON value (`typebox.rs`), so that a
// narrower or a wider one is built at run time: `report_schema`, `narrow_turn`, `turn_schema_for`.
use std::fmt;

use indexmap::{IndexMap, IndexSet};
use once_cell::sync::Lazy;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::typebox::{self as ty, js_string, optional, required, strict, Field, Schema};

// Every field is required and nullable rather than optional: OpenAI's strict mode refuses optional fields.
fn count() -> Schema {
    ty::union(vec![ty::integer(), ty::null()])
}

fn nullable_string() -> Schema {
    ty::union(vec![ty::string(), ty::null()])
}

fn direction() -> Schema {
    ty::union(vec![ty::literal("north"), ty::literal("south"), ty::literal("east"), ty::literal("west"), ty::null()])
}

/** Where a pattern goes: null or "free" for the nearest clear spot, "exact" for right on the spot named. */
fn site() -> Schema {
    ty::union(vec![ty::literal("free"), ty::literal("exact"), ty::null()])
}

/** What is done to the ground first: nothing, remove what is in the way, or that and fill the holes. */
fn terrain() -> Schema {
    ty::union(vec![ty::literal("none"), ty::literal("clear"), ty::literal("level"), ty::null()])
}

/** An object that takes no other field than these, all of them required unless said `optional`. */
fn task(fields: Vec<(&str, Field)>) -> Schema {
    ty::object(fields, strict())
}

fn field(name: &str, schema: Schema) -> (&str, Field) {
    (name, required(schema))
}

/** One schema per kind of task. A pattern step is checked against the same ones. */
pub static TASK_REQUESTS: Lazy<Vec<Schema>> = Lazy::new(|| {
    let point = || ty::array_with(ty::integer(), json!({ "minItems": 3, "maxItems": 3 }));
    vec![
        task(vec![
            field("type", ty::literal("obtain")),
            field("item", ty::string()),
            field("count", count()),
            // Left out by the model: that many whole trees felled and sown back, asked for through the "fell_and_replant" pattern.
            ("trees", optional(ty::integer_with(json!({ "minimum": 1, "maximum": 64 })))),
        ]),
        task(vec![field("type", ty::literal("give")), field("item", ty::string()), field("count", count())]),
        task(vec![field("type", ty::literal("store")), field("item", ty::string()), field("count", count()), field("into", nullable_string())]),
        task(vec![field("type", ty::literal("come"))]),
        task(vec![field("type", ty::literal("goto")), field("place", ty::string())]),
        task(vec![field("type", ty::literal("mark")), field("place", ty::string())]),
        task(vec![field("type", ty::literal("locate")), field("what", ty::string()), field("go", ty::boolean()), field("y", count())]),
        task(vec![field("type", ty::literal("take")), field("item", nullable_string()), field("count", count()), field("place", nullable_string())]),
        task(vec![field("type", ty::literal("reserve")), field("item", nullable_string()), field("place", nullable_string()), field("allowed", ty::boolean())]),
        task(vec![field("type", ty::literal("explore"))]),
        task(vec![field("type", ty::literal("search")), field("item", ty::string()), field("count", count())]),
        task(vec![field("type", ty::literal("breed")), field("animal", ty::string()), field("count", count())]),
        task(vec![field("type", ty::literal("herd")), field("animal", ty::string()), field("count", count()), field("to", ty::string())]),
        task(vec![
            field("type", ty::literal("build")),
            field(
                "shape",
                ty::union(Shape::ALL.iter().map(|shape| ty::literal(shape.as_str())).collect()),
            ),
            field("block", nullable_string()),
            field("width", count()),
            field("length", count()),
            field("height", count()),
            field("at", nullable_string()),
            field("direction", direction()),
            // Left out by the model: a field without water is asked for through the "field" pattern.
            ("irrigate", optional(ty::boolean())),
            field(
                "boxes",
                ty::array(task(vec![
                    field("block", ty::string()),
                    field("from", point()),
                    field("to", point()),
                    // Left out by the model: which way a gate or stairs face is written in a pattern.
                    ("facing", optional(ty::union(Facing::ALL.iter().map(|facing| ty::literal(facing.as_str())).collect()))),
                ])),
            ),
        ]),
        // A pattern of the library, by name. This loose form is the static type; what is sent to the
        // model is one variant per pattern, with its own parameters and their ranges (turn_schema_for).
        task(vec![
            field("type", ty::literal("do")),
            field("pattern", ty::string()),
            // A number, a name for a parameter that is a choice, true or false for a flag.
            field("args", ty::record(&ty::string(), ty::union(vec![ty::integer(), ty::string(), ty::boolean(), ty::null()]))),
            field("at", nullable_string()),
            field("direction", direction()),
            field("site", site()),
            field("terrain", terrain()),
        ]),
        task(vec![
            field("type", ty::literal("dig")),
            field("width", ty::integer()),
            field("length", ty::integer()),
            field("height", ty::integer()),
            field("depth", count()),
            field("at", nullable_string()),
            field("direction", direction()),
        ]),
    ]
});

// Decisions come before the reply so the model commits to what it does before describing it.
fn turn_of(task: Schema, most: Option<u64>) -> Schema {
    ty::object(
        [
            ("queue", ty::union(Queue::ALL.iter().map(|mode| ty::literal(mode.as_str())).collect())),
            ("tasks", ty::array_with(task, most.map_or_else(ty::plain, |most| json!({ "maxItems": most })))),
            ("stance", ty::union(Stance::ALL.iter().map(|stance| ty::literal(stance.as_str())).collect())),
            ("remember", ty::array(ty::string())),
            ("reply", ty::string()),
        ],
        strict(),
    )
}

/** The turn the model writes when nothing narrows it, the call of a pattern in its loose form. */
pub static TURN_SCHEMA: Lazy<Schema> = Lazy::new(|| turn_of(ty::union(TASK_REQUESTS.clone()), None));

/** The `const` a variant holds its field `key` to: "give" for the `type` of the giving task. */
fn literal<'a>(variant: &'a Schema, key: &str) -> Option<&'a Value> {
    variant.get("properties")?.get(key)?.get("const")
}

/** The `type` a variant of `TASK_REQUESTS` is for (`variant.properties.type.const` in the TypeScript). */
pub fn kind_of(variant: &Schema) -> Option<&str> {
    literal(variant, "type").and_then(Value::as_str)
}

/** The schema of the tasks of one `type`, among `TASK_REQUESTS`. */
pub fn task_request(kind: &str) -> Option<&'static Schema> {
    TASK_REQUESTS.iter().find(|variant| kind_of(variant) == Some(kind))
}

/**
 * The turn that tells the player what became of their tasks, when none of them was blocked:
 * nobody asked for anything new, so there is nothing to start. The one task it may hold is the
 * handing over of what was just obtained, when something was. Written into the schema, a small
 * model cannot send again the task it has just seen done; told in the prompt only, it did.
 */
pub fn report_schema(obtained: bool) -> Schema {
    let give = task_request("give").cloned().unwrap_or_else(ty::never);
    turn_of(give, Some(if obtained { 2 } else { 0 }))
}

/** What a turn may not do, whatever the model would write: see `narrow_turn`. */
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct TurnLimits {
    /** What may be done with the queue; `None`, anything. */
    pub queue: Option<Vec<Queue>>,
    /** No task at all. */
    pub no_tasks: bool,
    /** The stance stays as it is. */
    pub keep_stance: bool,
}

/**
 * A turn schema held to limits, its tasks and its other fields as they were. As for the report
 * of tasks done: what a turn may not do is taken out of what the model can write, not asked of it.
 */
pub fn narrow_turn(base: &Schema, limits: &TurnLimits) -> Schema {
    let part = |name: &str| base.get("properties").and_then(|properties| properties.get(name)).cloned().unwrap_or(Value::Null);
    let tasks = part("tasks");
    ty::object(
        [
            ("queue", limits.queue.as_ref().map_or_else(|| part("queue"), |modes| ty::union(modes.iter().map(|mode| ty::literal(mode.as_str())).collect()))),
            ("tasks", if limits.no_tasks { ty::array_with(tasks.get("items").cloned().unwrap_or(Value::Null), json!({ "maxItems": 0 })) } else { tasks }),
            ("stance", if limits.keep_stance { ty::literal("keep") } else { part("stance") }),
            ("remember", part("remember")),
            ("reply", part("reply")),
        ],
        strict(),
    )
}

/** What a call may give a parameter of a pattern. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParamRange {
    /** A whole number, both ends included. */
    Range { min: i64, max: i64 },
    /** A name from a list. */
    Choices(Vec<String>),
    /** True or false. */
    Flag,
}

/** What a turn needs to know of a pattern: its name, and the range of each parameter. */
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct PatternSignature {
    pub name: String,
    /** In the order the pattern lists them; empty for a pattern without parameters. */
    pub params: IndexMap<String, ParamRange>,
}

/**
 * The turn schema for a given set of patterns: "do" becomes one variant per pattern, so the
 * name is one of those that exist and each argument is a parameter of that pattern, within
 * its range. A wrong call is then refused while the model writes it, or by the parser right after.
 */
pub fn turn_schema_for(patterns: impl IntoIterator<Item = PatternSignature>) -> Schema {
    let calls = patterns.into_iter().map(|pattern| {
        let args = pattern.params.iter().map(|(name, param)| {
            let takes = match param {
                ParamRange::Choices(choices) => ty::union(choices.iter().map(|choice| ty::literal(choice.as_str())).chain([ty::null()]).collect()),
                ParamRange::Range { min, max } => ty::union(vec![ty::integer_with(json!({ "minimum": min, "maximum": max })), ty::null()]),
                ParamRange::Flag => ty::union(vec![ty::boolean(), ty::null()]),
            };
            (name.clone(), takes)
        });
        ty::object(
            [
                ("type", ty::literal("do")),
                ("pattern", ty::literal(pattern.name.as_str())),
                ("args", ty::object(args, strict())),
                ("at", nullable_string()),
                ("direction", direction()),
                ("site", site()),
                ("terrain", terrain()),
            ],
            strict(),
        )
    });
    let others = TASK_REQUESTS.iter().filter(|variant| kind_of(variant) != Some("do")).cloned();
    turn_of(ty::union(others.chain(calls).collect()), None)
}

pub static FACTS_SCHEMA: Lazy<Schema> = Lazy::new(|| ty::object([("facts", ty::array(ty::string()))], strict()));

/** The names of an enum the model writes as a word. */
macro_rules! words {
    ($(#[$meta:meta])* $name:ident { $($variant:ident => $word:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
        pub enum $name {
            $(#[serde(rename = $word)] $variant),+
        }

        impl $name {
            /** Every value, in the order the schema lists them. */
            pub const ALL: &'static [$name] = &[$($name::$variant),+];

            /** The word the model writes. */
            pub const fn as_str(self) -> &'static str {
                match self {
                    $($name::$variant => $word),+
                }
            }
        }

        impl fmt::Display for $name {
            fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

words!(
    /** What a turn does with the tasks in progress. */
    Queue { Keep => "keep", Replace => "replace", Append => "append" }
);
words!(
    /** How the bot behaves between tasks; "keep" leaves it as it is. */
    Stance { Keep => "keep", Free => "free", Follow => "follow", Guard => "guard", Stay => "stay" }
);
words!(Direction { North => "north", South => "south", East => "east", West => "west" });
words!(
    /** Where a pattern goes: "free" for the nearest clear spot, "exact" for right on the spot named. */
    Site { Free => "free", Exact => "exact" }
);
words!(
    /** What is done to the ground first: nothing, remove what is in the way, or that and fill the holes. */
    Terrain { None => "none", Clear => "clear", Level => "level" }
);
words!(Shape {
    Single => "single",
    Wall => "wall",
    Floor => "floor",
    Pillar => "pillar",
    Hole => "hole",
    Box => "box",
    HollowBox => "hollow_box",
    Frame => "frame",
    FillSpace => "fill_space",
    LightSpace => "light_space",
    Boxes => "boxes",
});
words!(
    /** Which way a block put down faces, in the frame of the build. */
    Facing { Forward => "forward", Back => "back", Left => "left", Right => "right" }
);

/** What a call gives a parameter: a number, a name for a choice, true or false for a flag, or null for the default. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Arg {
    Integer(i64),
    Text(String),
    Flag(bool),
    Null,
}

fn absent<T>(value: &Option<T>) -> bool {
    value.is_none()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObtainRequest {
    pub item: String,
    pub count: Option<i64>,
    /** Left out by the model: that many whole trees felled and sown back. */
    #[serde(default, skip_serializing_if = "absent")]
    pub trees: Option<i64>,
}

/** The fields of `give`, `search`: an item and how many. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ItemRequest {
    pub item: String,
    pub count: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StoreRequest {
    pub item: String,
    pub count: Option<i64>,
    pub into: Option<String>,
}

/** The field of `goto` and `mark`: a place. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlaceRequest {
    pub place: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LocateRequest {
    pub what: String,
    pub go: bool,
    pub y: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TakeRequest {
    pub item: Option<String>,
    pub count: Option<i64>,
    pub place: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ReserveRequest {
    pub item: Option<String>,
    pub place: Option<String>,
    pub allowed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BreedRequest {
    pub animal: String,
    pub count: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct HerdRequest {
    pub animal: String,
    pub count: Option<i64>,
    pub to: String,
}

/** One filled box of a `build` of shape "boxes", both corners included. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BoxRequest {
    pub block: String,
    pub from: [i64; 3],
    pub to: [i64; 3],
    /** Left out by the model: which way a gate or stairs face is written in a pattern. */
    #[serde(default, skip_serializing_if = "absent")]
    pub facing: Option<Facing>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct BuildRequest {
    pub shape: Shape,
    pub block: Option<String>,
    pub width: Option<i64>,
    pub length: Option<i64>,
    pub height: Option<i64>,
    pub at: Option<String>,
    pub direction: Option<Direction>,
    /** Left out by the model: a field without water is asked for through the "field" pattern. */
    #[serde(default, skip_serializing_if = "absent")]
    pub irrigate: Option<bool>,
    pub boxes: Vec<BoxRequest>,
}

/** A pattern, by name. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DoRequest {
    pub pattern: String,
    /** A number, a name for a parameter that is a choice, true or false for a flag. */
    pub args: IndexMap<String, Arg>,
    pub at: Option<String>,
    pub direction: Option<Direction>,
    pub site: Option<Site>,
    pub terrain: Option<Terrain>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DigRequest {
    pub width: i64,
    pub length: i64,
    pub height: i64,
    pub depth: Option<i64>,
    pub at: Option<String>,
    pub direction: Option<Direction>,
}

/** A task as the LLM writes it, told apart by its "type". */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TaskRequest {
    Obtain(ObtainRequest),
    Give(ItemRequest),
    Store(StoreRequest),
    Come {},
    Goto(PlaceRequest),
    Mark(PlaceRequest),
    Locate(LocateRequest),
    Take(TakeRequest),
    Reserve(ReserveRequest),
    Explore {},
    Search(ItemRequest),
    Breed(BreedRequest),
    Herd(HerdRequest),
    Build(BuildRequest),
    Do(DoRequest),
    Dig(DigRequest),
}

impl TaskRequest {
    /** Its "type", as the model writes it. */
    pub fn kind(&self) -> &'static str {
        match self {
            TaskRequest::Obtain(_) => "obtain",
            TaskRequest::Give(_) => "give",
            TaskRequest::Store(_) => "store",
            TaskRequest::Come {} => "come",
            TaskRequest::Goto(_) => "goto",
            TaskRequest::Mark(_) => "mark",
            TaskRequest::Locate(_) => "locate",
            TaskRequest::Take(_) => "take",
            TaskRequest::Reserve(_) => "reserve",
            TaskRequest::Explore {} => "explore",
            TaskRequest::Search(_) => "search",
            TaskRequest::Breed(_) => "breed",
            TaskRequest::Herd(_) => "herd",
            TaskRequest::Build(_) => "build",
            TaskRequest::Do(_) => "do",
            TaskRequest::Dig(_) => "dig",
        }
    }
}

/** What the LLM answers on a turn. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Turn {
    pub queue: Queue,
    pub tasks: Vec<TaskRequest>,
    pub stance: Stance,
    pub remember: Vec<String>,
    pub reply: String,
}

/** What `FACTS_SCHEMA` is read into. */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Facts {
    pub facts: Vec<String>,
}

/** The answer read, or what is wrong with it. */
pub type Parsed<T> = Result<T, String>;

/** Where and what: a problem found by `explain_variant`. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Problem {
    pub path: String,
    pub message: String,
}

/**
 * What is wrong with a value that must fit one of several object schemas told apart by "type"
 * (and by "pattern" for the calls of a pattern). A union only says "no variant fits"; this
 * finds the variant that was meant and says what is wrong with it. `None` when nothing is.
 */
pub fn explain_variant(variants: &[Schema], value: &Value, path: &str) -> Option<Problem> {
    let fields = value.as_object();
    let given = |key: &str| fields.and_then(|fields| fields.get(key));
    let mut candidates: Vec<&Schema> = variants.iter().collect();
    for key in ["type", "pattern"] {
        if candidates.iter().all(|variant| literal(variant, key).is_none()) {
            continue;
        }
        let matching: Vec<&Schema> = candidates.iter().copied().filter(|variant| literal(variant, key).is_none_or(|expected| given(key).is_some_and(|written| same(expected, written)))).collect();
        if matching.is_empty() {
            // A variant that does not hold the field to a word counts once, as nothing.
            let allowed: IndexSet<String> = candidates.iter().map(|variant| literal(variant, key).map_or_else(String::new, |word| js_string(Some(word)))).collect();
            let written = given(key).map_or_else(|| "undefined".to_string(), |written| written.to_string());
            return Some(Problem { path: format!("{path}/{key}"), message: format!("{written} is not allowed here; it is one of: {}", allowed.into_iter().collect::<Vec<_>>().join(", ")) });
        }
        candidates = matching;
    }
    let meant = *candidates.first()?;
    let first = ty::first_error(meant, value)?;
    // The fields the model writes: an optional one (water in a field, trees sown back) is for patterns, and naming it here would teach it to the model.
    let needed: Vec<&str> = meant.get("required").and_then(Value::as_array).map(|names| names.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let expected: Vec<&str> = meant.get("properties").and_then(Value::as_object).map(|properties| properties.keys().map(String::as_str).filter(|key| needed.contains(key)).collect()).unwrap_or_default();
    Some(Problem { path: format!("{path}{}", first.path), message: format!("{} (a \"{}\" has exactly these fields: {})", first.message, js_string(given("type")), expected.join(", ")) })
}

/** `===` between the word of a schema and what was written. */
fn same(expected: &Value, written: &Value) -> bool {
    match (expected, written) {
        (Value::Number(a), Value::Number(b)) => a.as_f64() == b.as_f64(),
        (Value::String(_), Value::String(_)) | (Value::Bool(_), Value::Bool(_)) => expected == written,
        _ => false,
    }
}

/** The first thing wrong with a parsed answer, as precisely as it can be said. */
fn first_problem(schema: &Schema, value: &Value) -> String {
    let items = schema.get("properties").and_then(|properties| properties.get("tasks")).and_then(|tasks| tasks.get("items"));
    let variants = items.and_then(|items| items.get("anyOf")).and_then(Value::as_array);
    let tasks = value.get("tasks").and_then(Value::as_array);
    if let (Some(items), Some(variants), Some(tasks)) = (items, variants, tasks) {
        for (index, task) in tasks.iter().enumerate() {
            if ty::check(items, task) {
                continue;
            }
            if let Some(problem) = explain_variant(variants, task, &format!("/tasks/{index}")) {
                return format!("{}: {}", problem.path, problem.message);
            }
        }
    }
    match ty::first_error(schema, value) {
        Some(first) => format!("{}: {}", if first.path.is_empty() { "/" } else { &first.path }, first.message),
        None => "does not match the schema".to_string(),
    }
}

/**
 * Whether a value fits a schema, by the `jsonschema` crate (the schemas are plain JSON Schema,
 * read as draft 7: a tuple is a list under `items`). A schema that crate cannot read is checked
 * by the walker that words the problems (`typebox::check`).
 */
pub fn fits(schema: &Schema, value: &Value) -> bool {
    match jsonschema::options().with_draft(jsonschema::Draft::Draft7).build(schema) {
        Ok(validator) => validator.is_valid(value),
        Err(_) => ty::check(schema, value),
    }
}

/** JavaScript has one kind of number: `1.0` is the integer 1, and is read as one. */
pub(crate) fn whole_numbers(value: &mut Value) {
    match value {
        Value::Number(number) if number.is_f64() => {
            if let Some(float) = number.as_f64().filter(|float| float.fract() == 0.0 && float.abs() < 9.007_199_254_740_992e15) {
                *value = json!(float as i64);
            }
        }
        Value::Array(items) => items.iter_mut().for_each(whole_numbers),
        Value::Object(fields) => fields.values_mut().for_each(whole_numbers),
        _ => {}
    }
}

/** The JSON object of a model answer, checked against a schema. Tolerates text around it, for unconstrained models. */
pub fn parse_value(schema: &Schema, raw: &str) -> Parsed<Value> {
    let (Some(start), Some(end)) = (raw.find('{'), raw.rfind('}')) else { return Err("the answer is not a JSON object".to_string()) };
    if end <= start {
        return Err("the answer is not a JSON object".to_string());
    }
    let mut value: Value = serde_json::from_str(&raw[start..=end]).map_err(|err| format!("invalid JSON: {err}"))?;
    if !fits(schema, &value) {
        return Err(first_problem(schema, &value));
    }
    whole_numbers(&mut value);
    Ok(value)
}

/**
 * Parse a model answer against a schema, into the type that schema stands for (`Turn` for a turn
 * schema, `Facts` for `FACTS_SCHEMA`). Tolerates text around the JSON object, for unconstrained models.
 */
pub fn parse_as<T: DeserializeOwned>(schema: &Schema, raw: &str) -> Parsed<T> {
    let value = parse_value(schema, raw)?;
    // Only when `T` is not the type of the schema: a value that fits the schema reads into its type.
    serde_json::from_value(value).map_err(|err| format!("does not match the schema: {err}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(schema: &Schema) -> String {
        serde_json::to_string(schema).unwrap()
    }

    fn signatures() -> Vec<PatternSignature> {
        let pen = PatternSignature {
            name: "pen".to_string(),
            params: IndexMap::from([
                ("width".to_string(), ParamRange::Range { min: 3, max: 12 }),
                ("material".to_string(), ParamRange::Choices(vec!["oak".to_string(), "spruce".to_string()])),
                ("gate".to_string(), ParamRange::Flag),
                ("odd".to_string(), ParamRange::Choices(vec![])),
            ]),
        };
        vec![pen, PatternSignature { name: "bare".to_string(), params: IndexMap::new() }, PatternSignature { name: "empty".to_string(), params: IndexMap::new() }]
    }

    // The fixtures are `JSON.stringify` of the schemas of src/companion/schema.ts: what the model
    // server is sent has to be the same text, key for key.
    #[test]
    fn the_schemas_are_those_of_the_typescript_byte_for_byte() {
        assert_eq!(written(&TURN_SCHEMA), crate::typebox::compact(include_str!("../fixtures/turn.json")));
        assert_eq!(written(&FACTS_SCHEMA), crate::typebox::compact(include_str!("../fixtures/facts.json")));
        assert_eq!(written(&Value::Array(TASK_REQUESTS.clone())), crate::typebox::compact(include_str!("../fixtures/task_requests.json")));
        assert_eq!(written(&report_schema(true)), crate::typebox::compact(include_str!("../fixtures/report_obtained.json")));
        assert_eq!(written(&report_schema(false)), crate::typebox::compact(include_str!("../fixtures/report_nothing.json")));
        let known = turn_schema_for(signatures());
        assert_eq!(written(&known), crate::typebox::compact(include_str!("../fixtures/turn_for.json")));
        assert_eq!(written(&narrow_turn(&known, &TurnLimits { queue: Some(vec![Queue::Keep]), no_tasks: true, keep_stance: true })), crate::typebox::compact(include_str!("../fixtures/narrow_talk.json")));
        assert_eq!(written(&narrow_turn(&TURN_SCHEMA, &TurnLimits { queue: Some(vec![Queue::Replace, Queue::Append]), ..TurnLimits::default() })), crate::typebox::compact(include_str!("../fixtures/narrow_order.json")));
        assert_eq!(written(&narrow_turn(&TURN_SCHEMA, &TurnLimits::default())), crate::typebox::compact(include_str!("../fixtures/narrow_none.json")));
        assert_eq!(written(&narrow_turn(&TURN_SCHEMA, &TurnLimits { queue: Some(vec![]), ..TurnLimits::default() })), crate::typebox::compact(include_str!("../fixtures/narrow_empty_queue.json")));
    }

    fn turn_with(task: Value) -> String {
        json!({ "queue": "replace", "tasks": [task], "stance": "keep", "remember": [], "reply": "" }).to_string()
    }

    fn error_of(schema: &Schema, raw: &str) -> String {
        parse_as::<Turn>(schema, raw).expect_err("refused")
    }

    // The same answers given to `parseAs` of the TypeScript: these are its words.
    #[test]
    fn what_is_wrong_with_an_answer_is_said_as_the_typescript_says_it() {
        assert_eq!(error_of(&TURN_SCHEMA, r#"{"queue":1}"#), "/tasks: Expected required property");
        assert_eq!(error_of(&TURN_SCHEMA, "nope"), "the answer is not a JSON object");
        assert_eq!(error_of(&TURN_SCHEMA, "} {"), "the answer is not a JSON object");
        assert!(error_of(&TURN_SCHEMA, "{a}").starts_with("invalid JSON: "));
        assert_eq!(
            error_of(&TURN_SCHEMA, &turn_with(json!({ "type": "fly" }))),
            "/tasks/0/type: \"fly\" is not allowed here; it is one of: obtain, give, store, come, goto, mark, locate, take, reserve, explore, search, breed, herd, build, do, dig"
        );
        assert_eq!(error_of(&TURN_SCHEMA, &turn_with(json!({ "type": "give", "item": "a" }))), "/tasks/0/count: Expected required property (a \"give\" has exactly these fields: type, item, count)");
        assert_eq!(error_of(&TURN_SCHEMA, &turn_with(json!({ "type": "give", "item": "a", "count": 1.0, "x": 2 }))), "/tasks/0/x: Unexpected property (a \"give\" has exactly these fields: type, item, count)");
        assert_eq!(
            error_of(&TURN_SCHEMA, &turn_with(json!(3))),
            "/tasks/0/type: undefined is not allowed here; it is one of: obtain, give, store, come, goto, mark, locate, take, reserve, explore, search, breed, herd, build, do, dig"
        );
        assert_eq!(
            error_of(&TURN_SCHEMA, &turn_with(json!({ "type": "obtain", "item": "a", "count": null, "trees": 99 }))),
            "/tasks/0/trees: Expected integer to be less or equal to 64 (a \"obtain\" has exactly these fields: type, item, count)"
        );
        assert_eq!(error_of(&report_schema(false), &turn_with(json!({ "type": "give", "item": "a", "count": 1 }))), "/tasks: Expected array length to be less or equal to 0");
    }

    #[test]
    fn a_call_of_a_pattern_is_held_to_its_name_and_its_parameters() {
        let pen = PatternSignature {
            name: "pen".to_string(),
            params: IndexMap::from([("w".to_string(), ParamRange::Range { min: 1, max: 5 }), ("m".to_string(), ParamRange::Choices(vec!["a".to_string(), "b".to_string()])), ("f".to_string(), ParamRange::Flag)]),
        };
        let schema = turn_schema_for([pen]);
        let call = |pattern: &str, args: Value| turn_with(json!({ "type": "do", "pattern": pattern, "args": args, "at": null, "direction": null, "site": null, "terrain": null }));
        assert_eq!(error_of(&schema, &call("nope", json!({}))), "/tasks/0/pattern: \"nope\" is not allowed here; it is one of: pen");
        assert_eq!(
            error_of(&schema, &call("pen", json!({ "w": 9, "m": null, "f": null }))),
            "/tasks/0/args/w: Expected union value (a \"do\" has exactly these fields: type, pattern, args, at, direction, site, terrain)"
        );
        assert_eq!(
            error_of(&schema, &call("pen", json!({ "w": 1, "m": null }))),
            "/tasks/0/args/f: Expected required property (a \"do\" has exactly these fields: type, pattern, args, at, direction, site, terrain)"
        );
        let turn: Turn = parse_as(&schema, &call("pen", json!({ "w": 2, "m": "b", "f": true }))).expect("fits");
        let TaskRequest::Do(done) = &turn.tasks[0] else { panic!("a call of a pattern") };
        assert_eq!(done.args, IndexMap::from([("w".to_string(), Arg::Integer(2)), ("m".to_string(), Arg::Text("b".to_string())), ("f".to_string(), Arg::Flag(true))]));
    }

    #[test]
    fn an_answer_is_read_into_its_type_and_written_back_as_it_was() {
        let facts: Facts = parse_as(&FACTS_SCHEMA, "Here: {\"facts\":[\"a\"]} there").expect("fits");
        assert_eq!(facts.facts, ["a"]);
        let tasks = json!([
            { "type": "obtain", "item": "oak_log", "count": 3.0 },
            { "type": "give", "item": "torch", "count": null },
            { "type": "store", "item": "dirt", "count": null, "into": "the chest" },
            { "type": "come" },
            { "type": "goto", "place": "home" },
            { "type": "mark", "place": "home" },
            { "type": "locate", "what": "village", "go": true, "y": null },
            { "type": "take", "item": null, "count": null, "place": null },
            { "type": "reserve", "item": null, "place": "the chest", "allowed": false },
            { "type": "explore" },
            { "type": "search", "item": "diamond", "count": 2 },
            { "type": "breed", "animal": "cow", "count": null },
            { "type": "herd", "animal": "cow", "count": 2, "to": "the pen" },
            { "type": "build", "shape": "boxes", "block": null, "width": null, "length": null, "height": null, "at": null, "direction": "north", "boxes": [{ "block": "oak_fence_gate", "from": [0, 0, 0], "to": [1, 2, 3], "facing": "back" }] },
            { "type": "do", "pattern": "field", "args": { "crop": "wheat", "width": 5, "irrigate": false, "length": null }, "at": "home", "direction": null, "site": "exact", "terrain": "level" },
            { "type": "dig", "width": 3, "length": 3, "height": 2, "depth": null, "at": null, "direction": "west" },
        ]);
        let raw = json!({ "queue": "append", "tasks": tasks, "stance": "follow", "remember": ["likes cows"], "reply": "On it." });
        let turn: Turn = parse_as(&TURN_SCHEMA, &raw.to_string()).expect("fits");
        assert_eq!(turn.queue, Queue::Append);
        assert_eq!(turn.tasks.iter().map(TaskRequest::kind).collect::<Vec<_>>(), raw["tasks"].as_array().unwrap().iter().map(|task| task["type"].as_str().unwrap()).collect::<Vec<_>>());
        assert_eq!(turn.tasks[0], TaskRequest::Obtain(ObtainRequest { item: "oak_log".to_string(), count: Some(3), trees: None }));
        // Written back, a number is a number and a field left out stays out.
        let mut expected = raw.clone();
        expected["tasks"][0]["count"] = json!(3);
        assert_eq!(serde_json::to_value(&turn).unwrap().to_string(), expected.to_string());
    }

    #[test]
    fn a_step_of_a_pattern_is_explained_against_its_one_variant() {
        let give = task_request("give").expect("known");
        assert_eq!(explain_variant(std::slice::from_ref(give), &json!({ "type": "give", "item": "a", "count": 1 }), "/steps/0"), None);
        assert_eq!(
            explain_variant(std::slice::from_ref(give), &json!({ "type": "give", "item": 1, "count": 1 }), "/steps/0"),
            Some(Problem { path: "/steps/0/item".to_string(), message: "Expected string (a \"give\" has exactly these fields: type, item, count)".to_string() })
        );
        assert_eq!(
            explain_variant(std::slice::from_ref(give), &json!({ "type": 1 }), "/steps/0"),
            Some(Problem { path: "/steps/0/type".to_string(), message: "1 is not allowed here; it is one of: give".to_string() })
        );
    }
}
