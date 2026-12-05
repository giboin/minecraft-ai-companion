// What the TypeScript gets from the package `@sinclair/typebox`, for the schemas of this crate
// (`schema.rs`, and the syntax of a pattern): builders that give the same JSON Schema, key for key
// and in the same order, and a checker that says what is wrong in the same words, at the same
// path and in the same order as `Value.Errors`. A schema is a plain `serde_json::Value`: it is
// sent as it is to the model server, and a variant of it is built at run time like any other value.
//
// TypeBox tells the kind of a schema by a symbol that is not part of the JSON. Here the kind is
// read back from the JSON itself: `anyOf` is a union, `const` a literal, `not` a never, an object
// with `patternProperties` a record, an array whose `items` is a list (or is missing) a tuple.
// Only the keywords the companion's schemas use are checked: `required`, `properties`,
// `additionalProperties`, `patternProperties`, `items`, `minItems`, `maxItems`, `minLength`,
// `maxLength`, `pattern`, `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`,
// `multipleOf`, `const`, `anyOf`, `not`.
use std::cell::RefCell;
use std::collections::HashMap;

use regex::Regex;
use serde_json::{json, Map, Value};

/** A JSON Schema, as TypeBox would have written it. */
pub type Schema = Value;

/** A property of an object: its schema, and whether it may be left out (`Type.Optional`). */
#[derive(Debug, Clone, PartialEq)]
pub struct Field {
    pub schema: Schema,
    pub optional: bool,
}

impl From<Schema> for Field {
    fn from(schema: Schema) -> Self {
        Field { schema, optional: false }
    }
}

/** `Type.Optional(schema)`: a property that may be left out. */
pub fn optional(schema: Schema) -> Field {
    Field { schema, optional: true }
}

/** A property that has to be there: what a bare schema is, spelled out for a list that mixes both. */
pub fn required(schema: Schema) -> Field {
    Field { schema, optional: false }
}

/** `{ additionalProperties: false }`: the options of an object that takes no other field. */
pub fn strict() -> Value {
    json!({ "additionalProperties": false })
}

/** No options. */
pub fn plain() -> Value {
    json!({})
}

/** The options first, then what the kind adds: the order TypeBox writes a schema in. */
fn with(options: Value, rest: Vec<(&str, Value)>) -> Schema {
    let mut out = match options {
        Value::Object(map) => map,
        _ => Map::new(),
    };
    for (key, value) in rest {
        out.insert(key.to_string(), value);
    }
    Value::Object(out)
}

pub fn string() -> Schema {
    string_with(plain())
}

/** `Type.String(options)`: `pattern`, `minLength`, `maxLength`. */
pub fn string_with(options: Value) -> Schema {
    with(options, vec![("type", json!("string"))])
}

pub fn integer() -> Schema {
    integer_with(plain())
}

/** `Type.Integer(options)`: `minimum`, `maximum`. */
pub fn integer_with(options: Value) -> Schema {
    with(options, vec![("type", json!("integer"))])
}

pub fn number() -> Schema {
    with(plain(), vec![("type", json!("number"))])
}

pub fn boolean() -> Schema {
    with(plain(), vec![("type", json!("boolean"))])
}

pub fn null() -> Schema {
    with(plain(), vec![("type", json!("null"))])
}

/** `Type.Literal(value)`: a string, a number or a boolean, and nothing else. */
pub fn literal(value: impl Into<Value>) -> Schema {
    let value = value.into();
    let kind = match &value {
        Value::String(_) => "string",
        Value::Bool(_) => "boolean",
        _ => "number",
    };
    json!({ "const": value, "type": kind })
}

/** `Type.Never()`: what nothing fits. */
pub fn never() -> Schema {
    json!({ "not": {} })
}

/** `Type.Union(variants)`. As in TypeBox, a union of one is that one, and a union of none is never. */
pub fn union(variants: Vec<Schema>) -> Schema {
    match variants.len() {
        0 => never(),
        1 => variants.into_iter().next().unwrap_or_else(never),
        _ => json!({ "anyOf": variants }),
    }
}

pub fn array(items: Schema) -> Schema {
    array_with(items, plain())
}

/** `Type.Array(items, options)`: `minItems`, `maxItems`. */
pub fn array_with(items: Schema, options: Value) -> Schema {
    with(options, vec![("type", json!("array")), ("items", items)])
}

/** `Type.Tuple(items)`: exactly these, in this order. */
pub fn tuple(items: Vec<Schema>) -> Schema {
    let length = items.len();
    if length == 0 {
        return json!({ "type": "array", "minItems": 0, "maxItems": 0 });
    }
    json!({ "type": "array", "items": items, "additionalItems": false, "minItems": length, "maxItems": length })
}

/**
 * `Type.Object(fields, options)`. The fields keep their order; those that are not optional are
 * listed under `required`, which is left out when there is none.
 */
pub fn object<K: Into<String>, F: Into<Field>>(fields: impl IntoIterator<Item = (K, F)>, options: Value) -> Schema {
    let mut names: Vec<Value> = Vec::new();
    let mut properties = Map::new();
    for (name, field) in fields {
        let name: String = name.into();
        let field: Field = field.into();
        if !field.optional {
            names.push(Value::String(name.clone()));
        }
        properties.insert(name, field.schema);
    }
    let mut rest = vec![("type", json!("object"))];
    if !names.is_empty() {
        rest.push(("required", Value::Array(names)));
    }
    rest.push(("properties", Value::Object(properties)));
    with(options, rest)
}

/** The pattern TypeBox gives the keys of a record whose key is any string. */
pub const ANY_KEY: &str = "^(.*)$";

pub fn record(key: &Schema, value: Schema) -> Schema {
    record_with(key, value, plain())
}

/** `Type.Record(key, value, options)` for a string key: its `pattern` is the one the keys must match, any key without one. */
pub fn record_with(key: &Schema, value: Schema, options: Value) -> Schema {
    let pattern = key.get("pattern").and_then(Value::as_str).unwrap_or(ANY_KEY).to_string();
    let mut patterns = Map::new();
    patterns.insert(pattern, value);
    with(options, vec![("type", json!("object")), ("patternProperties", Value::Object(patterns))])
}

/** One thing wrong with a value: where (a JSON pointer, empty for the value itself) and what, in TypeBox's words. */
#[derive(Debug, Clone, PartialEq)]
pub struct ValueError {
    pub path: String,
    pub message: String,
}

/** `Value.Check(schema, value)`. */
pub fn check(schema: &Schema, value: &Value) -> bool {
    errors(schema, value).is_empty()
}

/** `[...Value.Errors(schema, value)]`: everything wrong, in the order TypeBox finds it. */
pub fn errors(schema: &Schema, value: &Value) -> Vec<ValueError> {
    let mut out = Vec::new();
    visit(schema, "", Some(value), &mut out);
    out
}

/** `Value.Errors(schema, value).First()`. */
pub fn first_error(schema: &Schema, value: &Value) -> Option<ValueError> {
    errors(schema, value).into_iter().next()
}

/** A JSON pointer segment (RFC 6901). */
fn escape_key(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}

/** A number as JavaScript writes it in a message: no ".0" on a whole one. */
pub fn js_number(value: &Value) -> String {
    match value.as_f64() {
        Some(number) if number.fract() == 0.0 && number.abs() < 1e21 => format!("{}", number as i128),
        Some(number) => format!("{number}"),
        None => js_string(Some(value)),
    }
}

/** `String(value)` of JavaScript, for a value read from JSON; `None` is `undefined`. */
pub fn js_string(value: Option<&Value>) -> String {
    match value {
        None => "undefined".to_string(),
        Some(Value::Null) => "null".to_string(),
        Some(Value::Bool(flag)) => flag.to_string(),
        Some(number @ Value::Number(_)) => js_number(number),
        Some(Value::String(text)) => text.clone(),
        Some(Value::Array(items)) => items.iter().map(|item| if item.is_null() { String::new() } else { js_string(Some(item)) }).collect::<Vec<_>>().join(","),
        Some(Value::Object(_)) => "[object Object]".to_string(),
    }
}

/** The length of a string as JavaScript counts it: in UTF-16 code units. */
fn js_length(text: &str) -> usize {
    text.encode_utf16().count()
}

/** A key JavaScript treats as an array index: such keys come first in an object, in ascending order. */
fn index_key(key: &str) -> Option<u32> {
    if key.is_empty() || (key.len() > 1 && key.starts_with('0')) || !key.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    key.parse::<u32>().ok().filter(|index| *index < u32::MAX)
}

/** The keys of an object in the order JavaScript goes through them: the indices ascending, then the others as written. */
pub fn js_keys(object: &Map<String, Value>) -> Vec<&String> {
    let mut indices: Vec<(u32, &String)> = object.keys().filter_map(|key| index_key(key).map(|index| (index, key))).collect();
    indices.sort_by_key(|(index, _)| *index);
    let mut keys: Vec<&String> = indices.into_iter().map(|(_, key)| key).collect();
    keys.extend(object.keys().filter(|key| index_key(key).is_none()));
    keys
}

thread_local! {
    /// The patterns of the schemas are few and asked for again and again.
    static PATTERNS: RefCell<HashMap<String, Option<Regex>>> = RefCell::new(HashMap::new());
}

/** `new RegExp(pattern).test(text)`. A pattern this engine cannot read matches nothing. */
fn matches(pattern: &str, text: &str) -> bool {
    PATTERNS.with(|patterns| {
        let mut patterns = patterns.borrow_mut();
        let regex = patterns.entry(pattern.to_string()).or_insert_with(|| Regex::new(pattern).ok());
        regex.as_ref().is_some_and(|regex| regex.is_match(text))
    })
}

fn is_integer(value: &Value) -> bool {
    match value {
        Value::Number(number) => number.is_i64() || number.is_u64() || number.as_f64().is_some_and(|float| float.is_finite() && float.fract() == 0.0),
        _ => false,
    }
}

/** `===` between a `const` and a value: no conversion, and a number equal whatever way it is written. */
fn same(constant: &Value, value: Option<&Value>) -> bool {
    match (constant, value) {
        (Value::Number(a), Some(Value::Number(b))) => a.as_f64() == b.as_f64(),
        (Value::String(a), Some(Value::String(b))) => a == b,
        (Value::Bool(a), Some(Value::Bool(b))) => a == b,
        (Value::Null, Some(Value::Null)) => true,
        _ => false,
    }
}

fn push(out: &mut Vec<ValueError>, path: &str, message: impl Into<String>) {
    out.push(ValueError { path: path.to_string(), message: message.into() });
}

/** `value` is `None` for `undefined`: a required property that is missing is still visited, as in TypeBox. */
fn visit(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    if let Some(variants) = schema.get("anyOf").and_then(Value::as_array) {
        let fits = variants.iter().any(|variant| {
            let mut inner = Vec::new();
            visit(variant, path, value, &mut inner);
            inner.is_empty()
        });
        if !fits {
            push(out, path, "Expected union value");
        }
        return;
    }
    if let Some(constant) = schema.get("const") {
        if !same(constant, value) {
            let shown = match constant {
                Value::String(text) => format!("'{text}'"),
                other => js_string(Some(other)),
            };
            push(out, path, format!("Expected {shown}"));
        }
        return;
    }
    if let Some(not) = schema.get("not") {
        if not.as_object().is_some_and(Map::is_empty) {
            push(out, path, "Never");
            return;
        }
        let mut inner = Vec::new();
        visit(not, path, value, &mut inner);
        if inner.is_empty() {
            push(out, path, "Value should not match");
        }
        return;
    }
    match schema.get("type").and_then(Value::as_str) {
        Some("object") if schema.get("patternProperties").is_some() => visit_record(schema, path, value, out),
        Some("object") => visit_object(schema, path, value, out),
        Some("array") if schema.get("items").is_none_or(Value::is_array) => visit_tuple(schema, path, value, out),
        Some("array") => visit_array(schema, path, value, out),
        Some("string") => visit_string(schema, path, value, out),
        Some("integer") => match value {
            Some(number) if is_integer(number) => visit_range(schema, path, number, "integer", out),
            _ => push(out, path, "Expected integer"),
        },
        Some("number") => match value {
            Some(number @ Value::Number(_)) => visit_range(schema, path, number, "number", out),
            _ => push(out, path, "Expected number"),
        },
        Some("boolean") if !matches!(value, Some(Value::Bool(_))) => push(out, path, "Expected boolean"),
        Some("null") if !matches!(value, Some(Value::Null)) => push(out, path, "Expected null"),
        // Any, unknown: everything fits.
        _ => {}
    }
}

fn visit_range(schema: &Schema, path: &str, value: &Value, kind: &str, out: &mut Vec<ValueError>) {
    let Some(number) = value.as_f64() else { return };
    type Holds = fn(f64, f64) -> bool;
    let bounds: [(&str, &str, Holds); 4] = [
        ("exclusiveMaximum", "less than", |value, bound| value < bound),
        ("exclusiveMinimum", "greater than", |value, bound| value > bound),
        ("maximum", "less or equal to", |value, bound| value <= bound),
        ("minimum", "greater or equal to", |value, bound| value >= bound),
    ];
    for (keyword, words, holds) in bounds {
        if let Some(bound) = schema.get(keyword) {
            if !bound.as_f64().is_some_and(|bound| holds(number, bound)) {
                push(out, path, format!("Expected {kind} to be {words} {}", js_number(bound)));
            }
        }
    }
    if let Some(step) = schema.get("multipleOf") {
        if !step.as_f64().is_some_and(|step| number % step == 0.0) {
            push(out, path, format!("Expected {kind} to be a multiple of {}", js_number(step)));
        }
    }
}

fn visit_string(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    let Some(Value::String(text)) = value else { return push(out, path, "Expected string") };
    let length = js_length(text) as f64;
    if let Some(least) = schema.get("minLength") {
        if !least.as_f64().is_some_and(|least| length >= least) {
            push(out, path, format!("Expected string length greater or equal to {}", js_number(least)));
        }
    }
    if let Some(most) = schema.get("maxLength") {
        if !most.as_f64().is_some_and(|most| length <= most) {
            push(out, path, format!("Expected string length less or equal to {}", js_number(most)));
        }
    }
    if let Some(pattern) = schema.get("pattern").and_then(Value::as_str) {
        if !matches(pattern, text) {
            push(out, path, format!("Expected string to match '{pattern}'"));
        }
    }
}

fn visit_array(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    let Some(Value::Array(items)) = value else { return push(out, path, "Expected array") };
    let length = items.len() as f64;
    if let Some(least) = schema.get("minItems") {
        if !least.as_f64().is_some_and(|least| length >= least) {
            push(out, path, format!("Expected array length to be greater or equal to {}", js_number(least)));
        }
    }
    if let Some(most) = schema.get("maxItems") {
        if !most.as_f64().is_some_and(|most| length <= most) {
            push(out, path, format!("Expected array length to be less or equal to {}", js_number(most)));
        }
    }
    if let Some(each) = schema.get("items") {
        for (index, item) in items.iter().enumerate() {
            visit(each, &format!("{path}/{index}"), Some(item), out);
        }
    }
}

fn visit_tuple(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    let Some(Value::Array(items)) = value else { return push(out, path, "Expected tuple") };
    let schemas = schema.get("items").and_then(Value::as_array);
    let most = schema.get("maxItems").and_then(Value::as_f64);
    let wrong = || format!("Expected tuple to have {} elements", schema.get("maxItems").filter(|most| most.as_f64() != Some(0.0)).map_or("0".to_string(), js_number));
    if schemas.is_none() && !items.is_empty() {
        return push(out, path, wrong());
    }
    if most != Some(items.len() as f64) {
        return push(out, path, wrong());
    }
    for (index, each) in schemas.into_iter().flatten().enumerate() {
        visit(each, &format!("{path}/{index}"), items.get(index), out);
    }
}

fn visit_object(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    let Some(Value::Object(object)) = value else { return push(out, path, "Expected object") };
    let needed: Vec<&str> = schema.get("required").and_then(Value::as_array).map(|names| names.iter().filter_map(Value::as_str).collect()).unwrap_or_default();
    let empty = Map::new();
    let properties = schema.get("properties").and_then(Value::as_object).unwrap_or(&empty);
    let keys = js_keys(object);
    for name in &needed {
        if !object.contains_key(*name) {
            push(out, &format!("{path}/{}", escape_key(name)), "Expected required property");
        }
    }
    match schema.get("additionalProperties") {
        Some(Value::Bool(false)) => {
            for key in &keys {
                if !properties.contains_key(*key) {
                    push(out, &format!("{path}/{}", escape_key(key)), "Unexpected property");
                }
            }
        }
        Some(others @ Value::Object(_)) => {
            for key in &keys {
                if !properties.contains_key(*key) {
                    visit(others, &format!("{path}/{}", escape_key(key)), object.get(*key), out);
                }
            }
        }
        _ => {}
    }
    for (name, property) in properties {
        let at = format!("{path}/{}", escape_key(name));
        if needed.contains(&name.as_str()) {
            visit(property, &at, object.get(name), out);
        } else if let Some(given) = object.get(name) {
            visit(property, &at, Some(given), out);
        }
    }
}

fn visit_record(schema: &Schema, path: &str, value: Option<&Value>, out: &mut Vec<ValueError>) {
    let Some(Value::Object(object)) = value else { return push(out, path, "Expected object") };
    let Some((pattern, each)) = schema.get("patternProperties").and_then(Value::as_object).and_then(|patterns| patterns.iter().next()) else { return };
    let keys = js_keys(object);
    for key in &keys {
        if matches(pattern, key) {
            visit(each, &format!("{path}/{}", escape_key(key)), object.get(*key), out);
        }
    }
    match schema.get("additionalProperties") {
        Some(others @ Value::Object(_)) => {
            for key in &keys {
                if !matches(pattern, key) {
                    visit(others, &format!("{path}/{}", escape_key(key)), object.get(*key), out);
                }
            }
        }
        Some(Value::Bool(false)) => {
            // Only the first key out of place is told.
            if let Some(key) = keys.iter().find(|key| !matches(pattern, key)) {
                push(out, &format!("{path}/{}", escape_key(key)), "Unexpected property");
            }
        }
        _ => {}
    }
}

/// A fixture as one line, its keys in the order of the file: files on disk get reformatted by
/// editors, and what the tests compare is the JSON, not its spacing.
#[cfg(test)]
pub(crate) fn compact(fixture: &str) -> String {
    serde_json::to_string(&serde_json::from_str::<Value>(fixture).expect("the fixture is JSON")).expect("JSON can be written")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn told(schema: &Schema, value: Value) -> Vec<(String, String)> {
        errors(schema, &value).into_iter().map(|error| (error.path, error.message)).collect()
    }

    fn pairs(expected: &[(&str, &str)]) -> Vec<(String, String)> {
        expected.iter().map(|(path, message)| (path.to_string(), message.to_string())).collect()
    }

    // What `JSON.stringify` gives for the same calls of TypeBox 0.34.
    #[test]
    fn the_builders_write_what_typebox_writes() {
        let name = string_with(json!({ "pattern": "^[a-z][a-z0-9_]*$", "maxLength": 40 }));
        let written = |schema: Schema| serde_json::to_string(&schema).unwrap();
        assert_eq!(written(record(&name, integer())), r#"{"type":"object","patternProperties":{"^[a-z][a-z0-9_]*$":{"type":"integer"}}}"#);
        assert_eq!(written(record(&string_with(json!({ "minLength": 1, "maxLength": 1 })), string())), r#"{"type":"object","patternProperties":{"^(.*)$":{"type":"string"}}}"#);
        assert_eq!(written(record_with(&string(), null(), strict())), r#"{"additionalProperties":false,"type":"object","patternProperties":{"^(.*)$":{"type":"null"}}}"#);
        assert_eq!(written(tuple(vec![integer(), string()])), r#"{"type":"array","items":[{"type":"integer"},{"type":"string"}],"additionalItems":false,"minItems":2,"maxItems":2}"#);
        assert_eq!(written(tuple(vec![])), r#"{"type":"array","minItems":0,"maxItems":0}"#);
        assert_eq!(written(union(vec![])), r#"{"not":{}}"#);
        assert_eq!(written(union(vec![null()])), r#"{"type":"null"}"#);
        assert_eq!(written(object([("a", optional(string()))], json!({ "additionalProperties": true }))), r#"{"additionalProperties":true,"type":"object","properties":{"a":{"type":"string"}}}"#);
        assert_eq!(written(array_with(string(), json!({ "minItems": 1, "maxItems": 16 }))), r#"{"minItems":1,"maxItems":16,"type":"array","items":{"type":"string"}}"#);
        assert_eq!(written(literal(1)), r#"{"const":1,"type":"number"}"#);
        assert_eq!(written(literal(true)), r#"{"const":true,"type":"boolean"}"#);
        assert_eq!(written(number()), r#"{"type":"number"}"#);
        assert_eq!(written(object(Vec::<(String, Field)>::new(), plain())), r#"{"type":"object","properties":{}}"#);
    }

    #[test]
    fn what_is_wrong_is_told_in_the_words_and_the_order_of_typebox() {
        assert_eq!(told(&tuple(vec![integer(), string()]), json!([1])), pairs(&[("", "Expected tuple to have 2 elements")]));
        assert_eq!(told(&integer_with(json!({ "minimum": 1, "maximum": 5 })), json!(9)), pairs(&[("", "Expected integer to be less or equal to 5")]));
        assert_eq!(told(&integer(), json!(1.5)), pairs(&[("", "Expected integer")]));
        assert!(check(&integer(), &json!(2.0)));
        assert_eq!(told(&literal(1), json!(2)), pairs(&[("", "Expected 1")]));
        assert_eq!(told(&literal(true), json!(2)), pairs(&[("", "Expected true")]));
        assert_eq!(told(&literal("a"), json!("b")), pairs(&[("", "Expected 'a'")]));
        assert_eq!(told(&object([("a", string())], plain()), json!([])), pairs(&[("", "Expected object")]));
        assert_eq!(told(&record(&string(), null()), json!([])), pairs(&[("", "Expected object")]));
        assert_eq!(told(&union(vec![]), json!(1)), pairs(&[("", "Never")]));
        // A required property that is missing is told twice: that it is missing, then that nothing is not what it should be.
        assert_eq!(
            told(
                &object([("queue", required(union(vec![literal("keep"), literal("replace")]))), ("remember", required(array(string()))), ("reply", required(string()))], strict()),
                json!({ "queue": "x", "remember": [1], "extra": 1 })
            ),
            pairs(&[("/reply", "Expected required property"), ("/extra", "Unexpected property"), ("/queue", "Expected union value"), ("/remember/0", "Expected string"), ("/reply", "Expected string")])
        );
    }

    #[test]
    fn a_record_checks_the_keys_that_match_and_a_string_its_length_in_utf16() {
        let names = record_with(&string_with(json!({ "pattern": "^[a-z]+$" })), integer(), strict());
        assert!(check(&names, &json!({ "a": 1, "b": 2 })));
        assert_eq!(told(&names, json!({ "a": "x", "B": 2, "C": 3 })), pairs(&[("/a", "Expected integer"), ("/B", "Unexpected property")]));
        let one = string_with(json!({ "minLength": 1, "maxLength": 1 }));
        assert!(check(&one, &json!("é")));
        assert_eq!(told(&one, json!("😀")), pairs(&[("", "Expected string length less or equal to 1")]));
        assert_eq!(told(&string_with(json!({ "pattern": "^=.+" })), json!("x")), pairs(&[("", "Expected string to match '^=.+'")]));
    }

    #[test]
    fn the_keys_of_an_object_come_in_the_order_of_javascript() {
        let value = json!({ "b": 1, "10": 1, "a": 1, "2": 1, "01": 1 });
        assert_eq!(js_keys(value.as_object().unwrap()), ["2", "10", "b", "a", "01"]);
    }
}
