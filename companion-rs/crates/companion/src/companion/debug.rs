// ---- debug commands, typed by the player, no LLM involved ----------------------------
use engine::actions::describe_action;
use engine::dry_run::dry_run;
use engine::engine::SubmitMode;
use engine::model::{has, Atom};
use engine::planner::PlanResult;
use indexmap::IndexMap;
use once_cell::sync::Lazy;
use regex::Regex;
use tasks::schema::{self, Arg, BreedRequest, BuildRequest, DigRequest, Direction, DoRequest, HerdRequest, ItemRequest, ObtainRequest, PlaceRequest, Queue, Shape, Site, StoreRequest, TaskRequest, Terrain, Turn};
use vocab::items::{resolve_item, ItemResolution};

use super::Companion;
use crate::js;

// /^!(\w+)\s*(?:\((.*)\)|(.*))$/, with the `\w`, the `\s` and the `.` of JavaScript.
static COMMAND: Lazy<Regex> = Lazy::new(|| Regex::new(&format!(r"^!([A-Za-z0-9_]+){}*(?:\(([^\n\r\x{{2028}}\x{{2029}}]*)\)|([^\n\r\x{{2028}}\x{{2029}}]*))$", js::SPACE)).expect("the pattern of a command"));
// /[,\s]+/
static BETWEEN_WORDS: Lazy<Regex> = Lazy::new(|| Regex::new(&format!("(?:,|{})+", js::SPACE)).expect("the pattern between two words"));
// /^(\w+)=(\w+)$/
static PAIR: Lazy<Regex> = Lazy::new(|| Regex::new(r"^([A-Za-z0-9_]+)=([A-Za-z0-9_]+)$").expect("the pattern of a parameter"));

/** /^\d+$/ */
fn digits(word: &str) -> bool {
    !word.is_empty() && word.bytes().all(|byte| byte.is_ascii_digit())
}

/** `Number(word)` of a word made of digits: one too long for a count is the largest there is. */
fn number(word: &str) -> i64 {
    word.parse().unwrap_or(i64::MAX)
}

/** A word with one quote taken off each end: `replace(/^["']|["']$/g, '')`. */
fn unquoted(word: &str) -> &str {
    let quote = |character: char| character == '"' || character == '\'';
    let word = word.strip_prefix(quote).unwrap_or(word);
    word.strip_suffix(quote).unwrap_or(word)
}

const SHAPES: [Shape; 10] = [Shape::Single, Shape::Wall, Shape::Floor, Shape::Pillar, Shape::Hole, Shape::Box, Shape::HollowBox, Shape::Frame, Shape::FillSpace, Shape::LightSpace];

/** The first direction, in the order they are listed, that is among the words. */
fn direction_in(words: &[&str]) -> Option<Direction> {
    Direction::ALL.iter().copied().find(|name| words.contains(&name.as_str()))
}

fn is_direction(word: &str) -> bool {
    Direction::ALL.iter().any(|name| name.as_str() == word)
}

impl Companion {
    pub(super) async fn debug_command(&self, player: &str, text: &str) {
        self.quiet.set(false);
        self.run_debug_command(player, text).await;
        // Commands that only print something (plan, state, usage) are done at once.
        self.check_settled();
    }

    async fn run_debug_command(&self, player: &str, text: &str) {
        let found = COMMAND.captures(text);
        let command = found.as_ref().and_then(|found| found.get(1)).map(|command| command.as_str().to_lowercase());
        let written = found.as_ref().and_then(|found| found.get(2).or_else(|| found.get(3))).map_or("", |written| written.as_str());
        let args: Vec<&str> = BETWEEN_WORDS.split(written).map(|arg| unquoted(js::trim(arg))).filter(|arg| !arg.is_empty()).collect();
        let first = args.first().copied().unwrap_or("");
        let count = args.get(1).filter(|second| digits(second)).map(|second| number(second));
        *self.speaker.borrow_mut() = Some(player.to_string());

        let mut tasks: Vec<TaskRequest> = Vec::new();
        let mut stance = schema::Stance::Keep;
        let mut queue = Queue::Append;
        let item = || ItemRequest { item: first.to_string(), count };
        let place = || PlaceRequest { place: first.to_string() };
        match command.as_deref() {
            Some("obtain") => tasks.push(TaskRequest::Obtain(ObtainRequest { item: first.to_string(), count, trees: None })),
            Some("give") => tasks.push(TaskRequest::Give(item())),
            Some("search") => tasks.push(TaskRequest::Search(item())),
            Some("store") => tasks.push(TaskRequest::Store(StoreRequest { item: first.to_string(), count, into: None })),
            Some("goto") => tasks.push(TaskRequest::Goto(place())),
            Some("mark") => tasks.push(TaskRequest::Mark(place())),
            Some("come") => tasks.push(TaskRequest::Come {}),
            Some("explore") => tasks.push(TaskRequest::Explore {}),
            Some("breed") => tasks.push(TaskRequest::Breed(BreedRequest { animal: first.to_string(), count })),
            // !herd <animal> <count> <place>
            Some("herd") => tasks.push(TaskRequest::Herd(HerdRequest { animal: first.to_string(), count, to: args.get(2).copied().unwrap_or("").to_string() })),
            Some("do") => {
                // !do <pattern> [name=value…] [where] [direction] [exact] [clear|level|none]
                let rest = args.get(1..).unwrap_or(&[]);
                let mut given: IndexMap<String, Arg> = IndexMap::new();
                for word in rest {
                    // A number, or a name for a parameter that is a choice: crop=carrots.
                    if let Some(pair) = PAIR.captures(word) {
                        given.insert(pair[1].to_string(), if digits(&pair[2]) { Arg::Integer(number(&pair[2])) } else { Arg::Text(pair[2].to_string()) });
                    }
                }
                let words: Vec<&str> = rest.iter().copied().filter(|word| !word.contains('=')).collect();
                let direction = direction_in(&words);
                let terrain = Terrain::ALL.iter().copied().find(|name| words.contains(&name.as_str()));
                let site = words.contains(&"exact").then_some(Site::Exact);
                let at = words.iter().find(|word| **word != "exact" && !is_direction(word) && !Terrain::ALL.iter().any(|name| name.as_str() == **word)).map(|word| word.to_string());
                tasks.push(TaskRequest::Do(DoRequest { pattern: first.to_string(), args: given, at, direction, site, terrain }));
            }
            Some("build") => {
                // !build <shape> [block] [numbers…] [player|place|block|room] [direction]
                let Some(shape) = SHAPES.iter().copied().find(|name| name.as_str() == first) else {
                    self.say(&format!("Usage: !build <{}> [block] [width length height] [where] [direction]", SHAPES.iter().map(|shape| shape.as_str()).collect::<Vec<_>>().join("|")));
                    return;
                };
                let rest = args.get(1..).unwrap_or(&[]);
                let words: Vec<&str> = rest.iter().copied().filter(|word| !digits(word)).collect();
                let numbers: Vec<i64> = rest.iter().filter(|word| digits(word)).map(|word| number(word)).collect();
                let direction = direction_in(&words);
                let mut names = words.iter().copied().filter(|word| !is_direction(word));
                // Shapes that take a block read it first; what is left says where.
                let takes_block = shape != Shape::Hole && shape != Shape::LightSpace;
                let block = if takes_block { names.next().map(str::to_string) } else { None };
                let (n1, n2, n3) = (numbers.first().copied(), numbers.get(1).copied(), numbers.get(2).copied());
                let (width, length, height) = match shape {
                    Shape::Wall | Shape::Frame => (n1, None, n2),
                    Shape::Pillar => (None, None, n1),
                    _ => (n1, n2, n3),
                };
                tasks.push(TaskRequest::Build(BuildRequest { shape, block, width, length, height, at: names.next().map(str::to_string), direction, irrigate: None, boxes: Vec::new() }));
            }
            Some("dig") => {
                // Three sizes, then a depth only when the fourth word is a number: "!dig 3 3 3 north" has none.
                let whole = |index: usize| args.get(index).filter(|word| digits(word)).map(|word| number(word));
                let (Some(width), Some(length), Some(height)) = (whole(0), whole(1), whole(2)) else {
                    self.say("Usage: !dig <width> <length> <height> [depth] [player|place|block] [north|south|east|west]");
                    return;
                };
                let depth = whole(3);
                // What follows the numbers: a direction and/or a location, in any order.
                let rest = args.get(if depth.is_some() { 4 } else { 3 }..).unwrap_or(&[]);
                let direction = direction_in(rest);
                let at = rest.iter().find(|word| !is_direction(word)).map(|word| word.to_string());
                tasks.push(TaskRequest::Dig(DigRequest { width, length, height, depth: Some(depth.unwrap_or(0)), at, direction }));
            }
            Some("stance") => {
                stance = match first {
                    "free" => schema::Stance::Free,
                    "follow" => schema::Stance::Follow,
                    "guard" => schema::Stance::Guard,
                    "stay" => schema::Stance::Stay,
                    _ => {
                        self.say("Usage: !stance free|follow|guard|stay");
                        return;
                    }
                };
            }
            Some("stop") => queue = Queue::Replace,
            Some("plan") => {
                let items = match resolve_item(first, &*self.data) {
                    ItemResolution::Found { items } => items,
                    ItemResolution::Unknown { suggestions } => {
                        self.say(&format!("Unknown item \"{first}\". Closest: {}.", if suggestions.is_empty() { "none".to_string() } else { suggestions.join(", ") }));
                        return;
                    }
                };
                let planned = dry_run(&has(&items, count.unwrap_or(1)).into(), &*self.world, &*self.data, false, Some(&*self.memory), None);
                self.say(&match &planned.result {
                    PlanResult::Ok { actions } => {
                        let steps = actions.iter().map(|action| describe_action(action, &planned.know)).collect::<Vec<_>>().join(" > ");
                        format!("Plan: {}", if steps.is_empty() { "nothing to do" } else { &steps })
                    }
                    PlanResult::Stuck { stuck, .. } => format!(
                        "No plan: nothing gives {}",
                        match stuck {
                            // `stuck.items[0]`, which is `undefined` for a list of none.
                            Atom::Has { items, .. } => items.first().map_or("undefined", String::as_str),
                            other => other.kind(),
                        }
                    ),
                });
                return;
            }
            Some("brick") => {
                // One elementary brick, called by hand.
                let words: Vec<String> = args.iter().map(|word| word.to_string()).collect();
                let outcome = self.skills.brick(&words).await;
                self.say(&format!("[brick] {}", js::trim(&outcome.log).split('\n').next_back().unwrap_or("")));
                return;
            }
            Some("say") => {
                // Typed in the chat as it is: a way to run a server command as the bot.
                // Cut after the name as it was typed: "!SAY" is the same command.
                let name = found.as_ref().and_then(|found| found.get(1)).map_or(text.len(), |name| name.end());
                (self.say_out)(text[name..].trim_start_matches(js::is_space));
                return;
            }
            Some("state") => {
                self.say(&self.state_text().replace('\n', " "));
                return;
            }
            _ => {
                self.say("Commands: !obtain !search !breed !herd !give !store !come !goto !mark !explore !dig !build !do !stance !stop !plan !state !say !brick");
                return;
            }
        }

        let validation = match self.validate(&Turn { queue, tasks, stance, remember: Vec::new(), reply: String::new() }, Some(player), true) {
            Ok(validation) => validation,
            Err(refused) => {
                self.say(&refused.errors.join(" "));
                return;
            }
        };
        self.debug_origin.set(true);
        if let Some(stance) = validation.stance {
            self.executor.set_stance(stance);
        }
        if queue == Queue::Replace || !validation.tasks.is_empty() {
            self.executor.submit(if queue == Queue::Replace { SubmitMode::Replace } else { SubmitMode::Append }, validation.tasks).await;
        }
        self.say(&if command.as_deref() == Some("stop") { "Stopped.".to_string() } else { format!("OK: {text}") });
    }
}
