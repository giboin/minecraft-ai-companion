// What the hands and the bricks did, told to whoever watches the bot (the monitor). The
// bricks report to their caller whether they did their one thing; this is the same report,
// sent sideways so that a failure deep down shows up even when the caller swallows it.
//
// Only the type is here: the hands and the bricks are TypeScript (src/companion/bricks/trace.ts
// does the tracing), and what they tell arrives from the body as the JSON this reads.
use serde::{Deserialize, Serialize};

/** The kind of an act of the hands (`Act['kind']` of hands.ts). */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ActKind {
    Dig,
    /** Put the held item down against a face of a block. */
    Place,
    /** Click a block: a door, a lever, a chest, or the held item applied to it. */
    Activate,
    /** Use the held item on nothing in particular: eat, empty a bucket, draw a bow. */
    Use,
    Attack,
    /** Click a creature, with or without something in hand. */
    UseOn,
}

impl ActKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            ActKind::Dig => "dig",
            ActKind::Place => "place",
            ActKind::Activate => "activate",
            ActKind::Use => "use",
            ActKind::Attack => "attack",
            ActKind::UseOn => "use_on",
        }
    }
}

impl std::fmt::Display for ActKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum Trace {
    /** One brick, with what it was given (cells, items, creatures) in short. */
    Brick {
        brick: String,
        target: String,
        ok: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        why: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
        took: i64,
    },
    /** An act a rule of caution did not let through. */
    Refused { rule: String, act: ActKind, at: String, holding: String, reason: String },
    /** A rule that threw while following up an act: a bug in the rule, not a refusal. */
    RuleFailed { rule: String, act: ActKind, error: String },
    /** A block put down, whoever asked for it (a brick, the path-finder bridging, an old skill). */
    Placed { item: String, at: String, was: String, by: String },
    /** A block broken, whoever asked for it, and what was held for it: a tool worn for nothing shows up here. */
    Dug { block: String, at: String, holding: String },
    /** A fireball in flight at the bot was struck, towards what shot it: how far it was, and where that is. */
    Deflect { ball: String, distance: f64, at: String },
    /** A shooter died, that many ticks after a ball was sent back at it. */
    Kill { shooter: String, after: i64 },
    /** What became of a fireball that came near: how close it was predicted to get, the blows it took, and the health the bot lost while it was around. */
    Ball { ball: String, closest: f64, blows: i64, lost: f64 },
    /** The shield was raised against a ball or an arrow flying at the bot. */
    Shield { missile: String, distance: f64 },
    /** A walk handed to the path-finder, by a brick or by anything else. */
    Path {
        goal: String,
        ok: bool,
        took: i64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
}

impl Trace {
    /** The `type` of the trace, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            Trace::Brick { .. } => "brick",
            Trace::Refused { .. } => "refused",
            Trace::RuleFailed { .. } => "rule_failed",
            Trace::Placed { .. } => "placed",
            Trace::Dug { .. } => "dug",
            Trace::Deflect { .. } => "deflect",
            Trace::Kill { .. } => "kill",
            Trace::Ball { .. } => "ball",
            Trace::Shield { .. } => "shield",
            Trace::Path { .. } => "path",
        }
    }
}

// The TypeScript has no test of the type: these hold that a trace is read from the JSON the
// Node side writes (`JSON.stringify` of the objects of trace.ts), and written back the same.
#[cfg(test)]
mod tests {
    use super::*;
    use crate::monitor::journal::to_json;

    #[test]
    fn a_trace_is_read_from_what_the_bricks_write_and_written_back_the_same() {
        for written in [
            r#"{"type":"brick","brick":"break","target":"1,2,3","ok":true,"took":12}"#,
            r#"{"type":"brick","brick":"break","target":"-1,2,3","ok":false,"why":"no_target","detail":"air","took":5}"#,
            r#"{"type":"refused","rule":"footing","act":"dig","at":"1,63,0","holding":"stone_pickaxe","reason":"I am standing on that stone"}"#,
            r#"{"type":"rule_failed","rule":"flood","act":"use_on","error":"boom"}"#,
            r#"{"type":"placed","item":"cobblestone","at":"1,64,0","was":"air","by":"brick"}"#,
            r#"{"type":"dug","block":"stone","at":"1,63,0","holding":"stone_pickaxe"}"#,
            r#"{"type":"deflect","ball":"fireball","distance":3.4,"at":"ghast@1,70,2"}"#,
            r#"{"type":"kill","shooter":"ghast","after":42}"#,
            r#"{"type":"ball","ball":"fireball","closest":1.5,"blows":2,"lost":0}"#,
            r#"{"type":"shield","missile":"arrow","distance":6}"#,
            r#"{"type":"path","goal":"GoalNear 1,2,3","ok":false,"took":5,"error":"No path"}"#,
            r#"{"type":"path","goal":"GoalNear 1,2,3","ok":true,"took":5}"#,
        ] {
            let trace: Trace = serde_json::from_str(written).unwrap();
            assert_eq!(to_json(&trace), written);
            assert!(written.contains(&format!(r#""type":"{}""#, trace.kind())));
        }
    }
}
