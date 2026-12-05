// A closed question put to the model: a state, a question, a few options, and back comes the
// option chosen with a probability for each. One token is read, none is written: the model is
// used as a decision function, the way "System One" models are served (DECISION_MODELS.md).
// What the options are is the caller's business: here is only the asking and the reading.
use std::cmp::Ordering;
use std::fmt::Display;
use std::hash::Hash;
use std::rc::Rc;
use std::time::Instant;

use anyhow::bail;
use indexmap::IndexMap;
use serde::Serialize;
use tokio_util::sync::CancellationToken;

use crate::brain::{ChatModel, TokenLogprob};

/** One option of a closed question (the `Option` of the TypeScript, a name Rust has taken). */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Choice<Name> {
    pub name: Name,
    /** What choosing it means, in one line: the model reads it beside the name. */
    pub meaning: String,
}

impl<Name> Choice<Name> {
    pub fn new(name: Name, meaning: impl Into<String>) -> Self {
        Choice { name, meaning: meaning.into() }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Decision<Name: Hash + Eq> {
    pub choice: Name,
    /** The probability given to the choice, between 0 and 1. */
    pub confidence: f64,
    /** One per option, in the order they were offered. */
    pub probabilities: IndexMap<Name, f64>,
    /** The option that came second, and would have been the choice had the first not been there. */
    pub second: Name,
    /** Milliseconds. */
    pub took: i64,
}

// The layout decision models are trained on; a general model reads it just as well.
const SYSTEM: &str = "You are a decision function. Answer with the single letter of the best option and nothing else.";
const LABELS: &str = "ABCDEFGHIJKLMNOPQRST";
/** As many options as the servers send probabilities back for. */
pub const MAX_OPTIONS: usize = LABELS.len();

fn label(index: usize) -> Option<&'static str> {
    LABELS.get(index..index + 1)
}

/** The question as the model reads it: the state first, then the options under a letter each. */
pub fn closed_question<Name: Display>(state: &str, question: &str, options: &[Choice<Name>]) -> String {
    let mut lines = vec!["STATE:".to_string(), state.to_string(), String::new(), format!("QUESTION: {question}"), String::new(), "OPTIONS:".to_string()];
    lines.extend(options.iter().enumerate().map(|(index, option)| format!("{}. {}: {}", label(index).unwrap_or("undefined"), option.name, option.meaning)));
    lines.push(String::new());
    lines.push("Answer with the label of one option and nothing else.".to_string());
    lines.join("\n")
}

/** `Math.min` and `Math.max`: a number that is none makes the answer none. */
fn fold(values: impl Iterator<Item = f64>, start: f64, pick: fn(f64, f64) -> f64) -> f64 {
    values.fold(start, |so_far, value| if so_far.is_nan() || value.is_nan() { f64::NAN } else { pick(so_far, value) })
}

/**
 * The probability of each of `count` options from the first tokens the model may answer with.
 * Only the letters count, and they share the whole: what the model would have said instead of
 * a letter is no option. A letter the server did not send back is no likelier than the least
 * likely token it did send.
 */
pub fn option_probabilities(tokens: &[TokenLogprob], count: usize) -> Vec<f64> {
    let mut seen: IndexMap<&str, f64> = IndexMap::new();
    for TokenLogprob { token, logprob } in tokens {
        seen.entry(token.as_str()).or_insert(*logprob);
    }
    let floor = fold(seen.values().copied(), f64::INFINITY, f64::min);
    let logits: Vec<f64> = (0..count).map(|index| label(index).and_then(|letter| seen.get(letter).copied()).unwrap_or(floor)).collect();
    let highest = fold(logits.iter().copied(), f64::NEG_INFINITY, f64::max);
    let weights: Vec<f64> = logits.iter().map(|logit| (logit - highest).exp()).collect();
    let total: f64 = weights.iter().sum();
    weights.iter().map(|weight| weight / total).collect()
}

pub struct Decider {
    model: Rc<dyn ChatModel>,
}

impl Decider {
    /** `Decider.for(model)`: `None` for a model whose first token cannot be read: the companion then does without. */
    pub fn for_model(model: Rc<dyn ChatModel>) -> Option<Decider> {
        model.reads_first_token().then_some(Decider { model })
    }

    /**
     * Asked twice, the options in both orders, and the two answers averaged: a small model leans
     * towards the first or the last letter, and an answer that follows the order rather than the
     * state comes out as a low confidence instead of a wrong choice.
     */
    pub async fn decide<Name: Clone + Eq + Hash + Display>(&self, state: &str, question: &str, options: &[Choice<Name>], signal: Option<&CancellationToken>) -> anyhow::Result<Decision<Name>> {
        if options.len() < 2 || options.len() > MAX_OPTIONS {
            bail!("A closed question takes 2 to {MAX_OPTIONS} options, not {}.", options.len());
        }
        let started = Instant::now();
        let backwards: Vec<Choice<Name>> = options.iter().rev().cloned().collect();
        let read = |order: &[Choice<Name>]| {
            let asked = closed_question(state, question, order);
            let count = order.len();
            async move { anyhow::Ok(option_probabilities(&self.model.first_token(SYSTEM, &asked, signal).await?, count)) }
        };
        let (forth, back) = futures::try_join!(read(options), read(&backwards))?;
        let probabilities: IndexMap<Name, f64> = options.iter().enumerate().map(|(index, option)| (option.name.clone(), (forth[index] + back[options.len() - 1 - index]) / 2.0)).collect();
        let mut ranked: Vec<&Name> = options.iter().map(|option| &option.name).collect();
        // A stable sort, as in JavaScript: of two options as likely, the first offered comes first.
        ranked.sort_by(|a, b| probabilities[*b].partial_cmp(&probabilities[*a]).unwrap_or(Ordering::Equal));
        Ok(Decision { choice: ranked[0].clone(), confidence: probabilities[ranked[0]], second: ranked[1].clone(), took: started.elapsed().as_millis() as i64, probabilities })
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;
    use regex::Regex;

    use super::*;
    use crate::brain::{ChatTurn, Role};
    use crate::triage::{kinds_offered, limits_of, message_state, reading_line, MessageKind, Reading};
    use tasks::schema::{Queue, TurnLimits};

    fn options() -> Vec<Choice<&'static str>> {
        vec![Choice::new("yes", "it is so"), Choice::new("no", "it is not"), Choice::new("maybe", "nobody knows")]
    }

    /// A model that only has a first token, worked out from the question by `first`.
    struct FirstToken<F: Fn(&str) -> Vec<TokenLogprob>> {
        first: F,
    }

    #[async_trait(?Send)]
    impl<F: Fn(&str) -> Vec<TokenLogprob>> ChatModel for FirstToken<F> {
        async fn send_request(&self, _turns: &[ChatTurn], _system: &str) -> anyhow::Result<String> {
            bail!("not used")
        }
        fn reads_first_token(&self) -> bool {
            true
        }
        async fn first_token(&self, _system: &str, user: &str, _signal: Option<&CancellationToken>) -> anyhow::Result<Vec<TokenLogprob>> {
            Ok((self.first)(user))
        }
    }

    fn model<F: Fn(&str) -> Vec<TokenLogprob> + 'static>(first: F) -> Rc<dyn ChatModel> {
        Rc::new(FirstToken { first })
    }

    fn token(token: &str, probability: f64) -> TokenLogprob {
        TokenLogprob { token: token.to_string(), logprob: probability.ln() }
    }

    /// The letter an option was listed under in a question.
    fn letter_of(question: &str, name: &str) -> String {
        Regex::new(&format!(r"(?m)^([A-Z])\. {name}:")).unwrap().captures(question).unwrap()[1].to_string()
    }

    #[test]
    fn the_options_share_the_whole_between_their_letters_whatever_else_the_model_would_have_said() {
        let tokens = [token("A", 0.6), token("Sure", 0.2), token("B", 0.2)];
        let two = option_probabilities(&tokens, 2);
        assert!((two[0] - 0.75).abs() < 1e-9 && (two[1] - 0.25).abs() < 1e-9);
        // A letter the server did not send back counts as the least likely token it sent.
        let three = option_probabilities(&tokens, 3);
        assert!((three[2] - 0.2).abs() < 1e-9);
    }

    #[tokio::test]
    async fn a_model_that_knows_answers_the_same_in_both_orders_and_is_believed() {
        let knows = model(|user| vec![token(&letter_of(user, "no"), 0.9), token(&letter_of(user, "yes"), 0.07), token(&letter_of(user, "maybe"), 0.03)]);
        let decision = Decider::for_model(knows).unwrap().decide("the sky is green", "Is it so?", &options(), None).await.unwrap();
        assert_eq!(decision.choice, "no");
        assert_eq!(decision.second, "yes");
        assert!((decision.confidence - 0.9).abs() < 1e-9);
    }

    #[tokio::test]
    async fn a_model_that_follows_the_order_of_the_options_comes_out_unsure_not_wrong() {
        let first_letter = model(|_| vec![token("A", 0.9), token("B", 0.05), token("C", 0.05)]);
        let decision = Decider::for_model(first_letter).unwrap().decide("anything", "Is it so?", &options(), None).await.unwrap();
        assert!(decision.confidence < 0.5, "confidence {}", decision.confidence);
        assert!((decision.probabilities["yes"] - decision.probabilities["maybe"]).abs() < 1e-9);
    }

    #[test]
    fn a_model_whose_first_token_cannot_be_read_gives_no_decider() {
        struct Plain;
        #[async_trait(?Send)]
        impl ChatModel for Plain {
            async fn send_request(&self, _turns: &[ChatTurn], _system: &str) -> anyhow::Result<String> {
                Ok(String::new())
            }
        }
        assert!(Decider::for_model(Rc::new(Plain)).is_none());
    }

    #[test]
    fn the_question_lists_each_option_under_a_letter_the_state_first() {
        let question = closed_question("the sky is green", "Is it so?", &options());
        assert!(question.starts_with("STATE:\nthe sky is green\n"));
        assert!(Regex::new(r"(?m)^B\. no: it is not$").unwrap().is_match(&question));
    }

    #[test]
    fn an_idle_bot_has_nothing_to_add_to_nor_to_stop() {
        let names = |working: bool| kinds_offered(working).into_iter().map(|option| option.name).collect::<Vec<_>>();
        assert_eq!(names(false), [MessageKind::Talk, MessageKind::Order]);
        assert_eq!(names(true), [MessageKind::Talk, MessageKind::Order, MessageKind::Add, MessageKind::Stop]);
    }

    #[test]
    fn a_message_is_read_with_what_was_said_before_it_and_what_it_answers_to() {
        let state = message_state(
            "[STATE] day.",
            &[
                ChatTurn::new(Role::User, "louis: build a wall"),
                ChatTurn::new(Role::Assistant, "{\"reply\":\"On it.\"}"),
                ChatTurn::new(Role::User, "louis: then come: here"),
                ChatTurn::new(Role::System, "REJECTED, nothing was said or done: no."),
            ],
        );
        assert_eq!(state.as_deref(), Some("[STATE] day.\nEarlier, the player said: build a wall\nThe companion answered: {\"reply\":\"On it.\"}\nThe player now says: \"then come: here\""));
        assert_eq!(message_state("[STATE] day.", &[ChatTurn::new(Role::System, "TASK DONE")]), None);
    }

    #[test]
    fn talk_starts_nothing_and_changes_nothing_a_message_nobody_is_sure_of_holds_the_turn_to_nothing() {
        assert_eq!(limits_of(Reading::Talk, true), Some(TurnLimits { queue: Some(vec![Queue::Keep]), no_tasks: true, keep_stance: true }));
        assert_eq!(limits_of(Reading::Unclear, false), None);
        assert_eq!(limits_of(Reading::Stop, true), Some(TurnLimits { queue: Some(vec![Queue::Replace]), no_tasks: true, keep_stance: false }));
        assert_eq!(limits_of(Reading::Add, true), Some(TurnLimits { queue: Some(vec![Queue::Append]), no_tasks: false, keep_stance: false }));
        assert_eq!(limits_of(Reading::Order, true), Some(TurnLimits { queue: Some(vec![Queue::Replace]), no_tasks: false, keep_stance: false }));
        assert_eq!(limits_of(Reading::Order, false), Some(TurnLimits { queue: Some(vec![Queue::Replace, Queue::Append]), no_tasks: false, keep_stance: false }));
        assert_eq!(reading_line(MessageKind::Add), "The player's last message was read this way: they want something more done after what you are doing.");
    }
}
