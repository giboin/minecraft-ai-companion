// Is a pattern coherent? The schema says it has the right shape; this says it makes sense:
// names exist, formulas compute, the structures fit, and every step passes the very check a
// task of the model goes through. Pure: nothing here touches the game.
use indexmap::{IndexMap, IndexSet};
use serde_json::{json, Map, Value};
use vocab::crops::crop_named;
use vocab::items::{family_named, suggest_items};
use vocab::livestock::livestock_named;
use vocab::shapes::BUILD_LIMITS;
use vocab::GameData;

use super::blank_world::BLANK_WORLD;
use super::expand::{bind_example, expand, ExpandContext, PlainRequest};
use super::expr::{Env, EnvValue};
use super::schema::{as_script, Arg, Diagnostic, Ensures, Param, Pattern, AIR, KEEP, PATTERN_SCHEMA};
use super::structure::{entries, lay_out};
use crate::typebox::{self as ty, js_string};
use crate::validate::{resolve_task, ValidationContext};

/** First word of a script line: the elementary bricks, as the brick console names them. */
pub const BRICKS: [&str; 19] = ["goto", "away", "break", "place", "use", "activate", "attack", "useon", "hold", "eat", "press", "craft", "put", "take", "toss", "pickup", "wait", "say", "write"];

const MAX_COORDINATE: i64 = 32;
const MAX_PARAM: i64 = 64;

pub struct CheckContext<'a> {
    pub data: &'a dyn GameData,
    /** The other patterns this one may call, by name. */
    pub library: Option<&'a IndexMap<String, Pattern>>,
}

/** A parameter with no default is checked from the first value it can take. */
fn usual(param: &Param) -> EnvValue {
    match param {
        Param::Choice(param) => EnvValue::Name(param.default.clone().or_else(|| param.choices.first().cloned()).unwrap_or_default()),
        Param::Flag(param) => EnvValue::Flag(param.default.unwrap_or(false)),
        Param::Number(param) => EnvValue::Number(param.default.unwrap_or(param.min)),
    }
}

/**
 * The parameter values a pattern is checked with: all defaults, all smallest, all largest,
 * then each other choice of each choice parameter, the rest at their default.
 */
pub fn sample_envs(pattern: &Pattern) -> Vec<Env> {
    let Some(params) = pattern.params.as_ref().filter(|params| !params.is_empty()) else { return vec![Env::new()] };
    let params = entries(params);
    let defaults: Env = params.iter().map(|(name, param)| ((*name).clone(), usual(param))).collect();
    let pick = |largest: bool| -> Env {
        params
            .iter()
            .map(|(name, param)| {
                let value = match param {
                    Param::Number(param) => EnvValue::Number(if largest { param.max } else { param.min }),
                    other => usual(other),
                };
                ((*name).clone(), value)
            })
            .collect()
    };
    let with = |name: &String, value: EnvValue| -> Env {
        let mut env = defaults.clone();
        env.insert(name.clone(), value);
        env
    };
    let choices: Vec<Env> = params
        .iter()
        .flat_map(|(name, param)| match param {
            Param::Choice(choice) => choice.choices.iter().filter(|name| EnvValue::Name((*name).clone()) != usual(param)).map(|choice| with(name, EnvValue::Name(choice.clone()))).collect(),
            Param::Flag(_) => match usual(param) {
                EnvValue::Flag(flag) => vec![with(name, EnvValue::Flag(!flag))],
                _ => Vec::new(),
            },
            Param::Number(_) => Vec::new(),
        })
        .collect();
    let mut envs = vec![defaults.clone(), pick(false), pick(true)];
    envs.extend(choices);
    envs
}

fn value_of(value: &EnvValue) -> Value {
    match value {
        EnvValue::Number(number) => json!(number),
        EnvValue::Name(name) => json!(name),
        EnvValue::Flag(flag) => json!(flag),
    }
}

/** ` with ${JSON.stringify(env)}`, and nothing for a pattern without parameters. */
fn using(env: &Env) -> String {
    if env.is_empty() {
        return String::new();
    }
    let written: Map<String, Value> = env.iter().map(|(name, value)| (name.clone(), value_of(value))).collect();
    format!(" with {}", Value::Object(written))
}

/** A choice must name something of the game: a block, an item, a family of them, what is grown ("pumpkins"), or an animal that is kept ("cow"). */
fn name_problem(name: &str, data: &dyn GameData) -> Option<String> {
    if data.is_block(name) || data.has_item(name) || family_named(name, data).is_some() || crop_named(name).is_some() || livestock_named(name).is_some() {
        return None;
    }
    let close = suggest_items(name, data, 3);
    Some(format!("\"{name}\" is neither a block, an item nor an animal that is kept.{}", if close.is_empty() { String::new() } else { format!(" Closest names: {}.", close.join(", ")) }))
}

fn block_problem(name: &str, data: &dyn GameData) -> Option<String> {
    // A choice parameter: its choices are checked where they are listed, and each one is laid out.
    if name.starts_with('=') {
        return None;
    }
    if name == AIR || name == KEEP || data.is_block(name) {
        return None;
    }
    // A family ("fence", "bed"): any of its members, as long as they are blocks.
    if family_named(name, data).is_some_and(|family| family.members.values().any(|item| data.is_block(item))) {
        return None;
    }
    let close: Vec<String> = suggest_items(name, data, 6).into_iter().filter(|item| data.is_block(item)).take(3).collect();
    let hint = if close.is_empty() { String::new() } else { format!(" Closest blocks: {}.", close.join(", ")) };
    Some(if data.has_item(name) { format!("\"{name}\" is an item, not a block.{hint}") } else { format!("\"{name}\" is not a block.{hint}") })
}

/** The patterns reached from a step, to refuse one that ends up calling itself. */
fn calls_itself(pattern: &Pattern, library: &IndexMap<String, Pattern>) -> Option<Vec<String>> {
    fn walk(root: &Pattern, current: &Pattern, trail: &[String], library: &IndexMap<String, Pattern>) -> Option<Vec<String>> {
        for step in &current.steps {
            let Some(called) = step.get("pattern").and_then(Value::as_str).filter(|_| step.kind() == "do") else { continue };
            let longer = || trail.iter().cloned().chain([called.to_string()]).collect::<Vec<_>>();
            if called == root.name {
                return Some(longer());
            }
            let Some(callee) = library.get(called).filter(|_| !trail.iter().any(|seen| seen == called)) else { continue };
            if let Some(found) = walk(root, callee, &longer(), library) {
                return Some(found);
            }
        }
        None
    }
    walk(pattern, pattern, std::slice::from_ref(&pattern.name), library)
}

/** What is found wrong, each thing said once. */
struct Found(Vec<Diagnostic>);

impl Found {
    fn report(&mut self, path: impl Into<String>, message: impl Into<String>) {
        let (path, message) = (path.into(), message.into());
        if !self.0.iter().any(|known| known.path == path && known.message == message) {
            self.0.push(Diagnostic { path, message });
        }
    }
}

/** Everything wrong with a pattern; empty when it can be used. `raw` is the parsed JSON. */
pub fn check_pattern(raw: &Value, context: &CheckContext) -> Vec<Diagnostic> {
    let wrong = ty::errors(&PATTERN_SCHEMA, raw);
    if !wrong.is_empty() {
        let mut found: Vec<Diagnostic> = Vec::new();
        for error in wrong {
            if !found.iter().any(|known| known.path == error.path) {
                found.push(Diagnostic { path: if error.path.is_empty() { "/".to_string() } else { error.path }, message: error.message });
            }
            if found.len() >= 8 {
                break;
            }
        }
        return found;
    }
    let pattern: Pattern = match serde_json::from_value(raw.clone()) {
        Ok(pattern) => pattern,
        // Only a number too large to be one: the schema has let the pattern through.
        Err(error) => return vec![Diagnostic { path: "/".to_string(), message: error.to_string() }],
    };
    let data = context.data;
    let mut library: IndexMap<String, Pattern> = context.library.cloned().unwrap_or_default();
    library.insert(pattern.name.clone(), pattern.clone());
    let mut found = Found(Vec::new());

    let no_params = IndexMap::new();
    for (name, param) in entries(pattern.params.as_ref().unwrap_or(&no_params)) {
        let path = format!("/params/{name}");
        match param {
            Param::Choice(param) => {
                if let Some(default) = param.default.as_ref().filter(|default| !param.choices.contains(default)) {
                    found.report(format!("{path}/default"), format!("\"{default}\" is not one of the choices ({})", param.choices.join(", ")));
                }
                for (index, choice) in param.choices.iter().enumerate() {
                    if let Some(problem) = name_problem(choice, data) {
                        found.report(format!("{path}/choices/{index}"), problem);
                    }
                }
            }
            Param::Flag(_) => {}
            Param::Number(param) => {
                if param.min > param.max {
                    found.report(path.clone(), format!("min ({}) is above max ({})", param.min, param.max));
                } else if let Some(default) = param.default.filter(|default| *default < param.min || *default > param.max) {
                    found.report(path.clone(), format!("default ({default}) is outside {}..{}", param.min, param.max));
                }
                if param.min < 0 || param.max > MAX_PARAM {
                    found.report(path, format!("a parameter stays between 0 and {MAX_PARAM}"));
                }
            }
        }
    }
    if let Some(example_args) = &pattern.example_args {
        if pattern.example.is_none() {
            found.report("/exampleArgs", "there is no \"example\" for these to be the arguments of");
        }
        for message in bind_example(&pattern, example_args).errors {
            found.report("/exampleArgs", message);
        }
    }
    if let Some(looped) = calls_itself(&pattern, &library) {
        found.report("/steps", format!("the pattern ends up calling itself: {}", looped.join(" > ")));
    }
    if !found.0.is_empty() {
        return found.0;
    }
    let envs = sample_envs(&pattern);

    let no_structures = IndexMap::new();
    let structures = pattern.structures.as_ref().unwrap_or(&no_structures);
    for (name, structure) in entries(structures) {
        for (character, block) in structure.legend.iter().flat_map(entries) {
            if let Some(problem) = block_problem(block, data) {
                found.report(format!("/structures/{name}/legend/{character}"), problem);
            }
        }
        for (index, filled) in structure.boxes.iter().flatten().enumerate() {
            if let Some(problem) = block_problem(&filled.block, data) {
                found.report(format!("/structures/{name}/boxes/{index}/block"), problem);
            }
        }
    }
    for env in &envs {
        let laid = lay_out(structures, env);
        for problem in laid.problems {
            found.report(problem.path, problem.message);
        }
        for (name, cells) in &laid.structures {
            if cells.len() as i64 > BUILD_LIMITS.cells {
                found.report(format!("/structures/{name}"), format!("{} cells{}: the bot takes on {} at most", cells.len(), using(env), BUILD_LIMITS.cells));
            }
            if cells.iter().any(|cell| cell.at.iter().any(|n| n.abs() > MAX_COORDINATE)) {
                found.report(format!("/structures/{name}"), format!("reaches further than {MAX_COORDINATE} blocks from the builder{}", using(env)));
            }
        }
    }
    let built: IndexSet<String> = pattern.steps.iter().filter(|step| step.kind() == "structure").map(|step| js_string(step.get("name"))).collect();
    for (name, _) in entries(structures) {
        if !built.contains(name) {
            found.report(format!("/structures/{name}"), format!("no step builds this structure: add {{\"type\":\"structure\",\"name\":\"{name}\"}} to the steps"));
        }
    }

    // What only a script has: its gestures are bricks, its condition names blocks.
    for (index, step) in pattern.steps.iter().enumerate() {
        let Some(script) = as_script(step) else { continue };
        let path = format!("/steps/{index}");
        if let Ensures::Block { is, .. } = &script.ensures {
            for (at, block) in is.iter().enumerate() {
                let problem = if block == KEEP { Some("\"keep\" is not a block".to_string()) } else { block_problem(block, data) };
                if let Some(problem) = problem {
                    found.report(format!("{path}/ensures/is/{at}"), problem);
                }
            }
        }
        for (at, line) in script.r#do.iter().enumerate() {
            let brick = vocab::js::trim(line).split(vocab::js::is_space).next().unwrap_or("");
            if !BRICKS.contains(&brick) {
                found.report(format!("{path}/do/{at}"), format!("\"{brick}\" is not a brick. Bricks: {}", BRICKS.join(", ")));
            }
        }
    }
    if !found.0.is_empty() {
        return found.0;
    }

    // Then the steps themselves: lay the pattern out as a call would, in a world with nothing in it.
    // With the usual parameters first; an error that only shows at the smallest or largest says with which.
    let resolve = |request: &PlainRequest, places: &[String]| resolve_task(request, &ValidationContext { known_places: places.to_vec(), has_room: true, ..ValidationContext::new(data, &BLANK_WORLD, Some("player")) });
    for (index, env) in envs.iter().enumerate() {
        if !found.0.is_empty() {
            break;
        }
        let args: IndexMap<String, Arg> = env
            .iter()
            .map(|(name, value)| {
                let given = match value {
                    EnvValue::Number(number) => Arg::Integer(*number),
                    EnvValue::Name(name) => Arg::Text(name.clone()),
                    EnvValue::Flag(flag) => Arg::Flag(*flag),
                };
                (name.clone(), given)
            })
            .collect();
        let expansion = expand(&pattern, &args, &ExpandContext { data, library: &library, at: None, direction: None, exact: false, terrain: None, resolve: &resolve, places: Vec::new(), clock: None }, 0);
        for error in expansion.err().into_iter().flatten() {
            let message = if index == 0 { error.message } else { format!("{}{}", error.message, using(env)) };
            found.report(error.path, message);
        }
    }
    found.0
}
