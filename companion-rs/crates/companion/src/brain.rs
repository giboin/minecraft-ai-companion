use std::rc::Rc;

use anyhow::anyhow;
use async_trait::async_trait;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tasks::schema::{parse_as, Facts, Turn, FACTS_SCHEMA, TURN_SCHEMA};
use tokio_util::sync::CancellationToken;

use crate::js;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    User,
    Assistant,
    System,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChatTurn {
    pub role: Role,
    pub content: String,
}

impl ChatTurn {
    pub fn new(role: Role, content: impl Into<String>) -> Self {
        ChatTurn { role, content: content.into() }
    }
}

/** One token the answer may start with, and how likely the model finds it (natural logarithm). */
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TokenLogprob {
    pub token: String,
    pub logprob: f64,
}

/**
 * A model of the model server. `send_structured` is the schema-constrained, streaming, abortable
 * call. `first_token` gives the tokens the answer may start with, likeliest first: what a closed
 * question is read from (decider.rs).
 *
 * The two are optional in the TypeScript (`sendStructured?`, `firstToken?`). Here a model says
 * which it has with `can_structure` and `reads_first_token`, and whoever calls asks first: a
 * model that answers `false` is never called for it, and the method it did not write fails.
 */
#[async_trait(?Send)]
pub trait ChatModel {
    async fn send_request(&self, turns: &[ChatTurn], system: &str) -> anyhow::Result<String>;

    /** Whether `send_structured` is there to be called. */
    fn can_structure(&self) -> bool {
        false
    }

    async fn send_structured(&self, _turns: &[ChatTurn], _system: &str, _schema: &Value, _signal: Option<&CancellationToken>) -> anyhow::Result<String> {
        Err(anyhow!("this model has no structured call"))
    }

    /** Whether `first_token` is there to be called. */
    fn reads_first_token(&self) -> bool {
        false
    }

    async fn first_token(&self, _system: &str, _user: &str, _signal: Option<&CancellationToken>) -> anyhow::Result<Vec<TokenLogprob>> {
        Err(anyhow!("the first token of this model cannot be read"))
    }
}

/** What is told of a call once it is answered: the system prompt, the conversation sent, the answer. */
pub type BrainLog = Box<dyn Fn(&str, &[ChatTurn], &str)>;

pub struct BrainOptions {
    pub model: Rc<dyn ChatModel>,
    pub name: String,
    /** The `companion` prompt template of the profile. */
    pub template: String,
    pub persona: String,
    /** The turn schema for the patterns the bot knows; the plain one when left out. */
    pub turn_schema: Option<Value>,
    pub log: Option<BrainLog>,
}

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ThinkInput {
    /** Conversation so far, oldest first. */
    pub turns: Vec<ChatTurn>,
    /** Summary of older conversation. */
    pub summary: String,
    pub facts: Vec<String>,
    pub places: Vec<String>,
    /** One line per pattern the bot was taught. */
    pub patterns: Vec<String>,
    /** Example exchanges that call a pattern, one per line pair. */
    pub pattern_examples: Vec<String>,
    /** Volatile state, placed last so the stable part of the prompt stays cached. */
    pub state: String,
}

/** What a call of the brain fails with. */
#[derive(Debug, thiserror::Error)]
pub enum BrainError {
    /** The `AbortedError` of the TypeScript: the call was given up, nothing is wrong. */
    #[error("aborted")]
    Aborted,
    /** The model answered twice with something that does not fit the schema. */
    #[error("The model did not produce a valid answer: {0}")]
    Invalid(String),
    /** The model server failed. */
    #[error(transparent)]
    Model(#[from] anyhow::Error),
}

impl BrainError {
    pub fn is_aborted(&self) -> bool {
        matches!(self, BrainError::Aborted)
    }
}

fn list(values: &[String], none: &str) -> String {
    if values.is_empty() {
        none.to_string()
    } else {
        values.join("; ")
    }
}

fn aborted(signal: Option<&CancellationToken>) -> bool {
    signal.is_some_and(CancellationToken::is_cancelled)
}

/** The only component that talks to the LLM: one structured answer per call. */
pub struct Brain {
    options: BrainOptions,
}

impl Brain {
    pub fn new(options: BrainOptions) -> Self {
        Brain { options }
    }

    /** Stable first, volatile last: an inference server reuses its cache for the unchanged prefix. */
    fn system(&self, input: &ThinkInput) -> String {
        let examples: String = input.pattern_examples.iter().map(|line| format!("\n{line}")).collect();
        let patterns = if input.patterns.is_empty() { "none yet".to_string() } else { input.patterns.iter().map(|line| format!("\n- {line}")).collect() };
        let mut out = self.options.template.clone();
        for (mark, value) in [
            ("$NAME", self.options.name.as_str()),
            ("$PERSONA", self.options.persona.as_str()),
            ("$FACTS", list(&input.facts, "nothing yet").as_str()),
            ("$PLACES", list(&input.places, "none yet").as_str()),
            ("$PATTERN_EXAMPLES", examples.as_str()),
            ("$PATTERNS", patterns.as_str()),
            ("$SUMMARY", if input.summary.is_empty() { "nothing yet" } else { input.summary.as_str() }),
        ] {
            out = js::replace_all(&out, mark, value);
        }
        out
    }

    /// `wider`: what the answer is read as when it does not fit `schema`: a model not held to it wrote the usual turn.
    async fn ask<T: DeserializeOwned>(&self, schema: &Value, system: &str, turns: &[ChatTurn], signal: Option<&CancellationToken>, wider: Option<&Value>) -> Result<T, BrainError> {
        let BrainOptions { model, log, .. } = &self.options;
        let mut conversation: Vec<ChatTurn> = turns.to_vec();
        let mut last_error = String::new();
        for _attempt in 0..2 {
            if aborted(signal) {
                return Err(BrainError::Aborted);
            }
            let sent = if model.can_structure() {
                model.send_structured(&conversation, system, schema, signal).await
            } else {
                // Unconstrained model: describe the schema and hope, the parser below checks.
                model.send_request(&conversation, &format!("{system}\n\nAnswer with one JSON object and nothing else, matching this JSON schema:\n{schema}")).await
            };
            if aborted(signal) {
                return Err(BrainError::Aborted);
            }
            let answer = sent?;
            if let Some(log) = log {
                log(system, &conversation, &answer);
            }
            let error = match parse_as::<T>(schema, &answer) {
                Ok(value) => return Ok(value),
                Err(error) => error,
            };
            // Left to whoever applies the turn, who holds the same line: asking again would only cost a call.
            if let Some(Ok(value)) = wider.map(|wider| parse_as::<T>(wider, &answer)) {
                return Ok(value);
            }
            conversation.push(ChatTurn::new(Role::Assistant, answer));
            conversation.push(ChatTurn::new(Role::System, format!("Your answer was rejected ({error}). Answer again with one valid JSON object.")));
            last_error = error;
        }
        Err(BrainError::Invalid(last_error))
    }

    /** The turn the model writes when nothing narrows it. */
    pub fn turn_schema(&self) -> &Value {
        self.options.turn_schema.as_ref().unwrap_or(&TURN_SCHEMA)
    }

    /**
     * `schema`: a narrower turn than the usual one, for a call that may do less (the report of
     * tasks done, a message read as talk). `loose` (true in the TypeScript when left out): a model
     * not held to it may answer with the usual turn, for whoever applies it to hold the same line;
     * without it, it is asked again.
     */
    pub async fn think(&self, input: &ThinkInput, signal: Option<&CancellationToken>, schema: Option<&Value>, loose: bool) -> Result<Turn, BrainError> {
        let mut turns = input.turns.clone();
        turns.push(ChatTurn::new(Role::System, input.state.clone()));
        let usual = self.turn_schema();
        self.ask(schema.unwrap_or(usual), &self.system(input), &turns, signal, if schema.is_some() && loose { Some(usual) } else { None }).await
    }

    /** Merge a long list of facts about a player into a shorter one. */
    pub async fn consolidate(&self, player: &str, facts: &[String], target: usize) -> Result<Vec<String>, BrainError> {
        let system = format!(
            "You maintain the memory of {}, a Minecraft companion. Merge the facts below about the player {player} into at most {target} short facts. Keep names, preferences and anything the player asked to remember; drop duplicates and anything that is no longer true.",
            self.options.name
        );
        let content = facts.iter().map(|fact| format!("- {fact}")).collect::<Vec<_>>().join("\n");
        let mut answer: Facts = self.ask(&FACTS_SCHEMA, &system, &[ChatTurn::new(Role::User, content)], None, None).await?;
        answer.facts.truncate(target);
        Ok(answer.facts)
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use tasks::schema::{narrow_turn, Queue, TurnLimits};

    use super::*;

    /// A model that answers what it is given, in order, and keeps what it was sent.
    struct Scripted {
        answers: RefCell<Vec<&'static str>>,
        structured: bool,
        systems: RefCell<Vec<String>>,
        conversations: RefCell<Vec<Vec<ChatTurn>>>,
    }

    impl Scripted {
        fn new(structured: bool, answers: &[&'static str]) -> Rc<Self> {
            Rc::new(Scripted { answers: RefCell::new(answers.iter().rev().copied().collect()), structured, systems: RefCell::default(), conversations: RefCell::default() })
        }

        fn next(&self, turns: &[ChatTurn], system: &str) -> anyhow::Result<String> {
            self.systems.borrow_mut().push(system.to_string());
            self.conversations.borrow_mut().push(turns.to_vec());
            self.answers.borrow_mut().pop().map(str::to_string).ok_or_else(|| anyhow!("nothing left to answer"))
        }
    }

    #[async_trait(?Send)]
    impl ChatModel for Scripted {
        async fn send_request(&self, turns: &[ChatTurn], system: &str) -> anyhow::Result<String> {
            self.next(turns, system)
        }
        fn can_structure(&self) -> bool {
            self.structured
        }
        async fn send_structured(&self, turns: &[ChatTurn], system: &str, _schema: &Value, _signal: Option<&CancellationToken>) -> anyhow::Result<String> {
            self.next(turns, system)
        }
    }

    fn brain(model: Rc<Scripted>) -> Brain {
        Brain::new(BrainOptions {
            model,
            name: "Andy".to_string(),
            template: "I am $NAME, $PERSONA. Facts: $FACTS. Places: $PLACES. Patterns: $PATTERNS\nExamples:$PATTERN_EXAMPLES\nBefore: $SUMMARY".to_string(),
            persona: "a friend".to_string(),
            turn_schema: None,
            log: None,
        })
    }

    const TALK: &str = r#"{"queue":"keep","tasks":[],"stance":"keep","remember":[],"reply":"Hello."}"#;
    const COME: &str = r#"{"queue":"replace","tasks":[{"type":"come"}],"stance":"keep","remember":[],"reply":"Coming."}"#;

    fn input() -> ThinkInput {
        ThinkInput { turns: vec![ChatTurn::new(Role::User, "louis: hello")], state: "[STATE] day.".to_string(), ..ThinkInput::default() }
    }

    #[tokio::test]
    async fn the_prompt_is_the_template_filled_in_and_the_state_comes_last() {
        let model = Scripted::new(true, &[TALK]);
        let brain = brain(model.clone());
        let turn = brain.think(&ThinkInput { facts: vec!["likes cows".to_string(), "is French".to_string()], patterns: vec!["pen: a pen".to_string()], ..input() }, None, None, true).await.expect("answered");
        assert_eq!(turn.reply, "Hello.");
        assert_eq!(model.systems.borrow()[0], "I am Andy, a friend. Facts: likes cows; is French. Places: none yet. Patterns: \n- pen: a pen\nExamples:\nBefore: nothing yet");
        let sent = &model.conversations.borrow()[0];
        assert_eq!(sent.last(), Some(&ChatTurn::new(Role::System, "[STATE] day.")));
    }

    #[tokio::test]
    async fn an_answer_that_does_not_fit_is_asked_again_once_then_given_up() {
        let model = Scripted::new(true, &["nope", TALK]);
        assert_eq!(brain(model.clone()).think(&input(), None, None, true).await.expect("answered").reply, "Hello.");
        let second = model.conversations.borrow()[1].clone();
        assert_eq!(second[second.len() - 2], ChatTurn::new(Role::Assistant, "nope"));
        assert_eq!(second[second.len() - 1], ChatTurn::new(Role::System, "Your answer was rejected (the answer is not a JSON object). Answer again with one valid JSON object."));

        let model = Scripted::new(true, &["nope", "nope"]);
        let failed = brain(model).think(&input(), None, None, true).await.expect_err("given up");
        assert_eq!(failed.to_string(), "The model did not produce a valid answer: the answer is not a JSON object");
    }

    #[tokio::test]
    async fn a_narrower_turn_takes_the_usual_one_only_when_loose() {
        let narrow = narrow_turn(&TURN_SCHEMA, &TurnLimits { queue: Some(vec![Queue::Keep]), no_tasks: true, keep_stance: true });
        let model = Scripted::new(true, &[COME]);
        let turn = brain(model).think(&input(), None, Some(&narrow), true).await.expect("read as the usual turn");
        assert_eq!(turn.tasks.len(), 1);
        let model = Scripted::new(true, &[COME, TALK]);
        let turn = brain(model.clone()).think(&input(), None, Some(&narrow), false).await.expect("asked again");
        assert_eq!(turn.reply, "Hello.");
        assert_eq!(model.conversations.borrow().len(), 2);
    }

    #[tokio::test]
    async fn a_model_that_cannot_be_held_to_a_schema_is_shown_it() {
        let model = Scripted::new(false, &[r#"{"facts":["a","b","c"]}"#]);
        let facts = brain(model.clone()).consolidate("louis", &["a".to_string(), "b".to_string()], 2).await.expect("answered");
        assert_eq!(facts, ["a", "b"]);
        assert!(model.systems.borrow()[0].ends_with(&format!("\n\nAnswer with one JSON object and nothing else, matching this JSON schema:\n{}", *FACTS_SCHEMA)));
        assert_eq!(model.conversations.borrow()[0], [ChatTurn::new(Role::User, "- a\n- b")]);
    }

    #[tokio::test]
    async fn a_call_given_up_is_told_apart_from_a_failure() {
        let signal = CancellationToken::new();
        signal.cancel();
        let failed = brain(Scripted::new(true, &[TALK])).think(&input(), Some(&signal), None, true).await.expect_err("aborted");
        assert!(failed.is_aborted());
        let failed = brain(Scripted::new(true, &[])).think(&input(), None, None, true).await.expect_err("the model failed");
        assert!(!failed.is_aborted());
    }
}
