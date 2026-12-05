// Everything the companion does, for tools that watch it from outside (scripts/ask.ts): the type
// `ObserverEvent` of companion.ts. It is written to bots/<name>/events.jsonl and sent to live
// clients, so it is the same JSON object as in TypeScript: a `type`, then the fields of that kind.
use indexmap::IndexMap;
use serde::{Deserialize, Serialize};
use tasks::schema::Turn;
use vocab::ExecutorEvent;

/** What made the model write a turn: a player's message, or a report of the engine. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum TurnTrigger {
    Player,
    Report,
}

impl TurnTrigger {
    pub const fn as_str(self) -> &'static str {
        match self {
            TurnTrigger::Player => "player",
            TurnTrigger::Report => "report",
        }
    }
}

impl std::fmt::Display for TurnTrigger {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/**
 * `ExecutorEvent | { type: 'turn', ... } | ...`. The events of the engine are one variant here,
 * written without a wrapper: the JSON of an `Executor(event)` is the JSON of the event.
 *
 * A fraction that happens to be whole (a `confidence` of 1) is written "1.0" by `serde_json` and
 * "1" by JavaScript: the same number to whoever reads it. `monitor::journal::to_json` writes it
 * as JavaScript does, and is what the journal and the live clients are sent.
 */
// An event is made once and handed on by reference: the union stays flat, to be matched as it is written.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum ObserverEvent {
    /** `took`: milliseconds the model spent writing the turn, the reading of the message apart (see `decision`). */
    Turn { trigger: TurnTrigger, turn: Turn, took: i64 },
    Rejected { errors: Vec<String> },
    /** What a player's message was read as before the turn was written; `unclear` when the turn was held to nothing. */
    Decision { reading: String, confidence: f64, probabilities: IndexMap<String, f64>, took: i64 },
    /**
     * Whether a message needed the wiki (`probability`, against the threshold of reference.rs) and,
     * when it did, what was read: the page, what was wanted of it, and how much of it went to the prompt.
     */
    Wiki {
        probability: f64,
        looked: bool,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        page: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        about: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        sections: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        cached: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        chars: Option<i64>,
        took: i64,
    },
    /** The wiki could not be asked or answered: the turn went on without it. */
    WikiFailed { error: String },
    Said { text: String },
    /** The LLM call threw (server down, timeout, answer that is not JSON). */
    LlmFailed { error: String },
    /** Nothing left to do or to say: no LLM call pending, queue empty, everything reported. */
    Settled,
    /** What the engine reports, as it is. */
    #[serde(untagged)]
    Executor(ExecutorEvent),
}

impl From<ExecutorEvent> for ObserverEvent {
    fn from(event: ExecutorEvent) -> Self {
        ObserverEvent::Executor(event)
    }
}

impl ObserverEvent {
    /** The `type` of the event, as it is written. */
    pub fn kind(&self) -> &'static str {
        match self {
            ObserverEvent::Turn { .. } => "turn",
            ObserverEvent::Rejected { .. } => "rejected",
            ObserverEvent::Decision { .. } => "decision",
            ObserverEvent::Wiki { .. } => "wiki",
            ObserverEvent::WikiFailed { .. } => "wiki_failed",
            ObserverEvent::Said { .. } => "said",
            ObserverEvent::LlmFailed { .. } => "llm_failed",
            ObserverEvent::Settled => "settled",
            ObserverEvent::Executor(event) => match event {
                ExecutorEvent::Located { .. } => "located",
                ExecutorEvent::Heading { .. } => "heading",
                ExecutorEvent::ChestOpened { .. } => "chest_opened",
                ExecutorEvent::TaskStarted { .. } => "task_started",
                ExecutorEvent::StepStarted { .. } => "step_started",
                ExecutorEvent::Plan { .. } => "plan",
                ExecutorEvent::Progress { .. } => "progress",
                ExecutorEvent::Exploring { .. } => "exploring",
                ExecutorEvent::Digging { .. } => "digging",
                ExecutorEvent::Building { .. } => "building",
                ExecutorEvent::Lighting { .. } => "lighting",
                ExecutorEvent::Filling { .. } => "filling",
                ExecutorEvent::Sheltering { .. } => "sheltering",
                ExecutorEvent::Withdrawing { .. } => "withdrawing",
                ExecutorEvent::Interrupted { .. } => "interrupted",
                ExecutorEvent::Resumed => "resumed",
                ExecutorEvent::TaskFinished { .. } => "task_finished",
                ExecutorEvent::QueueEmpty => "queue_empty",
            },
        }
    }
}

// The TypeScript has no test of a type: these hold that an event is the JSON object the Node
// bot writes (`JSON.stringify` of the same object, key for key), and is read back from it.
#[cfg(test)]
mod tests {
    use serde_json::json;
    use tasks::schema::{Queue, Stance};
    use vocab::{ObtainTask, StepInfo, StepKind, Task};

    use super::*;
    use crate::monitor::journal::to_json;

    fn round_trip(event: ObserverEvent, written: &str) {
        assert_eq!(to_json(&event), written);
        assert_eq!(serde_json::from_str::<ObserverEvent>(written).unwrap(), event);
    }

    #[test]
    fn an_event_is_written_as_the_object_javascript_writes() {
        round_trip(ObserverEvent::Settled, r#"{"type":"settled"}"#);
        round_trip(ObserverEvent::Said { text: "Voilà, c'est prêt.".to_string() }, r#"{"type":"said","text":"Voilà, c'est prêt."}"#);
        round_trip(ObserverEvent::Rejected { errors: vec!["no such item".to_string()] }, r#"{"type":"rejected","errors":["no such item"]}"#);
        round_trip(ObserverEvent::LlmFailed { error: "ECONNREFUSED".to_string() }, r#"{"type":"llm_failed","error":"ECONNREFUSED"}"#);
        round_trip(ObserverEvent::WikiFailed { error: "timeout".to_string() }, r#"{"type":"wiki_failed","error":"timeout"}"#);
        round_trip(
            ObserverEvent::Decision { reading: "order".to_string(), confidence: 1.0, probabilities: IndexMap::from([("talk".to_string(), 0.0), ("order".to_string(), 1.0)]), took: 120 },
            r#"{"type":"decision","reading":"order","confidence":1,"probabilities":{"talk":0,"order":1},"took":120}"#,
        );
        round_trip(ObserverEvent::Wiki { probability: 0.25, looked: false, page: None, about: None, sections: None, cached: None, chars: None, took: 80 }, r#"{"type":"wiki","probability":0.25,"looked":false,"took":80}"#);
        round_trip(
            ObserverEvent::Wiki { probability: 0.9, looked: true, page: Some("Brewing".to_string()), about: Some("potion".to_string()), sections: Some(vec!["Recipes".to_string()]), cached: Some(true), chars: Some(900), took: 80 },
            r#"{"type":"wiki","probability":0.9,"looked":true,"page":"Brewing","about":"potion","sections":["Recipes"],"cached":true,"chars":900,"took":80}"#,
        );
        let turn = Turn { queue: Queue::Keep, tasks: vec![], stance: Stance::Keep, remember: vec![], reply: "ok".to_string() };
        round_trip(ObserverEvent::Turn { trigger: TurnTrigger::Player, turn, took: 900 }, r#"{"type":"turn","trigger":"player","turn":{"queue":"keep","tasks":[],"stance":"keep","remember":[],"reply":"ok"},"took":900}"#);
    }

    #[test]
    fn an_event_of_the_engine_is_written_without_a_wrapper() {
        round_trip(ExecutorEvent::QueueEmpty.into(), r#"{"type":"queue_empty"}"#);
        round_trip(ExecutorEvent::Interrupted { why: None }.into(), r#"{"type":"interrupted"}"#);
        round_trip(ExecutorEvent::Exploring { search_for: vec!["oak_log".to_string()] }.into(), r#"{"type":"exploring","searchFor":["oak_log"]}"#);
        round_trip(ExecutorEvent::StepStarted { step: StepInfo { kind: StepKind::Mine, item: "raw_iron".to_string(), count: 2 } }.into(), r#"{"type":"step_started","step":{"kind":"mine","item":"raw_iron","count":2}}"#);
        let task: Task = ObtainTask { items: vec!["oak_log".to_string()], count: 4, trees: None, felled: None, stumps: None }.into();
        let started = ObserverEvent::from(ExecutorEvent::TaskStarted { task });
        round_trip(started.clone(), r#"{"type":"task_started","task":{"type":"obtain","items":["oak_log"],"count":4}}"#);
        assert_eq!(started.kind(), "task_started");
        assert_eq!(ObserverEvent::Settled.kind(), "settled");
        // What is no event of either kind is refused, not taken for one.
        assert!(serde_json::from_value::<ObserverEvent>(json!({ "type": "brick", "brick": "break" })).is_err());
    }
}
