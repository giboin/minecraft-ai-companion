// The places the bot knows, as a player would: not a list of coordinates, but things that mean
// something (a bed, a chest, a field, a portal, a spot someone named), and the sites they make
// when they stand together (a base, a farm). Pure: the landmarks come from memory, the sites are
// worked out again whenever they are asked for, so that they follow what is built.
//
// Everything that decides what a block or a group means is a table below: a new kind of landmark
// or of site is one line, never a new branch in the code.
use indexmap::{IndexMap, IndexSet};
use serde::{Deserialize, Serialize};

use crate::crops::{field_word, CROPS};
use crate::js;
use crate::types::{Landmark, LandmarkSource, Position, Whereabouts};

// ---- tables -----------------------------------------------------------------------

/** What a block the bot put down means to a player. A block that is not here means nothing on its own. */
type Matches = fn(&str) -> bool;
const LANDMARK_BLOCKS: [(&str, Matches); 7] = [
    ("bed", |block| block.ends_with("_bed")),
    ("chest", |block| block == "chest" || block == "trapped_chest" || block == "barrel"),
    ("furnace", |block| block == "furnace" || block == "blast_furnace" || block == "smoker"),
    ("crafting_table", |block| block == "crafting_table"),
    ("nether_portal", |block| block == "nether_portal"),
    ("field", |block| CROPS.iter().any(|crop| crop.block == block)),
    // A gate is what the bot puts in a fence: where there is one, animals are kept.
    ("pen", |block| block.ends_with("_fence_gate")),
];

/**
 * What a group of landmarks is, the first line that fits winning. Each inner list is "one of
 * these"; a line fits when the group holds one of each of its lists.
 */
const SITE_KINDS: [(&str, &[&[&str]]); 6] = [
    ("base", &[&["bed", "shelter"], &["chest", "furnace", "crafting_table"]]),
    ("farm", &[&["field", "pen"]]),
    ("portal", &[&["nether_portal"]]),
    ("camp", &[&["bed", "shelter"]]),
    ("storage", &[&["chest"]]),
    ("workshop", &[&["crafting_table", "furnace"]]),
];
/** A group with nothing of the table: spots that were named, and nothing built. */
const PLAIN_SITE: &str = "spot";

/**
 * The words a player uses for a kind of site or of landmark, in the languages the bot is spoken
 * to in. A player rarely calls a place by the same name twice: "the base", "home", "la maison"
 * are the same place when there is one base. A word may mean several kinds: "home" is a camp
 * as long as there is no base.
 */
const PLACE_WORDS: [(&[&str], &[&str]); 12] = [
    (&["base", "home", "house", "maison", "hq", "chez"], &["base", "camp"]),
    (&["camp", "campement", "shelter", "abri", "cabane", "hut"], &["camp", "base", "shelter"]),
    (&["farm", "ferme", "ranch"], &["farm"]),
    (&["portal", "portail", "nether"], &["portal", "nether_portal"]),
    (&["storage", "stockage", "entrepot", "warehouse"], &["storage", "chest"]),
    (&["workshop", "atelier", "forge"], &["workshop"]),
    (&["bed", "lit"], &["bed"]),
    (&["chest", "chests", "coffre", "coffres"], &["chest"]),
    (&["furnace", "four", "fourneau"], &["furnace"]),
    (&["crafting", "workbench", "etabli"], &["crafting_table"]),
    (&["field", "fields", "champ", "champs", "crops", "cultures", "potager", "garden"], &["field"]),
    (&["pen", "enclos", "paddock", "corral"], &["pen"]),
];
/** Words that say nothing about which place is meant. */
const FILLER_WORDS: [&str; 24] = ["the", "my", "our", "your", "a", "to", "at", "la", "le", "les", "l", "ma", "mon", "mes", "notre", "nos", "ta", "ton", "de", "du", "des", "d", "old", "new"];

// ---- landmarks ----------------------------------------------------------------------

/** The kind of landmark a block put down makes, null when it makes none. */
pub fn landmark_kind_of(block: &str) -> Option<&'static str> {
    LANDMARK_BLOCKS.iter().find(|(_, matches)| matches(block)).map(|(kind, _)| *kind)
}

/** Two landmarks of a kind this close together are one: the two halves of a double chest, a field sown again. */
pub const SAME_LANDMARK: i64 = 4;

// ---- sites --------------------------------------------------------------------------

/** Landmarks this close to one another, across, belong to one site. */
const LINK: f64 = 24.0;
/** And this close in height: a cellar under a house is the house, a mine far below is not. */
const LINK_HEIGHT: i64 = 24;
/** How far beyond its outermost landmark the bot still counts as being at a site. */
const SITE_MARGIN: f64 = 8.0;

/**
 * A site: landmarks that stand together. It extends `Whereabouts` in TypeScript: `dimension` and
 * `biome` are its own fields here, as for `Landmark`. Not the `Site` of `room.rs`, which is where
 * a room is dug.
 */
#[derive(Debug, Clone, PartialEq)]
pub struct Site {
    /** "overworld", "the_nether", "the_end". */
    pub dimension: String,
    /** "plains", "birch_forest"... Null when the game does not say. */
    pub biome: Option<String>,
    /** "<kind>@<id of its first landmark>": what the model writes to name it when the player gave it no name. */
    pub key: String,
    pub kind: String,
    /** The names the player gave to spots of it: each one names the whole site. */
    pub names: Vec<String>,
    pub landmarks: Vec<Landmark>,
    /** A real spot to go to: the landmark nearest the middle of the site. */
    pub at: Position,
    /** From the middle to the outermost landmark, plus a margin. */
    pub radius: f64,
}

impl Site {
    pub fn whereabouts(&self) -> Whereabouts {
        Whereabouts { dimension: self.dimension.clone(), biome: self.biome.clone() }
    }
}

/** A spot on the horizontal plane that need not be a whole block: the middle of a site. */
type Flat = (f64, f64);

fn flat(position: Position) -> Flat {
    (position.x as f64, position.z as f64)
}
fn across_flat(a: Flat, b: Flat) -> f64 {
    js::hypot(&[a.0 - b.0, a.1 - b.1])
}
fn across(a: Position, b: Position) -> f64 {
    across_flat(flat(a), flat(b))
}
fn linked(a: &Landmark, b: &Landmark) -> bool {
    a.dimension == b.dimension && across(a.at, b.at) <= LINK && (a.at.y - b.at.y).abs() <= LINK_HEIGHT
}

fn kind_of_group(landmarks: &[Landmark]) -> &'static str {
    let kinds: IndexSet<&str> = landmarks.iter().map(|landmark| landmark.kind.as_str()).collect();
    SITE_KINDS.iter().find(|(_, needs)| needs.iter().all(|one_of| one_of.iter().any(|kind| kinds.contains(kind)))).map_or(PLAIN_SITE, |(kind, _)| *kind)
}

/** The sites the landmarks make: those within reach of one another, one hop after the other, are one site. */
pub fn sites_of(landmarks: &[Landmark]) -> Vec<Site> {
    let mut groups: Vec<Vec<Landmark>> = Vec::new();
    for landmark in landmarks {
        let (touching, apart): (Vec<_>, Vec<_>) = groups.into_iter().partition(|group| group.iter().any(|member| linked(member, landmark)));
        let mut merged: Vec<Landmark> = touching.into_iter().flatten().collect();
        merged.push(landmark.clone());
        groups = apart;
        groups.push(merged);
    }
    groups
        .into_iter()
        .map(|mut members| {
            // The oldest landmark gives the site its key, which so stays the same as the site grows.
            members.sort_by(|a, b| js::locale_compare(&a.since, &b.since).then_with(|| js::locale_compare(&a.id, &b.id)));
            let count = members.len() as f64;
            // Only x and z are read of the middle: the height of a site is no part of how far it is.
            let middle: Flat = (members.iter().map(|member| member.at.x).sum::<i64>() as f64 / count, members.iter().map(|member| member.at.z).sum::<i64>() as f64 / count);
            let central = members.iter().fold(&members[0], |best, member| if across_flat(flat(member.at), middle) < across_flat(flat(best.at), middle) { member } else { best });
            let kind = kind_of_group(&members);
            let biomes: Vec<&str> = members.iter().filter_map(|member| member.biome.as_deref()).collect();
            Site {
                key: format!("{kind}@{}", members[0].id),
                kind: kind.to_string(),
                names: members.iter().filter(|member| member.source == LandmarkSource::Player).filter_map(|member| member.name.clone().filter(|name| !name.is_empty())).collect(),
                at: central.at,
                radius: members.iter().map(|member| across_flat(flat(member.at), middle)).fold(f64::NEG_INFINITY, f64::max) + SITE_MARGIN,
                dimension: members[0].dimension.clone(),
                biome: most_common(&biomes),
                landmarks: members,
            }
        })
        .collect()
}

fn most_common(values: &[&str]) -> Option<String> {
    let mut counts: IndexMap<&str, i64> = IndexMap::new();
    for value in values {
        *counts.entry(value).or_insert(0) += 1;
    }
    // The first of the most frequent: what a stable sort, most frequent first, puts first.
    counts.into_iter().fold(None::<(&str, i64)>, |best, entry| if best.is_some_and(|best| best.1 >= entry.1) { best } else { Some(entry) }).map(|(value, _)| value.to_string())
}

/** The site a position is in, if any. */
pub fn site_at<'a>(sites: &'a [Site], position: Position, r#where: &Whereabouts) -> Option<&'a Site> {
    sites.iter().find(|site| site.dimension == r#where.dimension && across(site.at, position) <= site.radius)
}

/** The landmark of a site with this key, whatever kind the site has become since the key was written. */
pub fn site_by_key<'a>(sites: &'a [Site], key: &str) -> Option<&'a Site> {
    let (_, anchor) = key.rsplit_once('@')?;
    sites.iter().find(|site| site.landmarks.iter().any(|landmark| landmark.id == anchor))
}

// ---- what the model is told ---------------------------------------------------------

/** How the model names a site: the first name the player gave it, its key otherwise. */
pub fn site_label(site: &Site) -> &str {
    site.names.first().unwrap_or(&site.key)
}
fn landmark_label(landmark: &Landmark) -> &str {
    landmark.name.as_ref().unwrap_or(&landmark.id)
}

/** The detail of a landmark when it has one to speak of (the crop of a field). */
fn detail_of(landmark: &Landmark) -> Option<&str> {
    landmark.detail.as_deref().filter(|detail| !detail.is_empty())
}

/** What a landmark is, in a word or two: "wheat", "nether portal". */
fn spot_word(landmark: &Landmark) -> String {
    detail_of(landmark).map_or_else(|| landmark.kind.replace('_', " "), field_word)
}

fn contents(site: &Site) -> String {
    let mut counts: IndexMap<String, i64> = IndexMap::new();
    for landmark in &site.landmarks {
        if landmark.kind == "mark" {
            continue;
        }
        let label = match detail_of(landmark) {
            Some(detail) => format!("{} {}", field_word(detail), landmark.kind),
            None => landmark.kind.replace('_', " "),
        };
        *counts.entry(label).or_insert(0) += 1;
    }
    counts.into_iter().map(|(label, count)| if count > 1 { format!("{count} {label}") } else { label }).collect::<Vec<_>>().join(", ")
}

fn describe(site: &Site, from: Option<Position>, r#where: &Whereabouts) -> String {
    let mut what = if site.kind == PLAIN_SITE { "a spot".to_string() } else { format!("a {}", site.kind) };
    if let Some(biome) = site.biome.as_deref().filter(|biome| !biome.is_empty()) {
        what.push_str(&format!(" in {}", biome.replace('_', " ")));
    }
    let holding = contents(site);
    let far = if site.dimension != r#where.dimension {
        format!(", in {}", site.dimension.replace('_', " "))
    } else if let Some(from) = from {
        format!(", {} blocks away", js::round(across(site.at, from)))
    } else {
        String::new()
    };
    let aka = if site.names.len() > 1 { format!(", also called {}", site.names[1..].join(", ")) } else { String::new() };
    let holding = if holding.is_empty() { String::new() } else { format!(": {holding}") };
    format!("{} ({what}{holding}{aka}{far})", site_label(site))
}

/** The places as the model sees them: the sites far away, and the one the bot stands in. */
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacesView {
    pub far: Vec<String>,
    pub here: Option<String>,
}

/**
 * The places as the model sees them. A site far away is one line; the site the bot stands in is
 * spelled out spot by spot, since that is where the player says "by the chest", "next to the bed".
 */
pub fn places_view(sites: &[Site], position: Position, r#where: &Whereabouts) -> PlacesView {
    let current = site_at(sites, position, r#where);
    let far = sites.iter().filter(|site| !current.is_some_and(|current| std::ptr::eq(*site, current))).map(|site| describe(site, None, r#where)).collect();
    let Some(current) = current else {
        return PlacesView { far, here: None };
    };
    let spots: Vec<String> = current.landmarks.iter().map(|landmark| if landmark.kind == "mark" { landmark_label(landmark).to_string() } else { format!("{} ({})", landmark_label(landmark), spot_word(landmark)) }).collect();
    PlacesView { far, here: Some(format!("{}. Its spots: {}", describe(current, None, r#where), spots.join(", "))) }
}

// ---- finding the place a word means -------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", rename_all_fields = "camelCase")]
pub enum PlaceFound {
    One { key: String, dimension: String },
    Many { candidates: Vec<String> },
    None { known: Vec<String> },
}

pub fn place_key(name: &str) -> String {
    js::one_word(name)
}
fn words(name: &str) -> Vec<String> {
    js::without_accents(&place_key(name)).split(['_', '\'', '.']).filter(|word| !word.is_empty() && !FILLER_WORDS.contains(word)).map(str::to_string).collect()
}

struct Candidate<'a> {
    key: &'a str,
    site: &'a Site,
    at: Position,
    label: String,
}

/**
 * The place a player means by a word. An exact name, a landmark or a site key first; then a word
 * for a kind of place ("home" for the one base); then a name sharing a word with it. When that
 * leaves several, the ones of the site the bot stands in win; otherwise the player has to say.
 */
pub fn find_place(name: &str, sites: &[Site], position: Position, r#where: &Whereabouts) -> PlaceFound {
    let wanted = place_key(name);
    let one = |key: &str, dimension: &str| PlaceFound::One { key: key.to_string(), dimension: dimension.to_string() };
    for site in sites {
        if site.key == wanted || site.names.contains(&wanted) {
            return one(site_label(site), &site.dimension);
        }
        if let Some(landmark) = site.landmarks.iter().find(|member| member.id == wanted || member.name.as_deref() == Some(wanted.as_str())) {
            return one(landmark_label(landmark), &site.dimension);
        }
    }
    let said = words(name);
    let says = |word: &str| said.iter().any(|one| one == word);
    let kinds: IndexSet<&str> = PLACE_WORDS.iter().filter(|(words, _)| words.iter().any(|word| says(word))).flat_map(|(_, kinds)| kinds.iter().copied()).collect();
    let mut candidates: Vec<Candidate> = Vec::new();
    for site in sites {
        let named = site.names.iter().any(|site_name| words(site_name).iter().any(|word| says(word)));
        if kinds.contains(site.kind.as_str()) || named {
            candidates.push(Candidate { key: site_label(site), site, at: site.at, label: describe(site, Some(position), r#where) });
        } else {
            for landmark in site.landmarks.iter().filter(|member| kinds.contains(member.kind.as_str())) {
                candidates.push(Candidate { key: landmark_label(landmark), site, at: landmark.at, label: format!("{} (the {} of {})", landmark_label(landmark), spot_word(landmark), describe(site, Some(position), r#where)) });
            }
        }
    }
    if let [only] = candidates.as_slice() {
        return one(only.key, &only.site.dimension);
    }
    if candidates.len() > 1 {
        // "The chest" in a base with one chest is that chest, whatever other chests are known elsewhere.
        let current = site_at(sites, position, r#where);
        let mut local = candidates.iter().filter(|candidate| current.is_some_and(|current| std::ptr::eq(candidate.site, current)));
        if let Some(first) = local.next() {
            let nearest = local.fold(first, |best, candidate| if across(candidate.at, position) < across(best.at, position) { candidate } else { best });
            return one(nearest.key, &nearest.site.dimension);
        }
        let distance_from = |candidate: &Candidate| if candidate.site.dimension == r#where.dimension { across(candidate.at, position) } else { f64::INFINITY };
        let mut by_distance: Vec<&Candidate> = candidates.iter().collect();
        // Two that are both in another world are as far as each other (Infinity - Infinity is no order in JavaScript either).
        by_distance.sort_by(|a, b| distance_from(a).partial_cmp(&distance_from(b)).unwrap_or(std::cmp::Ordering::Equal));
        return PlaceFound::Many { candidates: by_distance.into_iter().map(|candidate| candidate.label.clone()).collect() };
    }
    PlaceFound::None { known: sites.iter().map(|site| describe(site, Some(position), r#where)).collect() }
}

// The tests of `places.test.ts`, but the last: it is about `Memory`, and is ported with it.
#[cfg(test)]
mod tests {
    use super::*;
    use regex::Regex;
    use std::cell::Cell;

    fn overworld() -> Whereabouts {
        Whereabouts { dimension: "overworld".to_string(), biome: None }
    }
    fn at(x: i64, z: i64) -> Position {
        Position { x, y: 64, z }
    }

    /** What the test file changes of a landmark (`Partial<Landmark>`). */
    #[derive(Default)]
    struct Extra {
        name: Option<&'static str>,
        detail: Option<&'static str>,
        biome: Option<&'static str>,
        dimension: Option<&'static str>,
    }

    /** The counter of the test file: an id takes a number, and so does a date. */
    struct Maker {
        order: Cell<i64>,
    }

    impl Maker {
        fn next(&self) -> i64 {
            self.order.set(self.order.get() + 1);
            self.order.get()
        }

        fn landmark(&self, kind: &str, at: Position, extra: Extra) -> Landmark {
            let id = match extra.name {
                Some(name) => name.to_string(),
                None => format!("{kind}_{}", self.next()),
            };
            // new Date(order * 1000).toISOString(), for the first minute of 1970.
            let since = format!("1970-01-01T00:00:{:02}.000Z", self.next());
            Landmark {
                id,
                kind: kind.to_string(),
                at,
                dimension: extra.dimension.unwrap_or("overworld").to_string(),
                biome: Some(extra.biome.unwrap_or("plains").to_string()),
                source: if kind == "mark" { LandmarkSource::Player } else { LandmarkSource::Built },
                since,
                name: extra.name.map(str::to_string),
                detail: extra.detail.map(str::to_string),
            }
        }
    }

    /** A base by a lake, a farm next door, and a second base far away in the snow. */
    fn world() -> (Maker, Vec<Landmark>) {
        let maker = Maker { order: Cell::new(0) };
        let landmarks = vec![
            maker.landmark("bed", at(0, 0), Extra::default()),
            maker.landmark("chest", at(3, 0), Extra::default()),
            maker.landmark("nether_portal", at(10, 5), Extra::default()),
            maker.landmark("field", at(60, 0), Extra { detail: Some("wheat"), ..Extra::default() }),
            maker.landmark("pen", at(70, 4), Extra::default()),
            maker.landmark("bed", at(500, 500), Extra { biome: Some("snowy_plains"), ..Extra::default() }),
            maker.landmark("chest", at(502, 500), Extra { biome: Some("snowy_plains"), ..Extra::default() }),
        ];
        (maker, landmarks)
    }

    fn one(key: &str, dimension: &str) -> PlaceFound {
        PlaceFound::One { key: key.to_string(), dimension: dimension.to_string() }
    }
    fn assert_matches(text: &str, pattern: &str) {
        assert!(Regex::new(pattern).expect("a pattern").is_match(text), "{text:?} does not match {pattern}");
    }

    #[test]
    fn a_block_means_something_when_the_table_says_so() {
        assert_eq!(landmark_kind_of("red_bed"), Some("bed"));
        assert_eq!(landmark_kind_of("barrel"), Some("chest"));
        assert_eq!(landmark_kind_of("carrots"), Some("field"));
        assert_eq!(landmark_kind_of("oak_fence_gate"), Some("pen"));
        assert_eq!(landmark_kind_of("cobblestone"), None);
    }

    #[test]
    fn landmarks_close_together_make_a_site_whose_kind_comes_from_what_it_holds() {
        let sites = sites_of(&world().1);
        let mut kinds: Vec<&str> = sites.iter().map(|site| site.kind.as_str()).collect();
        kinds.sort();
        assert_eq!(kinds, ["base", "base", "farm"]);
        let home = sites.iter().find(|site| site.landmarks.iter().any(|member| member.kind == "nether_portal")).expect("the base with the portal");
        // Its key comes from its oldest landmark, so it stays put as the site grows.
        assert_eq!(home.key, "base@bed_1");
        assert_eq!(home.landmarks.len(), 3);
    }

    #[test]
    fn a_site_far_away_is_one_line_the_one_the_bot_stands_in_is_spelled_out() {
        let sites = sites_of(&world().1);
        let view = places_view(&sites, at(1, 1), &overworld());
        assert_eq!(view.far.len(), 2);
        assert_matches(&view.far.join("|"), r"farm@field_\d+ \(a farm in plains: wheat field, pen\)");
        assert_matches(view.here.as_deref().unwrap_or(""), r"^base@bed_1 \(a base in plains: bed, chest, nether portal\)\. Its spots: bed_1 \(bed\), chest_\d+ \(chest\), nether_portal_\d+ \(nether portal\)$");
        assert_eq!(places_view(&sites, at(300, 300), &overworld()).here, None);
    }

    #[test]
    fn a_player_names_a_place_in_many_ways() {
        let sites = sites_of(&world().1);
        let far = at(60, 2);
        // "the farm", "le champ", "the portal": one of each, whatever words are used.
        assert_eq!(find_place("the farm", &sites, far, &overworld()), one("farm@field_7", "overworld"));
        assert_eq!(find_place("le champ", &sites, far, &overworld()), one("field_7", "overworld"));
        assert_eq!(find_place("the nether portal", &sites, far, &overworld()), one("nether_portal_5", "overworld"));
        // Two bases: the player has to say which, told apart by their biome and their distance.
        let home = find_place("home", &sites, far, &overworld());
        let PlaceFound::Many { candidates } = &home else { panic!("{home:?}") };
        assert_matches(&candidates.join("|"), r"^base@bed_1 \(a base in plains.*, \d+ blocks away\)\|base@bed_\d+ \(a base in snowy plains");
        // Standing in one of them, "the chest" is the one at hand.
        assert_eq!(find_place("le coffre", &sites, at(1, 1), &overworld()), one("chest_3", "overworld"));
        assert!(matches!(find_place("the mine", &sites, far, &overworld()), PlaceFound::None { .. }));
    }

    #[test]
    fn a_name_the_player_gave_names_the_whole_site() {
        let (maker, mut landmarks) = world();
        landmarks.push(maker.landmark("mark", at(2, 1), Extra { name: Some("chez_nous"), ..Extra::default() }));
        let sites = sites_of(&landmarks);
        assert_eq!(sites.iter().find(|site| site.kind == "base" && !site.names.is_empty()).map(|site| site.names.clone()), Some(vec!["chez_nous".to_string()]));
        // Now named, "home" is no longer a choice between two: the name is how the player said it.
        assert_eq!(find_place("chez nous", &sites, at(300, 300), &overworld()), one("chez_nous", "overworld"));
        assert_eq!(find_place("nous", &sites, at(300, 300), &overworld()), one("chez_nous", "overworld"));
    }

    #[test]
    fn a_place_in_another_dimension_is_found_and_said_to_be_there() {
        let maker = Maker { order: Cell::new(0) };
        let sites = sites_of(&[maker.landmark("nether_portal", at(0, 0), Extra { dimension: Some("the_nether"), biome: Some("nether_wastes"), ..Extra::default() })]);
        let found = find_place("portal", &sites, at(0, 0), &overworld());
        assert!(matches!(&found, PlaceFound::One { dimension, .. } if dimension == "the_nether"), "{found:?}");
        assert_matches(places_view(&sites, at(0, 0), &overworld()).far.first().map_or("", String::as_str), r", in the nether\)$");
    }

    /** Not in `places.test.ts`: whole answers, as Node gives them for the same landmarks. */
    #[test]
    fn the_sentences_are_those_of_the_typescript() {
        let (maker, mut landmarks) = world();
        landmarks.push(maker.landmark("mark", at(1, 2), Extra { name: Some("chez_nous"), ..Extra::default() }));
        landmarks.push(maker.landmark("mark", at(1, 4), Extra { name: Some("l'entrepôt"), ..Extra::default() }));
        landmarks.push(maker.landmark("chest", at(6, 0), Extra::default()));
        let sites = sites_of(&landmarks);
        let view = places_view(&sites, at(1, 1), &overworld());
        assert_eq!(view, serde_json::from_str(VIEW).expect("a view"));
        let asked = ["home", "l'entrepôt", "L'Entrepot", "the chest", "coffres", "ferme", "the mine", "base@bed_1", "camp@bed_1", "Chez-Nous"];
        let found: Vec<PlaceFound> = asked.iter().map(|name| find_place(name, &sites, at(200, 2), &overworld())).collect();
        assert_eq!(serde_json::to_value(&found).expect("written"), serde_json::from_str::<serde_json::Value>(FOUND).expect("json"));
        assert_eq!(sites.iter().map(|site| site.radius).collect::<Vec<_>>(), serde_json::from_str::<Vec<f64>>(RADII).expect("json"));
        assert_eq!(site_by_key(&sites, "camp@bed_1").map(|site| site.key.as_str()), Some("base@bed_1"));
        assert_eq!(site_by_key(&sites, "bed_1"), None);
    }

    const VIEW: &str = r#"{"far":["farm@field_7 (a farm in plains: wheat field, pen)","base@bed_11 (a base in snowy plains: bed, chest)"],"here":"chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt). Its spots: bed_1 (bed), chest_3 (chest), nether_portal_5 (nether portal), chez_nous, l'entrepôt, chest_17 (chest)"}"#;
    const FOUND: &str = r#"[{"kind":"many","candidates":["chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away)","base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away)"]},{"kind":"one","key":"chez_nous","dimension":"overworld"},{"kind":"many","candidates":["chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away)","chest_13 (the chest of base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away))"]},{"kind":"many","candidates":["chest_17 (the chest of chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away))","chest_3 (the chest of chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away))","chest_13 (the chest of base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away))"]},{"kind":"many","candidates":["chest_17 (the chest of chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away))","chest_3 (the chest of chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away))","chest_13 (the chest of base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away))"]},{"kind":"one","key":"farm@field_7","dimension":"overworld"},{"kind":"none","known":["farm@field_7 (a farm in plains: wheat field, pen, 140 blocks away)","base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away)","chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away)"]},{"kind":"one","key":"chez_nous","dimension":"overworld"},{"kind":"none","known":["farm@field_7 (a farm in plains: wheat field, pen, 140 blocks away)","base@bed_11 (a base in snowy plains: bed, chest, 581 blocks away)","chez_nous (a base in plains: bed, 2 chest, nether portal, also called l'entrepôt, 197 blocks away)"]},{"kind":"one","key":"chez_nous","dimension":"overworld"}]"#;
    const RADII: &str = "[13.385164807134505,9,15.230337321161286]";
}
