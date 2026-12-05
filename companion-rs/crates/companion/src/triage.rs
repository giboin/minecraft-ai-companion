// What kind of message a player sent, decided before the model writes its turn: talk, something
// to do now, something more to do afterwards, or a stop. The turn is then held to it by its
// schema, so that a small model cannot start a task on a "thanks" nor drop its work on a question.
// The state says which kinds there are to choose from: an idle bot has nothing to add to nor to stop.
// Measured on scripts/bench-decide.ts: when it is sure, the model is right more often on this one
// question than in the turn it writes, where the same choice hides among many others. When it is
// not, the turn is left as it was: written whole by the model, which then decides as it writes.
use std::fmt;

use serde::{Deserialize, Serialize};
use tasks::schema::{Queue, TurnLimits};
use tokio_util::sync::CancellationToken;

use crate::brain::{ChatTurn, Role};
use crate::decider::{Choice, Decider, Decision};
use crate::js;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MessageKind {
    Talk,
    Order,
    Add,
    Stop,
}

impl MessageKind {
    pub const fn as_str(self) -> &'static str {
        match self {
            MessageKind::Talk => "talk",
            MessageKind::Order => "order",
            MessageKind::Add => "add",
            MessageKind::Stop => "stop",
        }
    }
}

impl fmt::Display for MessageKind {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

/** What a message was taken as; `Unclear` when no kind is likely enough: the turn is not held to any. */
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Reading {
    Talk,
    Order,
    Add,
    Stop,
    Unclear,
}

impl Reading {
    /** The kind the message was read as; `None` when unclear. */
    pub const fn kind(self) -> Option<MessageKind> {
        match self {
            Reading::Talk => Some(MessageKind::Talk),
            Reading::Order => Some(MessageKind::Order),
            Reading::Add => Some(MessageKind::Add),
            Reading::Stop => Some(MessageKind::Stop),
            Reading::Unclear => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self.kind() {
            Some(kind) => kind.as_str(),
            None => "unclear",
        }
    }
}

impl From<MessageKind> for Reading {
    fn from(kind: MessageKind) -> Self {
        match kind {
            MessageKind::Talk => Reading::Talk,
            MessageKind::Order => Reading::Order,
            MessageKind::Add => Reading::Add,
            MessageKind::Stop => Reading::Stop,
        }
    }
}

impl fmt::Display for Reading {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

const fn meaning(kind: MessageKind) -> &'static str {
    match kind {
        MessageKind::Talk => "the player is only talking: a greeting, a question about the companion or what it already knows, a remark, thanks, something about themselves. The companion has nothing to do but answer.",
        MessageKind::Order => "the player wants the companion to do, make or get something now, in place of whatever is in progress, whether they say it as an order, a request or a need: make, fetch, build, dig, go somewhere, come, follow, explore, remember a place... Also a question whose answer has to be looked for in the world: where something lies, what a chest holds. And a rule about what the companion may or may not take or touch, which it keeps to from then on.",
        MessageKind::Add => "the player wants the companion to do, make or get something more, after what is in progress.",
        MessageKind::Stop => "the player wants the companion to stop what is in progress, and asks for nothing else.",
    }
}
const QUESTION: &str = "What kind of message did the player just send to the companion?";

/**
 * Under this the reading holds nothing. High on purpose: a wrong reading costs more than none,
 * a turn held to "talk" cannot do what the player asked for, and the readings the model gets
 * wrong on the bench are those it gives little more than half to (a short order such as
 * "follow me" taken for talk). To be set again from the `decision` records of real sessions.
 */
pub const CONFIDENT: f64 = 0.75;

/** How much of the conversation the question is asked with: what "then", "that" or "yes" refer to. */
const TURNS_READ: usize = 6;
const TURN_LENGTH: usize = 300;

/** The kinds a message can be, given whether tasks are in progress. */
pub fn kinds_offered(working: bool) -> Vec<Choice<MessageKind>> {
    let kinds: &[MessageKind] = if working { &[MessageKind::Talk, MessageKind::Order, MessageKind::Add, MessageKind::Stop] } else { &[MessageKind::Talk, MessageKind::Order] };
    kinds.iter().map(|name| Choice::new(*name, meaning(*name))).collect()
}

/** What a player said, without the name the conversation puts in front of it. */
pub(crate) fn said(content: &str) -> &str {
    js::trim(content.find(':').map_or(content, |colon| &content[colon + 1..]))
}

/**
 * What the question is asked about: the bot's situation, the last exchanges, and the message.
 * `None` when the conversation holds no player message to read.
 */
pub fn message_state(state: &str, turns: &[ChatTurn]) -> Option<String> {
    let last = turns.iter().rposition(|turn| turn.role == Role::User)?;
    let short = |text: &str| if js::length(text) > TURN_LENGTH { format!("{}…", js::head(text, TURN_LENGTH)) } else { text.to_string() };
    let earlier = turns[last.saturating_sub(TURNS_READ)..last].iter().map(|turn| match turn.role {
        Role::User => format!("Earlier, the player said: {}", short(said(&turn.content))),
        Role::Assistant => format!("The companion answered: {}", short(&turn.content)),
        Role::System => format!("SYSTEM: {}", short(&turn.content)),
    });
    let mut lines = vec![state.to_string()];
    lines.extend(earlier);
    lines.push(format!("The player now says: \"{}\"", said(&turns[last].content)));
    Some(lines.join("\n"))
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct MessageRead {
    pub reading: Reading,
    pub decision: Decision<MessageKind>,
}

/** `None` when there is no player message to read. */
pub async fn read_message(decider: &Decider, state: &str, turns: &[ChatTurn], working: bool, signal: Option<&CancellationToken>) -> anyhow::Result<Option<MessageRead>> {
    let Some(about) = message_state(state, turns) else { return Ok(None) };
    let decision = decider.decide(&about, QUESTION, &kinds_offered(working), signal).await?;
    Ok(Some(MessageRead { reading: if decision.confidence >= CONFIDENT { decision.choice.into() } else { Reading::Unclear }, decision }))
}

/** What a turn may do once the message it answers was read; `None` when the reading holds nothing. */
pub fn limits_of(reading: Reading, working: bool) -> Option<TurnLimits> {
    match reading {
        Reading::Unclear => None,
        Reading::Talk => Some(TurnLimits { queue: Some(vec![Queue::Keep]), no_tasks: true, keep_stance: true }),
        Reading::Stop => Some(TurnLimits { queue: Some(vec![Queue::Replace]), no_tasks: true, keep_stance: false }),
        Reading::Add => Some(TurnLimits { queue: Some(vec![Queue::Append]), no_tasks: false, keep_stance: false }),
        // With nothing in progress, doing it now and doing it next are the same thing.
        Reading::Order => Some(TurnLimits { queue: Some(if working { vec![Queue::Replace] } else { vec![Queue::Replace, Queue::Append] }), no_tasks: false, keep_stance: false }),
    }
}

const fn short_of(kind: MessageKind) -> &'static str {
    match kind {
        MessageKind::Talk => "they are only talking",
        MessageKind::Order => "they want something done now",
        MessageKind::Add => "they want something more done after what you are doing",
        MessageKind::Stop => "they want you to stop what you are doing",
    }
}

/** What the model is told of a reading its turn is held to, for its reply to fit. */
pub fn reading_line(reading: MessageKind) -> String {
    format!("The player's last message was read this way: {}.", short_of(reading))
}

#[cfg(test)]
mod tests {
    use super::*;

    // Not in the TypeScript tests: the cut of a long turn counts as JavaScript counts.
    #[test]
    fn a_long_turn_is_cut_at_three_hundred_utf16_units() {
        let long = "é".repeat(301);
        let state = message_state("S", &[ChatTurn::new(Role::Assistant, long.clone()), ChatTurn::new(Role::User, "louis:  ça va ? ")]).unwrap();
        assert_eq!(state, format!("S\nThe companion answered: {}…\nThe player now says: \"ça va ?\"", "é".repeat(300)));
        let exact = "é".repeat(300);
        assert!(message_state("S", &[ChatTurn::new(Role::Assistant, exact.clone()), ChatTurn::new(Role::User, "x")]).unwrap().contains(&format!("{exact}\n")));
    }
}
