// A pattern: something the bot is taught once and can be asked for by name. It is plain data,
// written as JSON. This file is its syntax: the JSON schema and the runtime validator come from
// the single definition below, and the static types beside it are what a checked pattern is read
// into. What a pattern means is in expand.rs, what makes one coherent beyond its shape is in check.rs.
use std::fmt;

use indexmap::IndexMap;
use once_cell::sync::Lazy;
use serde::de::{self, Deserializer, Visitor};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::typebox::{self as ty, optional, required, strict, Field, Schema};

/** What a call gives a parameter: a number, a name for a choice, true or false for a flag, or null for the default. */
pub use crate::schema::Arg;
/**
 * Which way a block put down faces (a gate, stairs, a door, a furnace), in the frame of the build:
 * "forward" is away from the builder. Only for blocks the game orients.
 */
pub use vocab::shapes::Heading;

/** Lowercase identifier: pattern, parameter and mark names. */
fn name() -> Schema {
    ty::string_with(json!({ "pattern": "^[a-z][a-z0-9_]*$", "maxLength": 40 }))
}

/** A whole number, or a formula over the parameters, written after an "=": "=size - 1". See expr.rs. */
fn expr() -> Schema {
    ty::union(vec![ty::integer(), ty::string_with(json!({ "pattern": "^=.+", "maxLength": 60 }))])
}

/** [right, up, forward] inside the structure. */
fn coords() -> Schema {
    ty::tuple(vec![expr(), expr(), expr()])
}

fn fields(list: Vec<(&str, Field)>) -> Schema {
    ty::object(list, strict())
}

/**
 * A parameter without a "default" has no usual value: whoever calls the pattern has to give it.
 * The player is asked for it when they did not say, before anything is started.
 */
fn number_param() -> Schema {
    fields(vec![("default", optional(ty::integer())), ("min", required(ty::integer())), ("max", required(ty::integer())), ("doc", optional(ty::string()))])
}

/** A name picked from a list: which crop, which wood. Written "=crop" where a block or an item goes. */
fn choice_param() -> Schema {
    fields(vec![
        ("default", optional(ty::string())),
        ("choices", required(ty::array_with(ty::string_with(json!({ "minLength": 1 })), json!({ "minItems": 1, "maxItems": 16 })))),
        ("doc", optional(ty::string())),
    ])
}

/** Yes or no: whether to water a field. Written "=irrigate" where a task takes true or false. */
fn flag_param() -> Schema {
    fields(vec![("default", optional(ty::boolean())), ("doc", optional(ty::string()))])
}

fn param() -> Schema {
    ty::union(vec![number_param(), choice_param(), flag_param()])
}

fn char() -> Schema {
    ty::string_with(json!({ "minLength": 1, "maxLength": 1 }))
}

fn heading() -> Schema {
    ty::union(vec![ty::literal("forward"), ty::literal("back"), ty::literal("left"), ty::literal("right")])
}

fn structure() -> Schema {
    fields(vec![
        // Height of the lowest layer above the bot's feet: 0 stands on the ground, -1 replaces it.
        ("base", optional(expr())),
        // One character -> a block id, "air" (dug out) or "keep" (left as it is). A space always keeps.
        ("legend", optional(ty::record(&char(), ty::string()))),
        // Bottom layer first. In a layer, the first row is the far side; in a row, the first character is the left.
        ("layers", optional(ty::array(ty::array(ty::string())))),
        // Filled boxes, both corners included, applied after the layers; a later one overrides what is under it.
        (
            "boxes",
            optional(ty::array(fields(vec![("block", required(ty::string())), ("from", required(coords())), ("to", required(coords())), ("facing", optional(heading()))]))),
        ),
        // Named spots: a legend character that appears exactly once in this structure, or coordinates.
        ("marks", optional(ty::record(&name(), ty::union(vec![char(), coords()])))),
    ])
}

/** What must be true once a script has run. */
fn ensures() -> Schema {
    let mark = || ty::string_with(json!({ "pattern": "^@[a-z][a-z0-9_]*$" }));
    ty::union(vec![
        fields(vec![("has", required(ty::string())), ("count", optional(expr()))]),
        fields(vec![("block", required(mark())), ("is", required(ty::array_with(ty::string(), json!({ "minItems": 1 }))))]),
        // At least `count` creatures of a kind within `within` blocks of a mark: "two chickens in the pen".
        fields(vec![("creatures", required(ty::string())), ("near", required(mark())), ("within", optional(expr())), ("count", optional(expr()))]),
    ])
}

/**
 * A step is a task, written exactly as the model writes one in a turn ("obtain", "build",
 * "dig", "goto", "do"...; see ../schema.rs), fields left out being null. Two kinds of steps
 * exist only here: building a structure of the pattern, and a script.
 */
pub static STRUCTURE_STEP: Lazy<Schema> = Lazy::new(|| fields(vec![("type", required(ty::literal("structure"))), ("name", required(name()))]));
pub static SCRIPT_STEP: Lazy<Schema> = Lazy::new(|| {
    fields(vec![
        ("type", required(ty::literal("script"))),
        ("ensures", required(ensures())),
        ("do", required(ty::array_with(ty::string(), json!({ "minItems": 1, "maxItems": 16 })))),
    ])
});

fn step() -> Schema {
    ty::object([("type", ty::string())], json!({ "additionalProperties": true }))
}

pub static PATTERN_SCHEMA: Lazy<Schema> = Lazy::new(|| {
    fields(vec![
        ("format", required(ty::literal(1))),
        ("name", required(name())),
        // One line, shown to the model in its catalogue.
        ("doc", required(ty::string_with(json!({ "minLength": 1, "maxLength": 200 })))),
        // Something a player would say to ask for it; shown to the model as an example.
        ("example", optional(ty::string_with(json!({ "minLength": 1, "maxLength": 120 })))),
        // The parameters that example states ("5 by 7"), as a call would write them: the model is shown them filled in, the rest left to their usual value.
        ("exampleArgs", optional(ty::record(&name(), ty::union(vec![ty::number(), ty::string(), ty::boolean()])))),
        ("params", optional(ty::record(&name(), param()))),
        // What it builds, by name. All the structures of a pattern are laid out in the same frame, so they line up.
        ("structures", optional(ty::record(&name(), structure()))),
        ("steps", required(ty::array_with(step(), json!({ "minItems": 1, "maxItems": 32 })))),
    ])
});

/**
 * A whole number as JSON may write it: `2.0` is 2 for JavaScript, and so for the schema
 * (`Type.Integer`), which a pattern has passed before it is read into these types.
 */
fn whole<'de, D: Deserializer<'de>>(deserializer: D) -> Result<i64, D::Error> {
    struct Whole;
    impl Visitor<'_> for Whole {
        type Value = i64;

        fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
            formatter.write_str("a whole number")
        }

        fn visit_i64<E: de::Error>(self, value: i64) -> Result<i64, E> {
            Ok(value)
        }

        fn visit_u64<E: de::Error>(self, value: u64) -> Result<i64, E> {
            i64::try_from(value).map_err(|_| E::custom("a number too large"))
        }

        fn visit_f64<E: de::Error>(self, value: f64) -> Result<i64, E> {
            if value.is_finite() && value.fract() == 0.0 {
                Ok(value as i64)
            } else {
                Err(E::custom("a number that is not whole"))
            }
        }
    }
    deserializer.deserialize_any(Whole)
}

fn optional_whole<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<i64>, D::Error> {
    whole(deserializer).map(Some)
}

/** A whole number, or a formula over the parameters, written after an "=": "=size - 1". See expr.rs. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum Expr {
    Number(i64),
    Formula(String),
}

impl From<i64> for Expr {
    fn from(number: i64) -> Self {
        Expr::Number(number)
    }
}

impl From<&str> for Expr {
    fn from(formula: &str) -> Self {
        Expr::Formula(formula.to_string())
    }
}

impl<'de> Deserialize<'de> for Expr {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Written;
        impl Visitor<'_> for Written {
            type Value = Expr;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a whole number or a formula")
            }

            fn visit_i64<E: de::Error>(self, value: i64) -> Result<Expr, E> {
                Ok(Expr::Number(value))
            }

            fn visit_u64<E: de::Error>(self, value: u64) -> Result<Expr, E> {
                i64::try_from(value).map(Expr::Number).map_err(|_| E::custom("a number too large"))
            }

            fn visit_f64<E: de::Error>(self, value: f64) -> Result<Expr, E> {
                if value.is_finite() && value.fract() == 0.0 {
                    Ok(Expr::Number(value as i64))
                } else {
                    Err(E::custom("a number that is not whole"))
                }
            }

            fn visit_str<E: de::Error>(self, value: &str) -> Result<Expr, E> {
                Ok(Expr::Formula(value.to_string()))
            }
        }
        deserializer.deserialize_any(Written)
    }
}

/** [right, up, forward] inside the structure. */
pub type Coords = [Expr; 3];

fn absent<T>(value: &Option<T>) -> bool {
    value.is_none()
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct NumberParam {
    #[serde(default, skip_serializing_if = "absent", deserialize_with = "optional_whole")]
    pub default: Option<i64>,
    #[serde(deserialize_with = "whole")]
    pub min: i64,
    #[serde(deserialize_with = "whole")]
    pub max: i64,
    #[serde(default, skip_serializing_if = "absent")]
    pub doc: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ChoiceParam {
    #[serde(default, skip_serializing_if = "absent")]
    pub default: Option<String>,
    pub choices: Vec<String>,
    #[serde(default, skip_serializing_if = "absent")]
    pub doc: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FlagParam {
    #[serde(default, skip_serializing_if = "absent")]
    pub default: Option<bool>,
    #[serde(default, skip_serializing_if = "absent")]
    pub doc: Option<String>,
}

/**
 * A parameter is told by its fields, as in the TypeScript: a range is a number, a list a choice,
 * and a flag is what has neither (with no default, there is nothing else to tell it by).
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Param {
    Number(NumberParam),
    Choice(ChoiceParam),
    Flag(FlagParam),
}

impl Param {
    pub fn doc(&self) -> Option<&str> {
        match self {
            Param::Number(param) => param.doc.as_deref(),
            Param::Choice(param) => param.doc.as_deref(),
            Param::Flag(param) => param.doc.as_deref(),
        }
    }
}

pub fn is_choice(param: &Param) -> bool {
    matches!(param, Param::Choice(_))
}

/** A flag is what has neither a range nor a list: with no default, there is nothing else to tell it by. */
pub fn is_flag(param: &Param) -> bool {
    matches!(param, Param::Flag(_))
}

/** What a parameter takes, in words: for the catalogue of the model, and for what it is told to ask. */
pub fn range_of(param: &Param) -> String {
    match param {
        Param::Choice(param) => format!("one of {}", param.choices.join("|")),
        Param::Flag(_) => "true|false".to_string(),
        Param::Number(param) => format!("{}-{}", param.min, param.max),
    }
}

/** A filled box of a structure, both corners included. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StructureBox {
    pub block: String,
    pub from: Coords,
    pub to: Coords,
    #[serde(default, skip_serializing_if = "absent")]
    pub facing: Option<Heading>,
}

/** A named spot: a legend character that appears exactly once in the structure, or coordinates. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Mark {
    Char(String),
    Coords(Coords),
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Structure {
    /** Height of the lowest layer above the bot's feet: 0 stands on the ground, -1 replaces it. */
    #[serde(default, skip_serializing_if = "absent")]
    pub base: Option<Expr>,
    /** One character -> a block id, "air" (dug out) or "keep" (left as it is). A space always keeps. */
    #[serde(default, skip_serializing_if = "absent")]
    pub legend: Option<IndexMap<String, String>>,
    /** Bottom layer first. In a layer, the first row is the far side; in a row, the first character is the left. */
    #[serde(default, skip_serializing_if = "absent")]
    pub layers: Option<Vec<Vec<String>>>,
    /** Filled boxes, both corners included, applied after the layers; a later one overrides what is under it. */
    #[serde(default, skip_serializing_if = "absent")]
    pub boxes: Option<Vec<StructureBox>>,
    /** Named spots: a legend character that appears exactly once in this structure, or coordinates. */
    #[serde(default, skip_serializing_if = "absent")]
    pub marks: Option<IndexMap<String, Mark>>,
}

/** What must be true once a script has run. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Ensures {
    Has {
        has: String,
        #[serde(default, skip_serializing_if = "absent")]
        count: Option<Expr>,
    },
    Block {
        block: String,
        is: Vec<String>,
    },
    /** At least `count` creatures of a kind within `within` blocks of a mark: "two chickens in the pen". */
    Creatures {
        creatures: String,
        near: String,
        #[serde(default, skip_serializing_if = "absent")]
        within: Option<Expr>,
        #[serde(default, skip_serializing_if = "absent")]
        count: Option<Expr>,
    },
}

/** The step that builds a structure of the pattern: `{ "type": "structure", "name": ... }`. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StructureStep {
    pub r#type: String,
    pub name: String,
}

/** The step that plays gestures until what it ensures holds: `{ "type": "script", "ensures": ..., "do": [...] }`. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ScriptStep {
    pub r#type: String,
    pub ensures: Ensures,
    pub r#do: Vec<String>,
}

/**
 * A step carries the fields of its kind, which the checker reads; the schema here only asks for
 * a "type". It is kept as the JSON object it was written as, fields in their order.
 */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct Step(pub Map<String, Value>);

impl Step {
    /** The `type` of the step; empty for a step that has none, which the schema refuses. */
    pub fn kind(&self) -> &str {
        self.0.get("type").and_then(Value::as_str).unwrap_or("")
    }

    pub fn get(&self, field: &str) -> Option<&Value> {
        self.0.get(field)
    }

    /** The step as the JSON value it is: what the schemas check. */
    pub fn to_value(&self) -> Value {
        Value::Object(self.0.clone())
    }
}

impl From<Map<String, Value>> for Step {
    fn from(fields: Map<String, Value>) -> Self {
        Step(fields)
    }
}

/** A script step whose fields have the right shape (the checker says what is wrong otherwise). */
pub fn is_script(step: &Step) -> bool {
    step.kind() == "script" && ty::check(&SCRIPT_STEP, &step.to_value())
}

/** What `is_script` narrows a step to in TypeScript: the script it is, `None` for any other step. */
pub fn as_script(step: &Step) -> Option<ScriptStep> {
    if is_script(step) {
        serde_json::from_value(step.to_value()).ok()
    } else {
        None
    }
}

/** What `exampleArgs` gives a parameter: a number, a name, true or false. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum ExampleArg {
    Number(serde_json::Number),
    Text(String),
    Flag(bool),
}

/** A pattern whose shape `PATTERN_SCHEMA` has checked. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Pattern {
    #[serde(deserialize_with = "whole")]
    pub format: i64,
    pub name: String,
    /** One line, shown to the model in its catalogue. */
    pub doc: String,
    /** Something a player would say to ask for it; shown to the model as an example. */
    #[serde(default, skip_serializing_if = "absent")]
    pub example: Option<String>,
    /** The parameters that example states ("5 by 7"), as a call would write them: the model is shown them filled in, the rest left to their usual value. */
    #[serde(default, skip_serializing_if = "absent")]
    pub example_args: Option<IndexMap<String, ExampleArg>>,
    #[serde(default, skip_serializing_if = "absent")]
    pub params: Option<IndexMap<String, Param>>,
    /** What it builds, by name. All the structures of a pattern are laid out in the same frame, so they line up. */
    #[serde(default, skip_serializing_if = "absent")]
    pub structures: Option<IndexMap<String, Structure>>,
    pub steps: Vec<Step>,
}

/**
 * What a turn needs to know of a pattern. The TypeScript hands the pattern itself to
 * `turnSchemaFor`, which only reads its name and its parameters: here that reading is written out.
 */
impl From<&Pattern> for crate::schema::PatternSignature {
    fn from(pattern: &Pattern) -> Self {
        use crate::schema::ParamRange;
        let params = pattern.params.iter().flat_map(super::structure::entries).map(|(name, param)| {
            let range = match param {
                Param::Choice(param) => ParamRange::Choices(param.choices.clone()),
                Param::Number(param) => ParamRange::Range { min: param.min, max: param.max },
                Param::Flag(_) => ParamRange::Flag,
            };
            (name.clone(), range)
        });
        crate::schema::PatternSignature { name: pattern.name.clone(), params: params.collect() }
    }
}

/** Something wrong with a pattern: where in the JSON, and what. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Diagnostic {
    pub path: String,
    pub message: String,
}

/** Legend values that are not blocks. */
pub const AIR: &str = "air";
pub const KEEP: &str = "keep";

/** Place name under which a mark of a pattern is remembered once built. */
pub fn mark_place(pattern: &str, mark: &str) -> String {
    format!("{pattern}.{mark}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn written(schema: &Schema) -> String {
        serde_json::to_string(schema).unwrap()
    }

    // The fixtures are `JSON.stringify` of the schemas of src/companion/patterns/schema.ts.
    #[test]
    fn the_schemas_are_those_of_the_typescript_byte_for_byte() {
        assert_eq!(written(&PATTERN_SCHEMA), crate::typebox::compact(include_str!("../../fixtures/pattern.json")));
        assert_eq!(written(&STRUCTURE_STEP), crate::typebox::compact(include_str!("../../fixtures/pattern_structure_step.json")));
        assert_eq!(written(&SCRIPT_STEP), crate::typebox::compact(include_str!("../../fixtures/pattern_script_step.json")));
    }

    // The TypeScript has no test of the types alone: these hold that a pattern the schema lets
    // through is read into them, and written back as it was.
    #[test]
    fn a_pattern_of_the_library_is_read_into_its_type_and_written_back_as_it_was() {
        for raw in [
            include_str!("../../../../../src/companion/patterns/library/pen.json"),
            include_str!("../../../../../src/companion/patterns/library/field.json"),
            include_str!("../../../../../src/companion/patterns/library/nether_portal.json"),
            include_str!("../../../../../src/companion/patterns/library/fell_and_replant.json"),
            include_str!("../../../../../src/companion/patterns/library/giant_tree.json"),
        ] {
            let value: Value = serde_json::from_str(raw).unwrap();
            assert_eq!(ty::errors(&PATTERN_SCHEMA, &value), vec![]);
            let pattern: Pattern = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(serde_json::to_value(&pattern).unwrap(), value);
        }
    }

    #[test]
    fn a_parameter_is_told_by_its_fields_and_a_step_by_its_type() {
        let params: IndexMap<String, Param> = serde_json::from_value(json!({
            "size": { "default": 5.0, "min": 3, "max": 15 },
            "crop": { "choices": ["wheat", "carrots"] },
            "irrigate": { "default": true, "doc": "Whether to water it." },
            "bare": {},
        }))
        .unwrap();
        assert_eq!(params.values().map(range_of).collect::<Vec<_>>(), ["3-15", "one of wheat|carrots", "true|false", "true|false"]);
        assert!(is_choice(&params["crop"]) && !is_flag(&params["crop"]));
        assert!(is_flag(&params["bare"]) && !is_flag(&params["size"]));
        assert_eq!(params["size"], Param::Number(NumberParam { default: Some(5), min: 3, max: 15, doc: None }));

        let script: Step = serde_json::from_value(json!({ "type": "script", "ensures": { "creatures": "chicken", "near": "@center", "count": "=count" }, "do": ["pickup"] })).unwrap();
        assert!(is_script(&script));
        let read = as_script(&script).unwrap();
        assert_eq!(read.ensures, Ensures::Creatures { creatures: "chicken".to_string(), near: "@center".to_string(), within: None, count: Some(Expr::from("=count")) });
        assert_eq!(serde_json::to_value(&read).unwrap(), script.to_value());
        // The right type and the wrong shape: not a script, the checker says why.
        let wrong: Step = serde_json::from_value(json!({ "type": "script", "ensures": { "has": "egg" }, "do": [] })).unwrap();
        assert!(!is_script(&wrong) && as_script(&wrong).is_none());
        let task: Step = serde_json::from_value(json!({ "item": "egg", "type": "obtain", "count": 1 })).unwrap();
        assert_eq!(task.kind(), "obtain");
        assert_eq!(serde_json::to_string(&task).unwrap(), r#"{"item":"egg","type":"obtain","count":1}"#);
        assert_eq!(mark_place("pen", "gate"), "pen.gate");
    }
}
