// ---- builds: a shape laid out into cells, once, then made true cell by cell -----
use indexmap::{IndexMap, IndexSet};
use vocab::chests::CONTAINER_BLOCKS;
use vocab::js;
use vocab::places::landmark_kind_of;
use vocab::room::room_frame;
use vocab::shapes::{dark_floors, order_cells, shape_cells, space_cells, to_world, torch_cells, Frame, PlannedCell, Shape, SpaceMode, BUILD_LIMITS};
use vocab::site::{choose_site, terrain_cells, GroundOf, CLEAR_LIMIT, SITE_RADIUS};
use vocab::{BuildSite, BuildTask, LandmarkSource, Position, TaskBlockReason, Work, INSIDE, OUTSIDE};

use super::tasks::{is_filler, Pursuit, SETTLE_MS};
use super::{cell, CellWork, Engine, Run};
use crate::model::{all, key, Atom, ChangedCell, Condition, Target, UsedOn, AIR};
use crate::spots::{free_spot, hearth, inside_portal_frame};
use crate::verdict::{blocked, Verdict};

/** How far from a shelter its "outside" spot is: room for a field or a pen. */
const CLEARANCE: i64 = 12;
/** How many times a lit space is looked at again for corners still dark. */
const LIGHT_ROUNDS: usize = 2;

/** `Math.round` of the mean of a coordinate over cells. */
fn middle<T>(cells: &[T], pick: impl Fn(&T) -> i64) -> i64 {
    js::round(cells.iter().map(&pick).sum::<i64>() as f64 / cells.len() as f64) as i64
}

impl Engine {
    /**
     * The ground a crop floor is best laid on: the crop's own ground, and whatever an item used on
     * it turns into that ground (earth, for farmland). `None` for anything else.
     */
    fn soil_for(&self, task: &BuildTask) -> Option<IndexSet<String>> {
        let block = task.block.as_ref().filter(|block| !block.is_empty())?;
        if !matches!(task.shape, Shape::Floor { .. }) {
            return None;
        }
        let ground = self.know.grows_on.get(block).filter(|ground| !ground.is_empty())?;
        let workable = self.know.uses.iter().flat_map(|entry| match (&entry.change, &entry.on) {
            (Some(change), UsedOn::Blocks(on)) if change.cell == ChangedCell::Itself && change.into.iter().any(|block| ground.contains(block)) => on.clone(),
            _ => Vec::new(),
        });
        Some(ground.iter().cloned().chain(workable).collect())
    }

    /**
     * Lay a build out into cells, once, when the task starts. `Err` when there are no cells to
     * come back with: the task ended there, blocked, cancelled, or done another way (a room filled back).
     */
    async fn lay_out(&self, task: &BuildTask, run: &Run) -> Result<Vec<PlannedCell>, Verdict> {
        let (data, world, rooms) = (&self.deps.data, &self.deps.world, &self.deps.rooms);
        let site = task.site.as_ref();
        let ground = GroundOf { block_at: |position: Position| world.block_at(position), is_walk_through: |block: &str| data.is_walk_through(block) };
        let frame: Frame = if let Some(r#where) = task.r#where.as_dig() {
            if let Some(frame) = site.and_then(|site| site.frame) {
                frame
            } else {
                let arrival = self.go_to_location(&r#where, run).await;
                if arrival != Verdict::Done {
                    return Err(arrival);
                }
                let mut frame = Frame { origin: world.position(), facing: task.direction.unwrap_or_else(|| world.facing()) };
                // "Right there": the frame sits on the spot that was named, not on where the bot stopped near it.
                let named = if site.is_some_and(|site| site.exact) { self.spot_of(&task.r#where) } else { None };
                if let Some(named) = named {
                    frame = Frame { origin: named, facing: frame.facing };
                }
                // Otherwise what a pattern builds goes where there is room for all of it, not on top of what is there.
                else if let Some(footprint) = site.and_then(|site| site.footprint.as_ref()) {
                    let soil = self.soil_for(task);
                    let origin = choose_site(&ground, frame.origin, frame.facing, footprint, SITE_RADIUS, soil.as_ref());
                    // Water every way: saying so beats laying a field out on a lake and walking at its bed.
                    let Some(origin) = origin else { return Err(blocked(TaskBlockReason::NoGround, task.block.as_deref().filter(|block| !block.is_empty() && *block != "air").unwrap_or("that"), "")) };
                    if origin.x != frame.origin.x || origin.z != frame.origin.z {
                        let moved = self.pursue(Atom::Near { to: Target::Pos(origin), within: 1.0 }.into(), run, Pursuit::about("a clear spot")).await;
                        if moved == Verdict::Cancelled {
                            return Err(moved);
                        }
                        // A clear spot no walk leads to (down a cliff, across water): the build goes where
                        // the bot stands, and clears what is in its way there.
                        frame = if moved == Verdict::Done { Frame { origin, facing: frame.facing } } else { Frame { origin: world.position(), facing: frame.facing } };
                    }
                }
                // The other builds of the same pattern, still to come, are laid out in this very frame.
                if let Some(shared) = site.map(|site| &site.key).filter(|shared| !shared.is_empty()) {
                    for queued in self.queue.borrow_mut().iter_mut() {
                        if let Work::Build(build) = &mut queued.work {
                            if let Some(site) = build.site.as_mut().filter(|site| site.key == *shared) {
                                site.frame = Some(frame);
                            }
                        }
                    }
                    // Saved at once: a restart in the middle of the build carries on in this frame, not in one taken from wherever the bot stands then.
                    self.persist();
                }
                frame
            }
        } else {
            let Some(record) = rooms.last() else { return Err(blocked(TaskBlockReason::NoRoom, "room", "")) };
            room_frame(&record.room, &record.site)
        };
        // The named spots of a pattern become places, for the steps that come after the build.
        for mark in task.marks.iter().flatten() {
            let at = to_world(&frame, mark.at[0], mark.at[1], mark.at[2]);
            self.deps.places.set(&mark.place, at, Some(world.whereabouts(Some(at))), Some(LandmarkSource::Pattern));
        }

        let cells: Vec<PlannedCell> = if let (Some(terrain), Some(BuildSite { key: shared, footprint: Some(footprint), .. })) = (task.terrain, site) {
            // Making room: everything in the footprint that the builds to come do not decide on themselves.
            let mut taken: IndexSet<String> = IndexSet::new();
            for queued in self.queue.borrow().iter() {
                let Work::Build(build) = &queued.work else { continue };
                let Shape::Boxes { boxes } = &build.shape else { continue };
                if build.site.as_ref().map(|site| &site.key) != Some(shared) {
                    continue;
                }
                for boxed in boxes {
                    for right in boxed.from[0].min(boxed.to[0])..=boxed.from[0].max(boxed.to[0]) {
                        for up in boxed.from[1].min(boxed.to[1])..=boxed.from[1].max(boxed.to[1]) {
                            for forward in boxed.from[2].min(boxed.to[2])..=boxed.from[2].max(boxed.to[2]) {
                                taken.insert(format!("{right},{up},{forward}"));
                            }
                        }
                    }
                }
            }
            let Some(found) = terrain_cells(&ground, &frame, footprint, &taken, terrain) else { return Err(blocked(TaskBlockReason::Unreachable, "the spot to clear", "")) };
            if found.len() as i64 > CLEAR_LIMIT {
                return Err(blocked(TaskBlockReason::TooBig, format!("{} blocks to clear", found.len()), ""));
            }
            found
        } else if task.shape == (Shape::Space { mode: SpaceMode::Light }) {
            // Lit is what the bot sees as lit: the space it stands in (or the one it was sent to), whatever dug it.
            let Some(space) = world.open_space(frame.origin, BUILD_LIMITS.cells) else { return Err(blocked(TaskBlockReason::TooBig, "space", "")) };
            if space.is_empty() {
                return Err(blocked(TaskBlockReason::NoSpace, "space", ""));
            }
            torch_cells(&space, |position| world.light_at(position), frame.origin)
        } else if matches!(task.shape, Shape::Space { .. }) {
            let record = rooms.last();
            // Inside a room the bot dug itself, its own record is better than what it can see:
            // it knows the stairs, and which blocks were rock.
            let in_own_room = record.as_ref().is_some_and(|record| record.dug.iter().any(|position| crate::model::dist(*position, frame.origin) <= 2.0));
            let space = if in_own_room { Some(Vec::new()) } else { world.open_space(frame.origin, BUILD_LIMITS.cells) };
            let Some(space) = space else { return Err(blocked(TaskBlockReason::TooBig, "space", "")) };
            let asked = task.block.clone().filter(|block| !block.is_empty());
            if space.is_empty() {
                // Nothing enclosed in sight: what is meant is the room dug earlier, if there is one.
                if record.is_none() {
                    return Err(blocked(TaskBlockReason::NoSpace, "space", ""));
                }
                let materials = asked.map(|block| vec![block]);
                return Err(self.fill(materials.as_deref(), run).await);
            }
            let block = match asked {
                Some(block) => block,
                None => {
                    // "Fill it in" with no material: the building block carried in the largest quantity.
                    let inventory = world.inventory();
                    let mut fillers: Vec<&String> = inventory.keys().filter(|item| is_filler(item) && data.is_block(item)).collect();
                    fillers.sort_by_key(|item| -inventory.get(*item).copied().unwrap_or(0));
                    let Some(block) = fillers.first() else { return Err(blocked(TaskBlockReason::MissingBlocks, space.len().to_string(), "")) };
                    (*block).clone()
                }
            };
            space_cells(&space, &block)
        } else {
            let block = task.block.clone().unwrap_or_else(|| AIR.to_string());
            let passable = data.is_walk_through(&block);
            let single = task.shape == Shape::Single;
            // One thing to put down goes where there is room for it: next to what is already there.
            if single && block == "fire" {
                vec![PlannedCell::new(hearth(&**world, &frame), block)]
            } else if single && !passable {
                vec![PlannedCell::new(free_spot(&**world, &frame, block.ends_with("_bed")), block)]
            } else {
                shape_cells(&task.shape, &frame, &block, passable)
            }
        };
        if cells.len() as i64 > BUILD_LIMITS.cells {
            return Err(blocked(TaskBlockReason::TooBig, cells.len().to_string(), ""));
        }
        Ok(order_cells(&cells, world.position()))
    }

    pub(super) async fn build(&self, task: &BuildTask, run: &Run) -> Verdict {
        let cells = match &task.cells {
            Some(cells) => cells.clone(),
            None => {
                let cells = match self.lay_out(task, run).await {
                    Ok(cells) => cells,
                    Err(verdict) => return verdict,
                };
                self.settle(|work| {
                    if let Work::Build(build) = work {
                        build.cells = Some(cells.clone());
                    }
                });
                cells
            }
        };
        // The planner only knows which block goes where: which way it faces is handed to the hands from the layout.
        *self.facings.borrow_mut() = cells.iter().filter_map(|planned| planned.facing.map(|facing| (key(planned.at()), facing))).collect::<IndexMap<_, _>>();
        let work = match task.shape {
            Shape::Space { mode: SpaceMode::Light } => CellWork::Lighting,
            Shape::Space { .. } => CellWork::Filling,
            _ => CellWork::Building,
        };
        // Inside a frame the cells are empty, until a fire lit in an obsidian one fills them: both are fine.
        let inside: Vec<String> = if matches!(task.shape, Shape::Frame { .. }) { vec![AIR.to_string(), "nether_portal".to_string()] } else { vec![AIR.to_string()] };
        // A bed is a bed, whatever the colour of the wool that was at hand.
        let beds: Vec<String> = self.deps.data.item_names().iter().filter(|item| item.ends_with("_bed")).cloned().collect();
        let world = &self.deps.world;
        // A fire is a fire, but in a portal frame only the portal it turns into will do.
        let accepted = |planned: &PlannedCell| -> Vec<String> {
            let block = &planned.block;
            if block == "fire" {
                return if inside_portal_frame(&**world, planned.at()) { vec!["nether_portal".to_string()] } else { vec!["fire".to_string(), "nether_portal".to_string()] };
            }
            if block == AIR {
                inside.clone()
            } else if block.ends_with("_bed") {
                beds.clone()
            } else {
                vec![block.clone()]
            }
        };
        // Ground that is fine as it is stays as it is: grass or sand under sugar cane.
        let goal = all(cells.iter().map(|planned| Condition::Atom(cell(planned.at(), &planned.accept.clone().unwrap_or_else(|| accepted(planned))))).collect());
        let mut verdict = self.pursue(goal, run, Pursuit { work: Some(work), subject: Some("build".to_string()), ..Pursuit::default() }).await;
        if verdict == Verdict::Done && work == CellWork::Lighting {
            verdict = self.check_lit(run).await;
        }
        if verdict != Verdict::Done {
            return verdict;
        }
        let places = &self.deps.places;
        // A shelter has an inside: remember where, so that what comes next can be put there.
        if matches!(task.shape, Shape::Box { hollow: true, .. }) {
            let floor = cells.iter().map(|planned| planned.y).min().unwrap_or(0);
            let inside = Position { x: middle(&cells, |planned| planned.x), y: floor + 1, z: middle(&cells, |planned| planned.z) };
            places.set(INSIDE, inside, Some(world.whereabouts(Some(inside))), Some(LandmarkSource::Pattern));
            let east = cells.iter().map(|planned| planned.x).max().unwrap_or(0);
            let outside = Position { x: east + CLEARANCE, y: floor, z: middle(&cells, |planned| planned.z) };
            places.set(OUTSIDE, outside, Some(world.whereabouts(Some(outside))), Some(LandmarkSource::Pattern));
            places.note("shelter", inside, &world.whereabouts(Some(inside)), None);
        }
        self.note_landmarks(&cells);
        verdict
    }

    /**
     * Torches put down, the space is looked at again as it is now lit: a corner a wall kept in the
     * dark gets a torch of its own. A few rounds at most, the game taking a moment to put the torches down.
     */
    async fn check_lit(&self, run: &Run) -> Verdict {
        let world = &self.deps.world;
        let torch = ["torch".to_string()];
        for _round in 0..LIGHT_ROUNDS {
            self.pause(SETTLE_MS).await;
            let Some(space) = world.open_space(world.position(), BUILD_LIMITS.cells).filter(|space| !space.is_empty()) else { return Verdict::Done };
            if dark_floors(&space, |position| world.light_at(position)).is_empty() {
                return Verdict::Done;
            }
            let more = torch_cells(&space, |position| world.light_at(position), world.position());
            let goal = all(more.iter().map(|planned| Condition::Atom(cell(planned.at(), &torch))).collect());
            let verdict = self.pursue(goal, run, Pursuit { work: Some(CellWork::Lighting), subject: Some("build".to_string()), ..Pursuit::default() }).await;
            if verdict != Verdict::Done {
                return verdict;
            }
        }
        Verdict::Done
    }

    /**
     * What was just built that means something to a player (a bed, a chest, a field, a portal)
     * becomes a landmark: one per kind of thing in the build, where most of it stands.
     */
    fn note_landmarks(&self, cells: &[PlannedCell]) {
        let (places, world, containers) = (&self.deps.places, &self.deps.world, &self.deps.containers);
        // Each container put down is known from now on, though the bot has not looked into it: it is somewhere to store into.
        for planned in cells {
            if CONTAINER_BLOCKS.contains(&planned.block.as_str()) && world.block_at(planned.at()).as_deref() == Some(planned.block.as_str()) {
                containers.placed(&planned.block, planned.at(), &world.whereabouts(Some(planned.at())).dimension);
            }
        }
        let mut found: IndexMap<&'static str, (Option<String>, Vec<Position>)> = IndexMap::new();
        for planned in cells {
            // What stands there now: the fire lit in an obsidian frame is a portal.
            let block = if planned.block == "fire" { world.block_at(planned.at()).unwrap_or_else(|| planned.block.clone()) } else { planned.block.clone() };
            let Some(kind) = landmark_kind_of(&block) else { continue };
            found.entry(kind).or_insert_with(|| (if kind == "field" { Some(block) } else { None }, Vec::new())).1.push(planned.at());
        }
        for (kind, (detail, spots)) in found {
            let at = Position { x: middle(&spots, |spot| spot.x), y: middle(&spots, |spot| spot.y), z: middle(&spots, |spot| spot.z) };
            places.note(kind, at, &world.whereabouts(Some(at)), detail.as_deref());
        }
    }
}
