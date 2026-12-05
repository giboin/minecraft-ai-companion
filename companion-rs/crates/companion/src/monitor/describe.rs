// One record of the monitor as one line of text: what scripts/ask.ts prints live and
// scripts/events.ts prints from the journal.
use serde_json::Value;
use tasks::typebox::js_string;
use vocab::chests::chest_contents;
use vocab::{ExecutorEvent, Task, TaskReport};

use super::monitor::{MonitorPayload, MonitorRecord};
use super::trace::Trace;
use super::watchdog::{to_fixed, Watched};
use crate::js;
use crate::observer::ObserverEvent;

/** `JSON.stringify(value)`. */
fn json<T: serde::Serialize + ?Sized>(value: &T) -> String {
    serde_json::to_string(value).unwrap_or_default()
}

/** `${value}` of something that may be left out: JavaScript writes "undefined" for what is not there. */
fn or_undefined(value: Option<String>) -> String {
    value.unwrap_or_else(|| "undefined".to_string())
}

/** `text.split('\n')[0]`. */
fn first_line(text: &str) -> &str {
    text.split('\n').next().unwrap_or("")
}

/** A number as JavaScript writes it in a line: no ".0" on a whole one, which is how Rust shows one too. */
fn number(value: f64) -> String {
    value.to_string()
}

/** One record as one line of text, for a terminal. Null for what is not worth a line. */
pub fn describe_record(event: &MonitorRecord) -> Option<String> {
    let task = |task: &Task| json(task);
    Some(match &event.payload {
        MonitorPayload::Watched(Watched::Observer(observed)) => match observed {
            ObserverEvent::Turn { trigger, turn, took } => {
                // Arguments of a pattern are an object: printed as JSON, not as "[object Object]".
                let tasks = turn
                    .tasks
                    .iter()
                    .map(|request| {
                        let fields = match serde_json::to_value(request) {
                            Ok(Value::Object(fields)) => fields,
                            _ => serde_json::Map::new(),
                        };
                        fields.values().filter(|value| !value.is_null()).map(|value| if value.is_object() || value.is_array() { json(value) } else { js_string(Some(value)) }).collect::<Vec<_>>().join(" ")
                    })
                    .collect::<Vec<_>>()
                    .join(", ");
                let remember = if turn.remember.is_empty() { String::new() } else { format!(" remember={}", json(&turn.remember)) };
                format!("LLM ({trigger}) queue={} stance={} tasks=[{tasks}]{remember} in {took} ms", turn.queue, turn.stance)
            }
            ObserverEvent::Rejected { errors } => format!("rejected: {}", errors.join(" ")),
            ObserverEvent::Said { text } => format!("says: {text}"),
            ObserverEvent::Decision { reading, confidence, probabilities, took } => {
                let each = probabilities.iter().map(|(kind, probability)| format!("{kind} {}", to_fixed(*probability, 2))).collect::<Vec<_>>().join(", ");
                format!("message read as {reading} ({}; {each}) in {took} ms", to_fixed(*confidence, 2))
            }
            ObserverEvent::Wiki { probability, looked, page, about, sections, cached, chars, took } => {
                let probability = to_fixed(*probability, 2);
                if !looked {
                    format!("wiki not needed ({probability}) in {took} ms")
                } else {
                    let about = or_undefined(about.clone());
                    let read = match page.as_deref().filter(|page| !page.is_empty()) {
                        Some(page) => format!(
                            "{page} [{}] for \"{about}\", {} chars{}",
                            or_undefined(sections.as_ref().map(|sections| sections.join(", "))),
                            or_undefined(chars.map(|chars| chars.to_string())),
                            if cached.unwrap_or(false) { ", cached" } else { "" }
                        ),
                        None => format!("nothing found for \"{about}\""),
                    };
                    format!("wiki needed ({probability}): {read} in {took} ms")
                }
            }
            ObserverEvent::WikiFailed { error } => format!("WIKI FAILED: {}", first_line(error)),
            ObserverEvent::LlmFailed { error } => format!("LLM FAILED: {}", first_line(error)),
            ObserverEvent::Settled => "settled".to_string(),
            ObserverEvent::Executor(engine) => match engine {
                ExecutorEvent::TaskStarted { task: started } => format!("task started: {}", task(started)),
                ExecutorEvent::StepStarted { step } => format!("step: {} {} x{}", step.kind.as_str(), step.item, step.count),
                ExecutorEvent::Progress { item, have } => format!("progress: {item} = {have}"),
                ExecutorEvent::Exploring { search_for } => format!("exploring for {}", search_for.iter().take(4).map(String::as_str).collect::<Vec<_>>().join(", ")),
                ExecutorEvent::Digging { remaining } => format!("digging: {remaining} blocks left"),
                ExecutorEvent::Building { remaining } => format!("building: {remaining} blocks left"),
                ExecutorEvent::Lighting { remaining } => format!("lighting: {remaining} torches to place"),
                ExecutorEvent::Filling { remaining } => format!("filling: {remaining} blocks to put back"),
                ExecutorEvent::Sheltering { why } => format!("sheltering: {why}"),
                ExecutorEvent::Withdrawing { why } => format!("withdrawing through a portal: {why}"),
                ExecutorEvent::Located { spot } => format!("{} found at {} {} ({}), {} blocks away", spot.kind, spot.x, spot.z, spot.dimension, spot.away),
                ExecutorEvent::Heading { what, x, z, away, source, .. } => format!("heading for {what} at {x} {z}, {away} blocks away ({source})"),
                ExecutorEvent::ChestOpened { block, items } => format!("{block} opened: {}", chest_contents(items)),
                ExecutorEvent::TaskFinished { report, .. } => match report {
                    TaskReport::Done { task: done } => format!("task done: {}", task(done)),
                    TaskReport::Blocked { task: blocked, reason, subject, detail } => format!("task BLOCKED ({reason}, {subject}): {} {detail}", task(blocked)),
                },
                ExecutorEvent::Plan { outline, steps } => format!("plan ({steps} steps): {}", js::slice(outline, 0, Some(200))),
                ExecutorEvent::Interrupted { why } => match why.as_deref().filter(|why| !why.is_empty()) {
                    Some(why) => format!("interrupted: {why}"),
                    None => "interrupted: stopped from outside the engine".to_string(),
                },
                ExecutorEvent::Resumed => "resumed".to_string(),
                ExecutorEvent::QueueEmpty => "queue_empty".to_string(),
            },
        },
        MonitorPayload::Watched(Watched::Trace(trace)) => match trace {
            Trace::Brick { brick, target, ok, why, detail, took } => {
                let outcome = if *ok {
                    "ok".to_string()
                } else {
                    format!("FAILED {}{}", or_undefined(why.clone()), detail.as_deref().filter(|detail| !detail.is_empty()).map(|detail| format!(" {detail}")).unwrap_or_default())
                };
                format!("brick {brick} {target}: {outcome} ({took} ms)")
            }
            Trace::Path { goal, ok, took, error } => {
                let outcome = if *ok { "ok".to_string() } else { format!("FAILED {}", error.as_deref().unwrap_or("")) };
                format!("path {goal}: {outcome} ({took} ms)")
            }
            Trace::Deflect { ball, distance, at } => format!("struck a {ball} {} blocks away, towards {at}", number(*distance)),
            Trace::Kill { shooter, after } => format!("a {shooter} died {after} ticks after a ball was sent back at it"),
            Trace::Ball { ball, closest, blows, lost } => format!("{ball} gone: came within {}, {blows} blow(s), {} health lost", number(*closest), number(*lost)),
            Trace::Shield { missile, distance } => format!("shield raised against a {missile} {} blocks away", number(*distance)),
            Trace::Placed { item, at, was, .. } => format!("placed {item} at {at} (was {was})"),
            Trace::Dug { block, at, holding } => format!("dug {block} at {at} holding {holding}"),
            Trace::Refused { rule, act, at, reason, .. } => format!("rule {rule} refused {act} at {at}: {reason}"),
            Trace::RuleFailed { rule, act, error } => format!("RULE {rule} THREW after {act}: {}", first_line(error)),
        },
        MonitorPayload::Warning { code, message } => format!("WARN {code}: {message}{}", place(event)),
        MonitorPayload::Error { code, message, .. } => format!("ERROR {code}: {message}{}", place(event)),
        MonitorPayload::Session { pid, resumed, .. } => format!("new agent process {pid}{}", if *resumed { " (resumed)" } else { "" }),
        MonitorPayload::Restart { reason } => format!("restart: {reason}"),
        MonitorPayload::Exit { code } => format!("agent process exits with code {code}"),
        MonitorPayload::ProcessExit { code, signal, message } => {
            format!("MindServer: agent process ended (code {}, signal {}), {message}", code.map_or_else(|| "null".to_string(), |code| code.to_string()), signal.as_deref().unwrap_or("none"))
        }
    })
}

/** Where the bot was when a warning or error was raised, and what it was doing. */
fn place(event: &MonitorRecord) -> String {
    let Some(context) = &event.context else { return String::new() };
    let at = context.at.map_or_else(|| "?".to_string(), |at| format!("{},{},{}", at.x, at.y, at.z));
    let or_unknown = |value: Option<f64>| value.map_or_else(|| "?".to_string(), number);
    let said = |text: &Option<String>| text.as_deref().filter(|text| !text.is_empty()).map(str::to_string);
    format!(
        " [at {at}, health {}, food {}{}{}{}{}]",
        or_unknown(context.health),
        or_unknown(context.food),
        said(&context.doing).map(|doing| format!(", doing {doing}")).unwrap_or_default(),
        context.keys.as_ref().filter(|keys| !keys.is_empty()).map(|keys| format!(", keys {}", keys.join("+"))).unwrap_or_default(),
        said(&context.walking).map(|walking| format!(", walking to {walking}")).unwrap_or_default(),
        context.task.as_ref().map(|task| format!(", task {}", json(task))).unwrap_or_default(),
    )
}

#[cfg(test)]
mod tests {
    use serde::Deserialize;

    use super::*;
    use crate::monitor::journal::to_json;

    #[derive(Deserialize)]
    struct Described {
        record: Value,
        line: Option<String>,
    }

    // The TypeScript has no test of describe.ts. Every kind of record, as the Node bot writes it
    // in events.jsonl, and the line describe.ts makes of it (node, `fixtures/describe.mjs`): read
    // here into its type, written back the same, and said in the same words.
    #[test]
    fn every_record_is_read_as_the_node_bot_writes_it_and_said_in_the_words_of_the_typescript() {
        let described: Vec<Described> = serde_json::from_str(include_str!("../../fixtures/describe.json")).unwrap();
        assert!(described.len() > 50);
        for Described { record, line } in described {
            let read: MonitorRecord = serde_json::from_value(record.clone()).unwrap_or_else(|err| panic!("{record}: {err}"));
            assert_eq!(to_json(&read), record.to_string());
            assert_eq!(describe_record(&read), line, "{record}");
        }
    }
}
