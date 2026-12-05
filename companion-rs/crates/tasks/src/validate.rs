// A turn checked against the game before anything is said or done: every task the model wrote
// becomes a task of the engine, or a sentence that tells the model what to say or ask instead.
// No LLM involved.
use std::cell::RefCell;

use engine::dry_run::dry_run;
use engine::knowledge::knowledge_of;
use engine::model::{all, has, Atom, Condition};
use engine::obstacle::{obstacle_to, scarce_behind, Obstacle};
use indexmap::{IndexMap, IndexSet};
use serde_json::{json, Map, Value};
use vocab::crops::{crop_named, crop_of_block, grown_as, CROPS};
use vocab::items::{family_named, resolve_item, Family, ItemResolution};
use vocab::js;
use vocab::livestock::{livestock_named, several, Livestock, LIVESTOCK, PEN_REACH};
use vocab::places::{place_key, PlaceFound};
use vocab::room::{covers_of, liquid_beside, open_ground_problem, room_problem, under_ground, Facing, RoomSpec, Site};
use vocab::scarce::{why_beyond, Scarce};
use vocab::shapes::{self, shape_cells, shape_problem, to_world, Frame, Heading, Shape, SpaceMode, BUILD_LIMITS};
use vocab::site::{choose_site, terrain_cells, GroundOf, Terrain, CLEAR_LIMIT, SITE_RADIUS};
use vocab::{
    BlockName, BreedTask, BuildLocation, BuildTask, ComeTask, Containers, DigLocation, DigTask, GameData, GiveTask, GotoTask, HerdTask, ItemName, ItemSelection, LandmarkSource, LocateTask, MarkTask, ObtainTask, Places, Position, ReserveTask,
    SearchTask, Seed, Stance, StoreTask, TakeTask, Task, TravelTask, Whereabouts, Work, WorldView, INSIDE, OUTSIDE,
};

use crate::patterns::expand::{expand, missing_params, ExpandContext, PlainRequest};
use crate::patterns::schema::{as_script, range_of, Ensures, Param, Pattern};
use crate::schema::{self, BuildRequest, DoRequest, TaskRequest, Turn};

/** The places as a player names them: "home" for the one base. */
pub trait PlaceFinder {
    fn find(&self, name: &str, position: Position, r#where: &Whereabouts) -> PlaceFound;
    /** Where the landmarks of a kind are, in a world (the portals known, to go through one). Optional in TypeScript: none known. */
    fn known(&self, _kind: &str, _dimension: &str) -> Vec<Position> {
        Vec::new()
    }
}

/**
 * Long searches the player was told about. One is only accepted once the player has
 * answered: `agreed` says whether they were told of it at an earlier turn, `offered`
 * records that they are being told now.
 */
pub trait Searches {
    fn agreed(&self, item: &str) -> bool;
    fn offered(&self, item: &str);
}

/**
 * The variant picked for each family in a turn, and the colour and the wood that went with
 * it, so that everything built in one go matches: a pen is not half oak, half birch.
 */
pub type Choices = IndexMap<String, String>;

/** Where a named place is: `placeAt` of the context, `None` for a place nobody knows the spot of. */
pub type PlaceAt<'a> = dyn Fn(&str) -> Option<Position> + 'a;

/**
 * What a turn is checked against. The three that are filled as the turn is checked (`choices`,
 * `sown`, `herded`) are shared cells, as the `Map`s and the `Set` of the TypeScript are shared
 * objects: `{ ...context, knownPlaces }` there is a `clone` with other places here.
 */
#[derive(Clone)]
pub struct ValidationContext<'a> {
    pub data: &'a dyn GameData,
    pub world: &'a dyn WorldView,
    /** Player the turn answers to; `None` when the turn was triggered by a report. */
    pub player: Option<&'a str>,
    /** Names that lead to a place as they are written: those known, and those the turn makes up to here. */
    pub known_places: Vec<String>,
    /** The places as a player names them: "home" for the one base. Left out, only exact names are known. */
    pub places: Option<&'a dyn PlaceFinder>,
    /** True once the bot has dug a room it can light or fill. */
    pub has_room: bool,
    /** The patterns the bot was taught, by name. */
    pub patterns: Option<&'a IndexMap<String, Pattern>>,
    /** Where a named place is, to look at the ground there before promising to build on it. */
    pub place_at: Option<&'a PlaceAt<'a>>,
    /** Variants already picked in this turn; filled as the turn is checked. */
    pub choices: Option<&'a RefCell<Choices>>,
    /** Crops sown by a field earlier in this turn: not there to harvest yet. */
    pub sown: Option<&'a RefCell<IndexSet<String>>>,
    /** Animals led to a place earlier in this turn, and where to: they will be there to breed, though not in sight yet. */
    pub herded: Option<&'a RefCell<IndexMap<String, String>>>,
    /** The containers the bot knows: what a chest holds is a way of getting something, so a task is checked with them. */
    pub containers: Option<&'a dyn Containers>,
    /** The seed tools, when the player turned them on and gave the seed; left out, "locate" is refused. */
    pub seed: Option<&'a dyn Seed>,
    /** Left out, any search is accepted (a command typed by hand). */
    pub searches: Option<&'a dyn Searches>,
}

impl<'a> ValidationContext<'a> {
    /** What every check needs; the rest is left out, as the optional fields of the TypeScript are. */
    pub fn new(data: &'a dyn GameData, world: &'a dyn WorldView, player: Option<&'a str>) -> Self {
        ValidationContext { data, world, player, known_places: Vec::new(), places: None, has_room: false, patterns: None, place_at: None, choices: None, sown: None, herded: None, containers: None, seed: None, searches: None }
    }

    /** `{ ...context, knownPlaces }`. */
    fn knowing(&self, known_places: Vec<String>) -> Self {
        ValidationContext { known_places, ..self.clone() }
    }

    /** The player, when there is one to speak of: what `player ? ... : ...` asks in TypeScript. */
    fn speaker(&self) -> Option<&'a str> {
        self.player.filter(|player| !player.is_empty())
    }

    fn place_of(&self, name: &str) -> Option<Position> {
        self.place_at.and_then(|place_at| place_at(name))
    }
}

/** A turn that holds: `{ ok: true, tasks, stance }`. */
#[derive(Debug, Clone, PartialEq)]
pub struct Validated {
    pub tasks: Vec<Task>,
    pub stance: Option<Stance>,
}

/** A turn that does not: `{ ok: false, errors, kept }`. `kept`: what the model asked for that was fine, to keep in its next answer. */
#[derive(Debug, Clone, PartialEq)]
pub struct Refused {
    pub errors: Vec<String>,
    pub kept: Vec<TaskRequest>,
}

pub type Validation = Result<Validated, Refused>;

const MAX_TASKS: usize = 10;
/** How far animals are counted from. */
const HERD_RANGE: f64 = 48.0;
const EVERYTHING: [&str; 4] = ["all", "everything", "tout", "inventory"];

fn default_count(item: &str, data: &dyn GameData) -> i64 {
    if data.stack_size(item) == 1 {
        1
    } else if data.is_block(item) {
        16
    } else {
        4
    }
}

fn unknown_item(name: &str, suggestions: &[ItemName]) -> String {
    if suggestions.is_empty() {
        format!("\"{name}\" is not an item. Use the English Minecraft item id, like \"stone_pickaxe\".")
    } else {
        format!("\"{name}\" is not an item. Closest names: {}.", suggestions.join(", "))
    }
}

/** The worlds a portal leads to, by the names a player gives them. */
fn world_named(name: &str) -> Option<&'static str> {
    match name {
        "nether" | "the_nether" | "le_nether" => Some("the_nether"),
        "overworld" | "the_overworld" | "l_overworld" => Some("overworld"),
        _ => None,
    }
}

const HERE: [&str; 5] = ["", "here", "ici", "la", "there"];
const AT_PLAYER: [&str; 7] = ["player", "me", "moi", "you", "toi", "your_feet", "my_feet"];

/** `{ ok: false, error, unknown }`: why a name leads to no place, and whether it is that nobody knows it. */
struct NoPlace {
    error: String,
    unknown: bool,
}

/** `text.replace(/\s+/g, '_')`. */
fn spaces_as_one(text: &str) -> String {
    let mut word = String::new();
    let mut in_gap = false;
    for letter in text.chars() {
        if js::is_space(letter) {
            if !in_gap {
                word.push('_');
            }
            in_gap = true;
        } else {
            word.push(letter);
            in_gap = false;
        }
    }
    word
}

/** The portals a finder of places knows, as the engine asks for them. */
struct Portals<'a>(&'a dyn PlaceFinder);

impl Places for Portals<'_> {
    fn get(&self, _name: &str) -> Option<Position> {
        None
    }
    fn set(&self, _name: &str, _position: Position, _where: Option<Whereabouts>, _source: Option<LandmarkSource>) {}
    fn known(&self, kind: &str, dimension: &str) -> Vec<Position> {
        self.0.known(kind, dimension)
    }
}

/**
 * The place a name means. A player rarely says a place the same way twice: "home", "the base",
 * "la maison" lead to the one base. When the name leads nowhere, or to several places, or to
 * another dimension, the model is told what to say instead of guessing.
 */
fn resolve_place(name: &str, context: &ValidationContext) -> Result<String, NoPlace> {
    let key = place_key(name);
    if context.known_places.contains(&key) {
        return Ok(key);
    }
    let world = context.world;
    let r#where = world.whereabouts(None);
    let found = match context.places {
        Some(places) => places.find(name, world.position(), &r#where),
        None => PlaceFound::None { known: context.known_places.clone() },
    };
    match found {
        PlaceFound::One { key, dimension } => {
            if dimension != r#where.dimension {
                let there = dimension.replace('_', " ");
                return Err(NoPlace {
                    unknown: false,
                    error: format!(
                        "\"{name}\" is in {there} and I am in {}. Go there first with {{\"type\":\"goto\",\"place\":\"{there}\"}} (through a portal), and only then to \"{name}\": send the second goto in a later answer, once I am there.",
                        r#where.dimension.replace('_', " ")
                    ),
                });
            }
            Ok(key)
        }
        PlaceFound::Many { candidates } => Err(NoPlace {
            unknown: false,
            error: format!(
                "\"{name}\" could be {} places: {}. Send no task for it: ask the player which one they mean, naming them as written here (the biome and the distance tell them apart).",
                candidates.len(),
                candidates.join("; ")
            ),
        }),
        PlaceFound::None { known } => {
            let known = if known.is_empty() { "I know no place yet.".to_string() } else { format!("Places I know: {}.", known.join("; ")) };
            Err(NoPlace {
                unknown: true,
                error: format!("I do not know a place called \"{name}\". {known} Do not guess: tell the player you do not know it yet, and offer to remember it the next time you are both there (they say its name, you send {{\"type\":\"mark\",\"place\":...}})."),
            })
        }
    }
}

/** Where to dig: here, at the player, at a named place, or next to the nearest block of a kind. */
fn resolve_dig_location(at: Option<&str>, context: &ValidationContext) -> Result<DigLocation, String> {
    let name = place_key(at.unwrap_or(""));
    if HERE.contains(&name.as_str()) {
        return Ok(DigLocation::Here);
    }
    if AT_PLAYER.contains(&name.as_str()) || context.player.is_some_and(|player| player.to_lowercase() == name) {
        return match context.speaker() {
            Some(player) => Ok(DigLocation::Player { player: player.to_string() }),
            None => Err("digging at the player needs a player, and nobody is talking to me.".to_string()),
        };
    }
    if context.known_places.contains(&name) {
        return Ok(DigLocation::Place { place: name });
    }
    let blocks: Vec<BlockName> = match resolve_item(&name, context.data) {
        ItemResolution::Found { items } => items.into_iter().filter(|item| context.data.is_block(item)).collect(),
        ItemResolution::Unknown { .. } => Vec::new(),
    };
    // "Next to the chest": the one in sight, before any chest remembered far away.
    if !blocks.is_empty() && context.world.nearest_block(&blocks).is_some() {
        return Ok(DigLocation::Block { blocks });
    }
    match resolve_place(at.unwrap_or(""), context) {
        Ok(place) => Ok(DigLocation::Place { place }),
        Err(_) if !blocks.is_empty() => Ok(DigLocation::Block { blocks }),
        Err(place) if !place.unknown => Err(place.error),
        Err(place) => Err(format!("{} \"at\" can also be null (where I stand), \"player\", or a block to dig next to, like \"spruce_log\" or \"chest\".", place.error)),
    }
}

const AT_ROOM: [&str; 5] = ["room", "the_room", "piece", "la_piece", "salle"];

/** Among interchangeable blocks, the one that takes the least to get, given what is carried and around. */
fn cheapest(blocks: &[BlockName], family: Option<&Family>, context: &ValidationContext, choices: &RefCell<Choices>) -> BlockName {
    let key = match family {
        Some(family) => format!("family:{}", family.name),
        None => blocks.join("|"),
    };
    if let Some(known) = choices.borrow().get(&key).filter(|known| !known.is_empty()) {
        return known.clone();
    }
    let mut pick: Option<&BlockName> = None;
    // Same wood or same colour as what was already picked this turn, when that variant exists.
    let matching = family.and_then(|family| family.members.get(choices.borrow().get(family.kind.as_str()).map_or("", String::as_str))).filter(|matching| !matching.is_empty());
    match matching.and_then(|matching| blocks.iter().find(|block| *block == matching)) {
        Some(matching) => pick = Some(matching),
        None => {
            let mut least = f64::INFINITY;
            for block in blocks {
                let result = dry_run(&has(&[block], 1).into(), context.world, context.data, false, context.containers, None).result;
                let steps = if result.ok() { result.actions().len() as f64 } else { f64::INFINITY };
                if steps < least {
                    pick = Some(block);
                    least = steps;
                }
                if steps == 0.0 {
                    break;
                }
            }
        }
    }
    let chosen = pick.or(blocks.first()).cloned().unwrap_or_default();
    choices.borrow_mut().insert(key, chosen.clone());
    if let Some(family) = family {
        let prefix = family.members.iter().find(|(_, item)| **item == chosen).map(|(prefix, _)| prefix).filter(|prefix| !prefix.is_empty());
        if let Some(prefix) = prefix {
            let kind = family.kind.as_str();
            if !choices.borrow().contains_key(kind) {
                choices.borrow_mut().insert(kind.to_string(), prefix.clone());
            }
        }
    }
    chosen
}

/**
 * A block name as the model wrote it, turned into a block of this game version: the block, or why
 * the name stands for none. Two answers, never told apart by asking the game whether a sentence is a block.
 */
fn resolve_block(name: &str, context: &ValidationContext, choices: &RefCell<Choices>) -> Result<BlockName, String> {
    let plain = js::trim(name).to_lowercase();
    if plain == "air" {
        return Ok("air".to_string());
    }
    // Not an item, yet something one can ask for: it is lit with flint and steel.
    if plain == "fire" {
        return Ok("fire".to_string());
    }
    // Not an item either: it is poured from a bucket.
    if plain == "water" {
        return Ok("water".to_string());
    }
    // What grows is named after what it gives as often as after the plant: "carrot" for a field of carrots.
    if let Some(crop) = crop_named(name).filter(|crop| crop.plot.is_some() && context.data.is_block(&crop.block)) {
        return Ok(crop.block.clone());
    }
    let items = match resolve_item(name, context.data) {
        ItemResolution::Found { items } => items,
        ItemResolution::Unknown { suggestions } => return Err(unknown_item(name, &suggestions)),
    };
    let blocks: Vec<BlockName> = items.into_iter().filter(|item| context.data.is_block(item)).collect();
    match blocks.len() {
        0 => Err(format!("\"{name}\" is not a block, it cannot be placed.")),
        1 => Ok(blocks[0].clone()),
        // Any plank, any bed will do: the one that costs the least.
        _ => Ok(cheapest(&blocks, family_named(name, context.data).as_ref(), context, choices)),
    }
}

fn heading_of(facing: schema::Facing) -> Heading {
    match facing {
        schema::Facing::Forward => Heading::Forward,
        schema::Facing::Back => Heading::Back,
        schema::Facing::Left => Heading::Left,
        schema::Facing::Right => Heading::Right,
    }
}

fn facing_of(direction: schema::Direction) -> Facing {
    match direction {
        schema::Direction::North => Facing::North,
        schema::Direction::South => Facing::South,
        schema::Direction::East => Facing::East,
        schema::Direction::West => Facing::West,
    }
}

fn resolve_build(request: &BuildRequest, context: &ValidationContext) -> Result<Task, String> {
    let own = RefCell::new(Choices::new());
    let choices = context.choices.unwrap_or(&own);
    let need = |label: &str, value: Option<i64>| value.ok_or_else(|| format!("a {} needs \"{label}\".", request.shape));

    // A name that stands for no block is only said once the shape is known: a hole, a space to light and boxes do not read it.
    let mut asked: Option<Result<BlockName, String>> = request.block.as_deref().map(|name| resolve_block(name, context, choices));
    let shape = match request.shape {
        schema::Shape::Single => Shape::Single,
        schema::Shape::Wall => Shape::Wall { width: need("width", request.width)?, height: need("height", request.height)? },
        schema::Shape::Floor => Shape::Floor { width: need("width", request.width)?, length: need("length", request.length)?, dry: request.irrigate == Some(false) },
        schema::Shape::Pillar => Shape::Pillar { height: need("height", request.height)? },
        schema::Shape::Hole => {
            let shape = Shape::Hole { width: need("width", request.width)?, length: need("length", request.length)?, depth: need("height", request.height)? };
            asked = Some(Ok("air".to_string()));
            shape
        }
        schema::Shape::Box | schema::Shape::HollowBox => {
            Shape::Box { width: need("width", request.width)?, length: need("length", request.length)?, height: need("height", request.height)?, hollow: request.shape == schema::Shape::HollowBox }
        }
        schema::Shape::Frame => Shape::Frame { width: need("width", request.width)?, height: need("height", request.height)? },
        schema::Shape::FillSpace => Shape::Space { mode: SpaceMode::Fill },
        schema::Shape::LightSpace => {
            asked = Some(Ok("torch".to_string()));
            Shape::Space { mode: SpaceMode::Light }
        }
        schema::Shape::Boxes => {
            let mut boxes: Vec<shapes::Box> = Vec::new();
            for entry in &request.boxes {
                let of = resolve_block(&entry.block, context, choices)?;
                boxes.push(shapes::Box { block: of, from: entry.from, to: entry.to, facing: entry.facing.map(heading_of) });
            }
            asked = Some(Ok("air".to_string()));
            Shape::Boxes { boxes }
        }
    };
    let space = matches!(shape, Shape::Space { .. });
    let block: Option<BlockName> = asked.transpose()?;
    match block.as_deref() {
        None if !space => return Err(format!("a {} needs a \"block\".", request.shape)),
        Some("air") if !matches!(shape, Shape::Hole { .. } | Shape::Boxes { .. }) => return Err("use the \"hole\" shape to dig, \"air\" is not a building block.".to_string()),
        _ => {}
    }
    if let Some(problem) = shape_problem(&shape) {
        return Err(problem);
    }

    let r#where: BuildLocation = if AT_ROOM.contains(&spaces_as_one(&js::trim(request.at.as_deref().unwrap_or("")).to_lowercase()).as_str()) {
        if context.has_room {
            BuildLocation::Room
        } else {
            return Err("I have not dug a room yet, so \"at\": \"room\" means nothing.".to_string());
        }
    } else {
        resolve_dig_location(request.at.as_deref(), context)?.into()
    };
    // Lighting "here" is lighting the enclosed space the bot is in: none, and there is nothing to promise.
    if shape == (Shape::Space { mode: SpaceMode::Light }) && r#where == BuildLocation::Here {
        match context.world.open_space(context.world.position(), BUILD_LIMITS.cells) {
            None => return Err("The space I am in is too large to light in one go (a cave system, or wide open). Ask the player where exactly, or light a room I dug (\"at\": \"room\").".to_string()),
            Some(space) if space.is_empty() => {
                return Err("I am not in an enclosed space (a room, a cave, a tunnel), so there is nothing here to light. Light the room I dug with \"at\": \"room\", or a named place; otherwise ask the player to bring me there.".to_string())
            }
            Some(_) => {}
        }
    }
    Ok(BuildTask { shape, block, r#where, direction: request.direction.map(facing_of), cells: None, marks: None, site: None, terrain: None }.into())
}

/** `rare.beyond`, when it says anything: what JavaScript takes for true. */
fn is_beyond(rare: &Scarce) -> bool {
    rare.beyond.as_deref().is_some_and(|beyond| !beyond.is_empty())
}

/** What to say of a rarity that lies where the bot is not (a world it can be sent to) or cannot go at all. */
fn out_of_reach(what: &str, rare: &Scarce, why: &str) -> String {
    let ending = if is_beyond(rare) { "it cannot be done yet" } else { "it has to be fetched there: say so, and that I go when they ask me to travel there, after which they can ask for it again" };
    format!("There is no way to get {what} {}: {} only comes from {}, and {why}. Send no task; tell the player {ending}.", if is_beyond(rare) { "for now" } else { "from here" }, rare.item, rare.r#where)
}

/**
 * What cannot be done right now, and what to tell the player instead of promising it: still
 * growing, just sown in this very turn, never sown, a long way off, or out of reach.
 */
fn stands_in_the_way(item: &str, obstacle: &Obstacle, context: &ValidationContext, waits: bool) -> String {
    let (crop, growing) = match obstacle {
        Obstacle::Scarce { rare } | Obstacle::Beyond { rare, .. } => {
            let what = if item == rare.item { rare.item.clone() } else { format!("{item} (it takes {})", rare.item) };
            if let Obstacle::Beyond { why, .. } = obstacle {
                return out_of_reach(&what, rare, why);
            }
            if let Some(searches) = context.searches {
                searches.offered(&rare.item);
            }
            return format!(
                "Getting {what} means a long search: {} only comes from {}, and none is in sight. I am not good at long searches yet: it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; only if they then say yes, send {{\"type\":\"search\",\"item\":\"{}\",\"count\":...}}.",
                rare.item, rare.r#where, rare.item
            );
        }
        Obstacle::NotReady { crop } => (*crop, true),
        Obstacle::NotSown { crop } => (*crop, false),
    };
    let block = &crop.block;
    let gives = grown_as(crop);
    let what = if item == gives { gives.to_string() } else { format!("{item} (it takes {gives})") };
    // The other tasks of the turn (the pen of a farm, say) still stand: only the one that needs
    // the harvest goes, or the model drops everything but the field.
    // What already grows here comes first: a second field sown in the same turn would not bring it any sooner.
    if growing {
        return format!("Nothing to do for now for {what}: the {gives} around here is sown and still growing. Send no task for it; tell the player it is not ripe yet and to ask again later.");
    }
    if context.sown.is_some_and(|sown| sown.borrow().contains(block)) {
        return format!("The {gives} sown in this turn needs time to grow: drop the task asking for {what}, keep the other tasks, and tell the player to ask for it later.");
    }
    let field = sowing(block, context);
    // Animals wait for their food (see food_grows): the field goes before them, they stay.
    if waits {
        return format!("No {gives} is growing around here yet. Add a field before this task ({field}) and keep every task: they wait for the {gives} to grow. Tell the player the animals come once it has grown.");
    }
    format!("No {gives} is growing around here, so there is none to harvest for {what}. A field has to be sown first ({field}), and then it takes time to grow: put the field in place of the task asking for {what}, keep the other tasks, and tell the player to ask again later.")
}

/**
 * What stands in the way of leading animals of a kind to a place, all of it at once: a small
 * model fixes one thing per answer, and has only so many answers before the player is told it
 * cannot be done.
 */
fn herd_problems(animal: &Livestock, to: &str, context: &ValidationContext) -> Vec<String> {
    let (world, data) = (context.world, context.data);
    let mut problems: Vec<String> = Vec::new();
    if resolve_place(to, context).is_err() {
        problems.push(format!("I know no place called \"{to}\" to lead the {} to.{}", several(&animal.mob), penning(context)));
    }
    // None in sight is no reason to refuse: they are looked for around, as prey is when hunting.
    let run = dry_run(&has(&animal.food, 1).into(), world, data, false, context.containers, None);
    if let Some(stuck) = run.result.stuck() {
        let obstacle = obstacle_to(stuck, world, &run.know);
        let food = animal.food.first().map_or("", String::as_str);
        if !food_grows(obstacle.as_ref(), context) {
            problems.push(match &obstacle {
                Some(obstacle) => format!("{} follow whoever holds {food}. {}", several(&animal.mob), stands_in_the_way(food, obstacle, context, true)),
                None => unobtainable(food, food, context),
            });
        }
    }
    problems
}

/**
 * Animals whose food is growing, or sown by an earlier task of this turn: accepted all the same.
 * When the bot gets to them the food is still growing, and the task ends waiting (TASK WAITING), so
 * the whole farm is asked for at once instead of the model having to split it across two answers.
 */
fn food_grows(obstacle: Option<&Obstacle>, context: &ValidationContext) -> bool {
    match obstacle {
        None | Some(Obstacle::Scarce { .. } | Obstacle::Beyond { .. }) => false,
        Some(Obstacle::NotReady { .. }) => true,
        Some(Obstacle::NotSown { crop }) => context.sown.is_some_and(|sown| sown.borrow().contains(&crop.block)),
    }
}

/** `JSON.stringify` of the call of a pattern, every field the model writes spelled out. */
fn call_of(pattern: &Pattern, args: Map<String, Value>) -> String {
    json!({ "type": "do", "pattern": pattern.name, "args": args, "at": null, "direction": null, "site": null, "terrain": null }).to_string()
}

static NO_PATTERNS: once_cell::sync::Lazy<IndexMap<String, Pattern>> = once_cell::sync::Lazy::new(IndexMap::new);

fn patterns_of<'a>(context: &ValidationContext<'a>) -> &'a IndexMap<String, Pattern> {
    context.patterns.unwrap_or(&NO_PATTERNS)
}

/** The task that makes a place to keep animals: the pattern whose marks include "center" ("pen.center"), when one is taught. */
fn penning(context: &ValidationContext) -> String {
    let places = if context.known_places.is_empty() { String::new() } else { format!(" Places I know: {}.", context.known_places.join(", ")) };
    for pattern in patterns_of(context).values() {
        let centred = pattern.structures.iter().flat_map(|structures| structures.values()).flat_map(|structure| structure.marks.iter().flat_map(|marks| marks.keys())).any(|mark| mark == "center");
        if !centred {
            continue;
        }
        let args: Map<String, Value> = pattern.params.iter().flat_map(|params| params.keys()).map(|name| (name.clone(), Value::Null)).collect();
        let task = call_of(pattern, args);
        return format!("{places} Add before this task {task}, and lead them to its centre: \"to\":\"{}.center\".", pattern.name);
    }
    if places.is_empty() {
        " Ask the player where they should go.".to_string()
    } else {
        format!("{places} Lead them to one of those.")
    }
}

/**
 * The task that sows a crop: a taught pattern that offers it among its choices, which finds
 * ground fit for it, or else a floor of it right where the bot stands.
 */
fn sowing(block: &str, context: &ValidationContext) -> String {
    let names = |name: &String| name == block || crop_named(name).is_some_and(|crop| crop.block == block);
    for pattern in patterns_of(context).values() {
        let Some(params) = &pattern.params else { continue };
        let choice = params.iter().find_map(|(name, param)| match param {
            Param::Choice(param) => param.choices.iter().find(|choice| names(choice)).map(|named| (name, named)),
            _ => None,
        });
        let Some((chosen, named)) = choice else { continue };
        let args: Map<String, Value> = params.keys().map(|name| (name.clone(), if name == chosen { json!(named) } else { Value::Null })).collect();
        return call_of(pattern, args);
    }
    format!("{{\"type\":\"build\",\"shape\":\"floor\",\"block\":\"{block}\",...}}")
}

/**
 * Why an item cannot be obtained, and above all what to ask for instead: the model reads this
 * and answers again, so a bare "no" only invites another wrong guess.
 */
fn unobtainable(item: &str, lacking: &str, context: &ValidationContext) -> String {
    let data = context.data;
    let start = format!("I have no way to obtain \"{item}\"");
    // A small model reaches for spawn eggs when it wants animals: point it at the live ones.
    let hatched = item.strip_suffix("_spawn_egg").filter(|mob| !mob.is_empty());
    if let Some(kept) = hatched.and_then(livestock_named) {
        // What leading them will take is said now, or the next answer is refused for it in turn.
        let before = herd_problems(kept, "pen.center", context);
        return format!(
            "{start}: spawn eggs cannot be had in survival. Living {} are found around and led to a place with {{\"type\":\"herd\",\"animal\":\"{}\",\"count\":...,\"to\":...}}, which also breeds them there when there are not enough.{}",
            several(&kept.mob),
            kept.mob,
            if before.is_empty() { String::new() } else { format!(" For it: {}", before.join(" ")) }
        );
    }
    // A pattern that is there to produce it: the way to get it exists, under another task.
    for pattern in patterns_of(context).values() {
        let makes = pattern.steps.iter().any(|step| as_script(step).is_some_and(|script| matches!(&script.ensures, Ensures::Has { has, .. } if has == item)));
        if makes {
            return format!("{start} with \"obtain\", but the pattern \"{}\" gets it: use {{\"type\":\"do\",\"pattern\":\"{}\",...}} instead.", pattern.name, pattern.name);
        }
    }
    // A block of the ground that never ends up in the bags as such: mining it gives something else.
    let gives: Vec<&str> = if data.is_block(item) { data.item_names().iter().filter(|other| *other != item && data.block_sources(other).iter().any(|source| source.block == item)).map(String::as_str).collect() } else { Vec::new() };
    if !gives.is_empty() {
        return format!(
            "{start}: it is a block in the ground, and mining it gives {}, not the block. Do not ask for what a thing is made of: ask for the finished thing the player wants (the tool, the armor, the ingot), in one \"obtain\", and the mining and smelting are worked out for you.",
            gives.join(" or ")
        );
    }
    if lacking != item {
        return format!("{start}: it needs \"{lacking}\", which does not come from crafting, mining, hunting or smelting. Asking for \"{lacking}\" will not work either: tell the player it cannot be done.");
    }
    format!("{start}: it does not come from crafting, mining, hunting or smelting (it may come from trading, fishing, looting or another dimension). Asking for what it is made of will not work either: tell the player it cannot be done.")
}

fn build_of(task: &Task) -> Option<&BuildTask> {
    match &task.work {
        Work::Build(build) => Some(build),
        _ => None,
    }
}

/** The frame a pattern asked for at a known spot is laid out in. */
fn frame_at(spot: Position, request: &DoRequest, context: &ValidationContext) -> Frame {
    Frame { origin: spot, facing: request.direction.map_or_else(|| context.world.facing(), facing_of) }
}

/**
 * Building right on a spot means removing what stands there. When the spot is known and in
 * sight, count now, and refuse before anything is said rather than once the bot is at it.
 */
fn clearing_problem(tasks: &[Task], request: &DoRequest, context: &ValidationContext) -> Option<String> {
    let (world, data) = (context.world, context.data);
    let first = tasks.iter().filter_map(build_of).find(|build| build.terrain.is_some())?;
    let (terrain, site) = (first.terrain?, first.site.as_ref()?);
    let footprint = site.footprint.filter(|_| site.exact)?;
    let spot = known_spot(&first.r#where, context)?;
    let mut taken: IndexSet<String> = IndexSet::new();
    for build in tasks.iter().filter_map(build_of) {
        let Shape::Boxes { boxes } = &build.shape else { continue };
        if build.site.as_ref().map(|other| &other.key) != Some(&site.key) {
            continue;
        }
        // Structures are written one cell per box.
        for filled in boxes {
            taken.insert(filled.from.map(|n| n.to_string()).join(","));
        }
    }
    let frame = frame_at(spot, request, context);
    let ground = GroundOf { block_at: |position| world.block_at(position), is_walk_through: |block: &str| data.is_walk_through(block) };
    let cells = terrain_cells(&ground, &frame, &footprint, &taken, terrain)?;
    if cells.len() as i64 <= CLEAR_LIMIT {
        return None;
    }
    Some(format!(
        "Building \"{}\" right there means changing {} blocks of what is already there, and I stop at {CLEAR_LIMIT}. Tell the player, and offer another spot or \"site\": null to use the nearest clear one.",
        request.pattern,
        cells.len()
    ))
}

/** Where a build was asked for, when that is known before going there. */
fn known_spot(r#where: &BuildLocation, context: &ValidationContext) -> Option<Position> {
    let world = context.world;
    match r#where {
        BuildLocation::Here => Some(world.position()),
        BuildLocation::Player { player } => world.player_position(player),
        BuildLocation::Place { place } => context.place_of(place),
        BuildLocation::Block { blocks } => world.nearest_block(blocks),
        BuildLocation::Room => None,
    }
}

/**
 * Building right on a spot removes what stands there, and what stands there may be what was
 * just planted: a field, a square of saplings. Nobody means that by "a bit further": it is
 * refused, and the nearest clear spot offered instead.
 */
fn planted_problem(tasks: &[Task], request: &DoRequest, context: &ValidationContext) -> Option<String> {
    let world = context.world;
    let first = tasks.iter().filter_map(build_of).find(|build| build.site.as_ref().is_some_and(|site| site.exact && site.footprint.is_some()))?;
    let footprint = first.site.as_ref()?.footprint?;
    let spot = known_spot(&first.r#where, context)?;
    let frame = frame_at(spot, request, context);
    let (min, max) = (footprint.min, footprint.max);
    let mut planted: IndexSet<&str> = IndexSet::new();
    for right in min[0]..=max[0] {
        for forward in min[2]..=max[2] {
            for up in 0..=max[1].max(1) {
                if let Some(crop) = crop_of_block(&world.block_at(to_world(&frame, right, up, forward)).unwrap_or_default()) {
                    planted.insert(&crop.block);
                }
            }
        }
    }
    if planted.is_empty() {
        return None;
    }
    Some(format!(
        "Building \"{}\" right there (\"site\":\"exact\") would tear out what is planted there ({}). Leave \"site\" null: it then goes on the nearest clear spot beside it. Keep \"exact\" only if the player asked for what is planted there to be replaced.",
        request.pattern,
        planted.into_iter().collect::<Vec<_>>().join(", ")
    ))
}

/**
 * What the place itself refuses, seen before anything is promised rather than once the task is
 * on: no ground to build on (water every way), or daylight where what is planted only holds in
 * the dark. Only for a spot known now, and laid out as the engine will lay it out.
 */
fn place_problem(tasks: &[Task], request: &DoRequest, context: &ValidationContext) -> Option<String> {
    let (world, data) = (context.world, context.data);
    let first = tasks.iter().filter_map(build_of).find(|build| build.site.as_ref().is_some_and(|site| site.footprint.is_some()))?;
    let site = first.site.as_ref()?;
    let footprint = site.footprint.filter(|_| !site.exact)?;
    let spot = known_spot(&first.r#where, context)?;
    let facing = request.direction.map_or_else(|| world.facing(), facing_of);
    let ground = GroundOf { block_at: |position| world.block_at(position), is_walk_through: |block: &str| data.is_walk_through(block) };
    let Some(origin) = choose_site(&ground, spot, facing, &footprint, SITE_RADIUS, None) else {
        return Some(format!("There is no ground to put \"{}\" on around there: it is water every way. Send no task for it; tell the player it has to be asked for from dry land.", request.pattern));
    };
    let block = first.block.as_deref().filter(|block| !block.is_empty())?;
    if !matches!(first.shape, Shape::Space { .. }) && knowledge_of(data).dim.contains_key(block) {
        let cells = shape_cells(&first.shape, &Frame { origin, facing }, block, data.is_walk_through(block));
        let wanted: Vec<Condition> = cells.iter().map(|planned| Atom::Block { at: planned.at(), blocks: planned.accept.clone().unwrap_or_else(|| vec![planned.block.clone()]) }.into()).collect();
        let result = dry_run(&all(wanted), world, data, false, context.containers, None).result;
        if matches!(result.stuck(), Some(Atom::Dim { .. })) {
            return Some(format!("It is too bright there for {block}: it only holds in the dark (a cave, a room with no torch close by) or on podzol or mycelium. Send no task for it; tell the player."));
        }
    }
    None
}

/** A pattern asked for by name: the tasks it stands for. */
fn resolve_pattern(request: &DoRequest, context: &ValidationContext) -> Result<Vec<Task>, String> {
    let library = patterns_of(context);
    let name = js::one_word(&request.pattern);
    let Some(pattern) = library.get(&name) else {
        let known = if library.is_empty() { "none yet".to_string() } else { library.keys().map(String::as_str).collect::<Vec<_>>().join(", ") };
        return Err(format!("I know no pattern called \"{}\". Patterns: {known}.", request.pattern));
    };
    // What the pattern cannot do without and the call does not give: the player is asked, nothing is made up.
    let missing = missing_params(pattern, &request.args);
    if !missing.is_empty() {
        let wanted: Vec<String> = missing
            .iter()
            .filter_map(|name| pattern.params.as_ref().and_then(|params| params.get(name)).map(|param| (name, param)))
            .map(|(name, param)| {
                let doc = param.doc().filter(|doc| !doc.is_empty()).map(|doc| format!("{}: ", doc.strip_suffix('.').unwrap_or(doc))).unwrap_or_default();
                format!("\"{name}\" ({doc}{})", range_of(param))
            })
            .collect();
        return Err(format!(
            "\"{name}\" has no usual value for {}. If the player said it, write it in \"args\". If they did not, send no \"{name}\" task now: ask them for it in \"reply\", and send the task once they have answered.",
            wanted.join(" and ")
        ));
    }
    // Every step goes through the check a task of a turn goes through, dry run included.
    let resolve = |step: &PlainRequest, places: &[String]| resolve_task(step, &context.knowing(context.known_places.iter().chain(places).cloned().collect()));
    let expansion = expand(
        pattern,
        &request.args,
        &ExpandContext {
            data: context.data,
            library,
            at: request.at.clone(),
            direction: request.direction.map(facing_of),
            exact: request.site == Some(schema::Site::Exact),
            terrain: request.terrain.and_then(|terrain| Terrain::parse(terrain.as_str())),
            resolve: &resolve,
            places: Vec::new(),
            clock: None,
        },
        0,
    );
    match expansion {
        Ok(expanded) => match clearing_problem(&expanded.tasks, request, context).or_else(|| planted_problem(&expanded.tasks, request, context)).or_else(|| place_problem(&expanded.tasks, request, context)) {
            Some(problem) => Err(problem),
            None => Ok(expanded.tasks),
        },
        // Wrong arguments are the caller's doing; anything else is the pattern's.
        Err(errors) => Err(errors.into_iter().map(|error| if error.path == "/args" { error.message } else { format!("\"{name}\" cannot be done here ({}): {}", error.path, error.message) }).collect::<Vec<_>>().join(" ")),
    }
}

/** Whether something was written there: not null, and more than spaces. */
fn written(text: &Option<String>) -> Option<&str> {
    text.as_deref().filter(|text| !js::trim(text).is_empty())
}

/**
 * One task of a turn, other than the call of a pattern, turned into a task of the engine; or what
 * the model is told instead. The call of a pattern is several tasks: `validate_turn` sees to it.
 */
pub fn resolve_task(request: &PlainRequest, context: &ValidationContext) -> Result<Task, String> {
    let (data, world) = (context.data, context.world);
    let player = context.player;
    match request {
        TaskRequest::Obtain(request) => {
            let items = match resolve_item(&request.item, data) {
                ItemResolution::Found { items } => items,
                ItemResolution::Unknown { suggestions } => return Err(unknown_item(&request.item, &suggestions)),
            };
            let Some(first) = items.first().cloned() else { return Err(unknown_item(&request.item, &[])) };
            if request.count.is_some_and(|count| count < 1) {
                return Err(format!("count for \"{}\" must be at least 1.", request.item));
            }
            let count = request.count.unwrap_or_else(|| default_count(&first, data));
            // Dry run: is there any way at all to produce this? It says nothing about
            // whether the resource exists nearby, only the executor finds that out.
            let run = dry_run(&has(&items, count).into(), world, data, false, context.containers, None);
            if let Some(stuck) = run.result.stuck() {
                if let Some(obstacle) = obstacle_to(stuck, world, &run.know) {
                    return Err(stands_in_the_way(&first, &obstacle, context, false));
                }
                let lacking = match stuck {
                    Atom::Has { items, .. } => items.first().unwrap_or(&first),
                    _ => &first,
                };
                return Err(unobtainable(&first, lacking, context));
            }
            Ok(ObtainTask { items, count, trees: request.trees, felled: None, stumps: None }.into())
        }
        TaskRequest::Give(schema::ItemRequest { item, count }) | TaskRequest::Store(schema::StoreRequest { item, count, .. }) => {
            if count.is_some_and(|count| count < 1) {
                return Err(format!("count for \"{item}\" must be at least 1."));
            }
            let items = if EVERYTHING.contains(&js::trim(item).to_lowercase().as_str()) {
                ItemSelection::All
            } else {
                match resolve_item(item, data) {
                    ItemResolution::Found { items } => ItemSelection::Items(items),
                    ItemResolution::Unknown { suggestions } => return Err(unknown_item(item, &suggestions)),
                }
            };
            if let TaskRequest::Store(request) = request {
                let asked = request.into.as_deref().map(|into| js::trim(into).to_lowercase().replace(' ', "_")).unwrap_or_default();
                let mut into: Option<String> = None;
                if asked == "ender" || asked == "ender_chest" {
                    // Only one the bot knows: placed by it, or opened: there is no way to find one by looking.
                    let known = context.containers.map(|containers| containers.containers(&world.whereabouts(None).dimension).iter().any(|record| record.block == "ender_chest"));
                    if known == Some(false) {
                        return Err("I know no ender chest to put things in: one has to be placed first (a \"build\" of \"ender_chest\" if you carry one) or pointed at with \"take\". Say so, or send \"into\": null for an ordinary chest.".to_string());
                    }
                    into = Some("ender".to_string());
                } else if asked == "player" {
                    let Some(player) = context.speaker() else { return Err("store with \"into\":\"player\" needs a player at whose side the chest is, and nobody is talking to me.".to_string()) };
                    if world.player_position(player).is_none() {
                        return Err(format!("{player} is not in sight, so \"the chest at their side\" is nowhere: name a place you know, or send \"into\": null."));
                    }
                    into = Some("player".to_string());
                } else if !asked.is_empty() {
                    into = Some(resolve_place(request.into.as_deref().unwrap_or(""), context).map_err(|place| place.error)?);
                }
                return Ok(StoreTask { items, count: *count, into, player: player.map(str::to_string) }.into());
            }
            let Some(player) = context.speaker() else { return Err("give needs a player to give to, and nobody is talking to me.".to_string()) };
            Ok(GiveTask { items, count: *count, player: player.to_string() }.into())
        }
        TaskRequest::Come {} => match context.speaker() {
            Some(player) => Ok(ComeTask { player: player.to_string() }.into()),
            None => Err("come needs a player to go to, and nobody is talking to me.".to_string()),
        },
        TaskRequest::Goto(request) => {
            if let Some(dimension) = world_named(&place_key(&request.place)) {
                let name = dimension.replace('_', " ");
                if world.whereabouts(None).dimension == dimension {
                    return Err(format!("I am already in {name}. Send no task and say so."));
                }
                let portals = context.places.map(Portals);
                let result = dry_run(&Atom::In { dimension: dimension.to_string() }.into(), world, data, false, context.containers, portals.as_ref().map(|portals| portals as &dyn Places)).result;
                if !result.ok() {
                    return Err(format!(
                        "I know of no portal to {name} that I can walk to from here (none in sight, none remembered in this world). Send no task: tell the player, and offer to build one if you were taught a pattern for it, or to be shown the way."
                    ));
                }
                return Ok(TravelTask { dimension: dimension.to_string() }.into());
            }
            match resolve_place(&request.place, context) {
                Ok(place) => Ok(GotoTask { place }.into()),
                Err(place) => Err(place.error),
            }
        }
        TaskRequest::Mark(request) => {
            let place = place_key(&request.place);
            if place.is_empty() {
                Err("mark needs a place name.".to_string())
            } else {
                Ok(MarkTask { place }.into())
            }
        }
        TaskRequest::Locate(request) => {
            let Some(seed) = context.seed else {
                return Err("The seed tools are off, so nothing can be found from the seed. Send no task; tell the player they can turn them on in the interface (seed_tools, and the seed of the world in world_seed).".to_string());
            };
            let kinds = seed.kinds();
            let wanted = js::one_word(&request.what);
            // "monument" is "ocean_monument": a word that ends or starts exactly one kind is that kind.
            let matches: Vec<String> = if kinds.contains(&wanted) { vec![wanted.clone()] } else { kinds.iter().filter(|kind| kind.ends_with(&format!("_{wanted}")) || kind.starts_with(&format!("{wanted}_"))).cloned().collect() };
            if matches.len() != 1 {
                let could = if matches.len() > 1 { format!(" (it could be {})", matches.join(" or ")) } else { String::new() };
                return Err(format!("\"{}\" is not something the seed can find{could}. It finds: {}. Send one of those, or send no task and say so.", request.what, kinds.join(", ")));
            }
            // The lowest and highest a block of the world can be.
            if let Some(y) = request.y.filter(|y| !(-64..=319).contains(y)) {
                return Err(format!("\"y\": {y} is not a height of the world: between -64 and 319, or null to stay on the ground."));
            }
            Ok(LocateTask { what: matches.into_iter().next().unwrap_or(wanted), go: request.go || request.y.is_some(), y: request.y }.into())
        }
        TaskRequest::Take(request) => {
            if request.count.is_some_and(|count| count < 1) {
                return Err("count must be at least 1.".to_string());
            }
            let mut items: Option<Vec<ItemName>> = None;
            if let Some(item) = written(&request.item) {
                match resolve_item(item, data) {
                    ItemResolution::Found { items: found } => items = Some(found),
                    ItemResolution::Unknown { suggestions } => return Err(unknown_item(item, &suggestions)),
                }
            }
            let mut place: Option<String> = None;
            if let Some(asked) = written(&request.place) {
                let word = js::trim(asked).to_lowercase();
                if matches!(word.as_str(), "ender" | "ender chest" | "ender_chest") {
                    // The nearest ender chest in sight: opening one is how the bot comes to know it.
                    place = Some("ender".to_string());
                } else if word == "player" {
                    let Some(player) = context.speaker() else { return Err("take with \"place\":\"player\" needs a player at whose side the chest is, and nobody is talking to me.".to_string()) };
                    if world.player_position(player).is_none() {
                        return Err(format!("{player} is not in sight, so \"the chest at their side\" is nowhere: name a place you know, or send \"place\": null for the nearest chest."));
                    }
                    place = Some("player".to_string());
                } else {
                    // A word that names no place ("nearest", "east") is the model asking for the chest next to it: say how.
                    place = Some(resolve_place(asked, context).map_err(|place| if place.unknown { format!("{} For the chest nearest to you, send \"place\": null.", place.error) } else { place.error })?);
                }
            }
            Ok(TakeTask { items, count: request.count, place, player: player.map(str::to_string) }.into())
        }
        TaskRequest::Reserve(request) => {
            let (asked_item, asked_place) = (written(&request.item), written(&request.place));
            if asked_item.is_none() && asked_place.is_none() {
                return Err("reserve needs an item, a place, or both: what may not be taken out of chests, or where.".to_string());
            }
            let mut item: Option<ItemName> = None;
            if let Some(asked) = asked_item {
                let found = match resolve_item(asked, data) {
                    ItemResolution::Found { items } => items,
                    ItemResolution::Unknown { suggestions } => return Err(unknown_item(asked, &suggestions)),
                };
                if found.len() > 1 {
                    return Err(format!("reserve names one item exactly, and \"{asked}\" stands for several ({}...): send one reserve per item.", found.iter().take(4).map(String::as_str).collect::<Vec<_>>().join(", ")));
                }
                item = found.into_iter().next();
            }
            let mut place: Option<String> = None;
            if let Some(asked) = asked_place {
                if js::trim(asked).to_lowercase() == "player" {
                    let Some(player) = context.speaker() else { return Err("reserve with \"place\":\"player\" needs a player at whose side the chest is, and nobody is talking to me.".to_string()) };
                    if world.player_position(player).is_none() {
                        return Err(format!("{player} is not in sight, so \"the chest at their side\" is nowhere. If they spoke of an item (\"the diamonds\"), send it as \"item\" with \"place\": null; if of a chest, ask them to come to it."));
                    }
                    place = Some("player".to_string());
                } else {
                    place = Some(resolve_place(asked, context).map_err(|place| place.error)?);
                }
            }
            Ok(ReserveTask { item, place, allowed: request.allowed, player: player.map(str::to_string) }.into())
        }
        TaskRequest::Explore {} => Ok(Task::new(Work::Explore)),
        TaskRequest::Breed(request) => {
            let Some(animal) = livestock_named(&request.animal) else {
                return Err(format!("\"{}\" is not an animal I know how to breed. I breed: {}.", request.animal, LIVESTOCK.iter().map(|kept| kept.mob.as_str()).collect::<Vec<_>>().join(", ")));
            };
            if request.count.is_some_and(|count| count < 1) {
                return Err("count for \"breed\" is a number of pairs, at least 1.".to_string());
            }
            // Where they are bred, settled here once and kept in the task: where an earlier task of this
            // turn leads them (they will be there by then), else a place known to hold a pair of them,
            // else around the bot. The engine counts them there, and nowhere else.
            let led_to = context.herded.and_then(|herded| herded.borrow().get(&animal.mob).cloned());
            let herded = led_to.is_some();
            let kept = led_to.or_else(|| context.known_places.iter().find(|name| context.place_of(name).is_some_and(|at| world.creatures(&animal.mob, Some(at), PEN_REACH as f64).adults >= 2)).cloned());
            let adults = match &kept {
                Some(kept) if !herded => world.creatures(&animal.mob, context.place_of(kept), PEN_REACH as f64),
                _ => world.creatures(&animal.mob, None, HERD_RANGE),
            }
            .adults;
            // As for the food: the task that brings them is said, to go before this one, rather than giving up on the breed.
            if adults < 2 && !herded {
                return Err(format!(
                    "Breeding takes two grown {}, and I see {adults} around. Add before this task {{\"type\":\"herd\",\"animal\":\"{}\",\"count\":2,\"to\":...}}, which finds them around and leads them to a named place (a pen built with \"do\" has \"pen.center\"), and keep this task.",
                    several(&animal.mob),
                    animal.mob
                ));
            }
            let pairs = if herded { request.count.unwrap_or(1) } else { request.count.unwrap_or(1).min(adults.div_euclid(2)) };
            let run = dry_run(&has(&animal.food, pairs * 2).into(), world, data, false, context.containers, None);
            if let Some(stuck) = run.result.stuck() {
                let obstacle = obstacle_to(stuck, world, &run.know);
                let food = animal.food.first().map_or("", String::as_str);
                if !food_grows(obstacle.as_ref(), context) {
                    return Err(match &obstacle {
                        Some(obstacle) => format!("{} are fed with {food} to breed. {}", several(&animal.mob), stands_in_the_way(food, obstacle, context, true)),
                        None => unobtainable(food, food, context),
                    });
                }
            }
            Ok(BreedTask { mob: animal.mob.clone(), pairs, place: kept, goal: None }.into())
        }
        TaskRequest::Herd(request) => {
            let Some(animal) = livestock_named(&request.animal) else {
                return Err(format!("\"{}\" is not an animal I know how to lead. I lead: {}.", request.animal, LIVESTOCK.iter().map(|kept| kept.mob.as_str()).collect::<Vec<_>>().join(", ")));
            };
            if request.count.is_some_and(|count| count < 1) {
                return Err("count for \"herd\" must be at least 1.".to_string());
            }
            let problems = herd_problems(animal, &request.to, context);
            let place = match resolve_place(&request.to, context) {
                Ok(place) if problems.is_empty() => place,
                _ => return Err(problems.join(" ")),
            };
            if let Some(herded) = context.herded {
                herded.borrow_mut().insert(animal.mob.clone(), place.clone());
            }
            Ok(HerdTask { mob: animal.mob.clone(), count: request.count.unwrap_or(2), place }.into())
        }
        TaskRequest::Search(request) => {
            let items = match resolve_item(&request.item, data) {
                ItemResolution::Found { items } => items,
                ItemResolution::Unknown { suggestions } => return Err(unknown_item(&request.item, &suggestions)),
            };
            let first = items.first().cloned().unwrap_or_else(|| request.item.clone());
            if request.count.is_some_and(|count| count < 1) {
                return Err(format!("count for \"{}\" must be at least 1.", request.item));
            }
            let know = knowledge_of(data);
            let Some(rare) = scarce_behind(&items, &know) else {
                // Sent to "obtain" only when that can be done: a refusal that leads to another teaches nothing.
                let result = dry_run(&has(&items, 1).into(), world, data, false, context.containers, None).result;
                if let Some(stuck) = result.stuck().filter(|stuck| obstacle_to(stuck, world, &know).is_none()) {
                    let lacking = match stuck {
                        Atom::Has { items, .. } => items.first().unwrap_or(&first),
                        _ => &first,
                    };
                    return Err(unobtainable(&first, lacking, context));
                }
                return Err(format!("\"search\" is only for what is not found around here and takes a long search far away. For \"{first}\", use {{\"type\":\"obtain\",\"item\":\"{first}\",...}}."));
            };
            if let Some(why) = why_beyond(rare, &world.whereabouts(None).dimension) {
                return Err(out_of_reach(&first, rare, &why));
            }
            // Never on the bot's own initiative: the player has to have been told, and to have answered.
            if let Some(searches) = context.searches.filter(|searches| !searches.agreed(&rare.item)) {
                searches.offered(&rare.item);
                return Err(format!(
                    "The player has not agreed to a search yet. {} only comes from {}: finding it means a long search, which I am not good at yet, and it can take a long time and find nothing. Send no task. Tell the player so and ask whether to go looking anyway; send \"search\" only once they have answered yes.",
                    rare.item, rare.r#where
                ));
            }
            let count = request.count.unwrap_or_else(|| default_count(&first, data));
            let result = dry_run(&has(&items, count).into(), world, data, true, context.containers, None).result;
            if !result.ok() {
                return Err(unobtainable(&first, &first, context));
            }
            Ok(SearchTask { items, count }.into())
        }
        TaskRequest::Build(request) => resolve_build(request, context),
        // Never handed here: a pattern is several tasks, and `validate_turn` and `expand` lay it out themselves.
        TaskRequest::Do(request) => Err(format!("\"{}\" is a pattern: it is several tasks, not one.", request.pattern)),
        TaskRequest::Dig(request) => {
            let room = RoomSpec { width: request.width, length: request.length, height: request.height, depth: request.depth.unwrap_or(0) };
            if let Some(problem) = room_problem(&room) {
                return Err(problem);
            }
            let r#where = resolve_dig_location(request.at.as_deref(), context)?;
            // Looked at from where the digging starts, when that is known now: a room has to be under ground.
            let origin = match &r#where {
                DigLocation::Here => Some(world.position()),
                DigLocation::Player { player } => world.player_position(player),
                DigLocation::Place { place } => context.place_of(place),
                DigLocation::Block { .. } => None,
            };
            if let Some(start) = origin {
                let site = Site { origin: start, facing: request.direction.map_or_else(|| world.facing(), facing_of) };
                let solid = covers_of(world);
                if let Some(open) = under_ground(&room, &site, &solid) {
                    return Err(open_ground_problem(&room, &open));
                }
                let block_at = |position| world.block_at(position);
                if let Some(wet) = liquid_beside(&room, &site, block_at) {
                    let fine: Vec<Facing> = [Facing::North, Facing::East, Facing::South, Facing::West]
                        .into_iter()
                        .filter(|facing| *facing != site.facing && under_ground(&room, &Site { origin: start, facing: *facing }, &solid).is_none() && liquid_beside(&room, &Site { origin: start, facing: *facing }, block_at).is_none())
                        .collect();
                    let instead = match fine.first() {
                        Some(first) => format!("Towards {} there is none: send \"direction\": \"{first}\", and tell the player why.", fine.iter().map(|facing| facing.as_str()).collect::<Vec<_>>().join(" or ")),
                        None => "Every way from here meets some: ask the player for another spot.".to_string(),
                    };
                    return Err(format!("{} lies right beside where the room would be dug {} (at {} {} {}): digging would let it in. {instead}", wet.liquid, site.facing, wet.at.x, wet.at.y, wet.at.z));
                }
            }
            Ok(DigTask { room, r#where, direction: request.direction.map(facing_of), site: None }.into())
        }
    }
}

fn resolve_stance(stance: schema::Stance, player: Option<&str>) -> Result<Option<Stance>, String> {
    let speaker = player.filter(|player| !player.is_empty());
    let nobody = || format!("stance \"{stance}\" needs a player, and nobody is talking to me.");
    match stance {
        schema::Stance::Keep => Ok(None),
        schema::Stance::Free => Ok(Some(Stance::Free)),
        schema::Stance::Stay => Ok(Some(Stance::Stay)),
        schema::Stance::Follow => speaker.map(|player| Some(Stance::Follow { player: player.to_string() })).ok_or_else(nobody),
        schema::Stance::Guard => speaker.map(|player| Some(Stance::Guard { player: player.to_string() })).ok_or_else(nobody),
    }
}

/** Check a turn against the game before anything is said or done. No LLM involved. */
pub fn validate_turn(turn: &Turn, context: &ValidationContext) -> Validation {
    let mut errors: Vec<String> = Vec::new();
    let mut tasks: Vec<Task> = Vec::new();
    if turn.tasks.len() > MAX_TASKS {
        errors.push(format!("At most {MAX_TASKS} tasks per turn."));
    }
    // What is picked for one task holds for the next: the same wood, the same colour all along.
    let (choices, sown, herded) = (RefCell::new(Choices::new()), RefCell::new(IndexSet::new()), RefCell::new(IndexMap::new()));
    let mut context: ValidationContext = context.clone();
    context.choices = Some(context.choices.unwrap_or(&choices));
    context.sown = Some(context.sown.unwrap_or(&sown));
    context.herded = Some(context.herded.unwrap_or(&herded));
    // A `mark` earlier in the same turn makes its place known to the tasks after it.
    let mut known_places = context.known_places.clone();
    let mut kept: Vec<TaskRequest> = Vec::new();
    // Places that what is built earlier in this turn will stand on.
    let mut built_this_turn: IndexSet<String> = IndexSet::new();
    for request in turn.tasks.iter().take(MAX_TASKS) {
        // "exact" clears what stands at the spot: there, it would be what this very turn builds first.
        if let TaskRequest::Do(done) = request {
            if let Some(at) = done.at.as_ref().filter(|at| done.site == Some(schema::Site::Exact) && built_this_turn.contains(*at)) {
                errors.push(format!("\"site\":\"exact\" at \"{at}\" would tear down what an earlier task of this turn builds there. Leave \"site\" null: the {} goes on clear ground nearby.", done.pattern));
                continue;
            }
        }
        let scoped = context.knowing(known_places.clone());
        let resolved = match request {
            TaskRequest::Do(done) => resolve_pattern(done, &scoped),
            plain => resolve_task(plain, &scoped).map(|task| vec![task]),
        };
        let accepted = match resolved {
            Ok(accepted) => accepted,
            Err(refusal) => {
                errors.push(refusal);
                continue;
            }
        };
        kept.push(request.clone());
        // What a task accepted in this turn tells the tasks after it, whether written by the model or
        // expanded from a pattern: the field of a farm counts as sown for the animals that follow it.
        for task in accepted {
            match &task.work {
                Work::Mark(mark) => known_places.push(mark.place.clone()),
                Work::Build(build) => {
                    // A field laid out in this turn: what it is sown with is not there to harvest yet.
                    if let (Shape::Floor { .. }, Some(block)) = (&build.shape, build.block.as_ref().filter(|block| !block.is_empty())) {
                        if CROPS.iter().any(|crop| crop.plot.is_some() && crop.block == *block) {
                            if let Some(sown) = context.sown {
                                sown.borrow_mut().insert(block.clone());
                            }
                        }
                    }
                    // The marks of what it builds are places for the tasks after it.
                    for mark in build.marks.iter().flatten() {
                        known_places.push(mark.place.clone());
                    }
                    for mark in build.marks.iter().flatten() {
                        built_this_turn.insert(mark.place.clone());
                    }
                    // A shelter built earlier in the same turn has an inside the next tasks can be sent to.
                    if matches!(build.shape, Shape::Box { hollow: true, .. }) && !known_places.iter().any(|place| place == INSIDE) {
                        known_places.extend([INSIDE.to_string(), OUTSIDE.to_string()]);
                    }
                }
                _ => {}
            }
            tasks.push(task);
        }
    }
    match resolve_stance(turn.stance, context.player) {
        Ok(stance) if errors.is_empty() => Ok(Validated { tasks, stance }),
        Ok(_) => Err(Refused { errors, kept }),
        Err(refusal) => {
            errors.push(refusal);
            Err(Refused { errors, kept })
        }
    }
}
