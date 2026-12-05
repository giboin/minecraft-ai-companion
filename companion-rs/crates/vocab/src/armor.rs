// What to wear. Armor is put on as soon as it is carried: nothing else makes use of it. One rule
// of the nether on top: piglins leave alone whoever wears a piece of gold, so a golden piece that
// is carried goes on (boots first: they give the least up), and then stays on.
use crate::types::{Inventory, WearSlot};

/** Worst to best. */
const TIERS: [&str; 6] = ["leather", "golden", "chainmail", "iron", "diamond", "netherite"];
/** Where each piece goes, in the order a slot is looked at: the piece that gives gold up the least first. */
pub const SLOTS: [(&str, WearSlot); 4] = [("boots", WearSlot::Feet), ("leggings", WearSlot::Legs), ("helmet", WearSlot::Head), ("chestplate", WearSlot::Torso)];
/** One of the slots above, or the off-hand: the `WearSlot` of the ports. */
pub type Slot = WearSlot;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Piece {
    pub item: String,
    pub slot: Slot,
}

/** A piece of armor read from its name: how good, and which of `SLOTS` (by its rank there). */
struct Parsed<'a> {
    item: &'a str,
    tier: usize,
    piece: usize,
}

// /^(leather|golden|chainmail|iron|diamond|netherite)_(helmet|chestplate|leggings|boots)$/: no tier
// and no piece has an underscore in it, so the name is cut at its only one.
fn parse(item: &str) -> Option<Parsed<'_>> {
    let (tier, piece) = item.split_once('_')?;
    Some(Parsed { item, tier: TIERS.iter().position(|known| *known == tier)?, piece: SLOTS.iter().position(|(known, _)| *known == piece)? })
}

fn golden(tier: usize) -> bool {
    TIERS[tier] == "golden"
}

/**
 * The next piece to put on, null when the bot is dressed as well as it can be. One at a time: each
 * is a gesture, and what is worn changes what comes next. `carried` is the bags, `worn` the slots
 * of armor, `nether` that the piglins matter.
 */
pub fn next_piece(carried: &Inventory, worn: &Inventory, nether: bool) -> Option<Piece> {
    let wearing: Vec<Parsed> = worn.keys().filter_map(|item| parse(item)).collect();
    let spare: Vec<Parsed> = carried.iter().filter(|(_, n)| **n > 0).filter_map(|(item, _)| parse(item)).collect();
    // A shield in the off-hand, for the fire of the nether and the arrows of the overworld (compositions/shield.ts raises it).
    if carried.get("shield").copied().unwrap_or(0) > 0 && worn.get("shield").copied().unwrap_or(0) == 0 {
        return Some(Piece { item: "shield".to_string(), slot: WearSlot::OffHand });
    }
    // Gold first, when none is worn: it is what the piglins look at.
    if nether && !wearing.iter().any(|piece| golden(piece.tier)) {
        // The first of the lowest rank: what a stable sort by rank puts first.
        if let Some(gold) = spare.iter().filter(|piece| golden(piece.tier)).min_by_key(|piece| piece.piece) {
            return Some(Piece { item: gold.item.to_string(), slot: SLOTS[gold.piece].1 });
        }
    }
    for (rank, (_, slot)) in SLOTS.iter().enumerate() {
        let on = wearing.iter().find(|piece| piece.piece == rank);
        // The one piece of gold that keeps the piglins calm is not traded for something better.
        let kept = nether && on.is_some_and(|on| golden(on.tier)) && wearing.iter().filter(|piece| golden(piece.tier)).count() == 1;
        if kept {
            continue;
        }
        // The first of the best: what a stable sort, best first, puts first.
        let best = spare.iter().filter(|piece| piece.piece == rank).fold(None::<&Parsed>, |best, piece| if best.is_some_and(|best| best.tier >= piece.tier) { best } else { Some(piece) });
        if let Some(best) = best {
            if on.is_none_or(|on| best.tier > on.tier) {
                return Some(Piece { item: best.item.to_string(), slot: *slot });
            }
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bags(items: &[&str]) -> Inventory {
        items.iter().map(|item| (item.to_string(), 1)).collect()
    }
    fn piece(item: &str, slot: WearSlot) -> Option<Piece> {
        Some(Piece { item: item.to_string(), slot })
    }

    #[test]
    fn a_piece_carried_goes_on_when_the_slot_is_bare_or_when_it_is_better_than_what_is_worn() {
        assert_eq!(next_piece(&bags(&["iron_helmet"]), &bags(&[]), false), piece("iron_helmet", WearSlot::Head));
        assert_eq!(next_piece(&bags(&["diamond_boots", "iron_boots"]), &bags(&[]), false), piece("diamond_boots", WearSlot::Feet));
        assert_eq!(next_piece(&bags(&["diamond_chestplate"]), &bags(&["iron_chestplate"]), false), piece("diamond_chestplate", WearSlot::Torso));
        assert_eq!(next_piece(&bags(&["leather_boots"]), &bags(&["iron_boots"]), false), None);
        assert_eq!(next_piece(&bags(&[]), &bags(&["iron_boots"]), false), None);
    }

    #[test]
    fn in_the_nether_a_golden_piece_goes_on_first_boots_before_the_rest_though_iron_is_better() {
        let carried = bags(&["golden_helmet", "golden_boots", "iron_boots", "iron_helmet"]);
        assert_eq!(next_piece(&carried, &bags(&[]), true), piece("golden_boots", WearSlot::Feet));
        // Out of the nether, gold is only another armor.
        assert_eq!(next_piece(&carried, &bags(&[]), false), piece("iron_boots", WearSlot::Feet));
    }

    #[test]
    fn the_gold_that_is_worn_stays_on_it_is_not_traded_for_iron_in_its_slot() {
        assert_eq!(next_piece(&bags(&["iron_boots"]), &bags(&["golden_boots"]), true), None);
        // But the other slots are dressed, and a second piece of gold is no longer special.
        assert_eq!(next_piece(&bags(&["iron_boots", "iron_helmet"]), &bags(&["golden_boots"]), true), piece("iron_helmet", WearSlot::Head));
        assert_eq!(next_piece(&bags(&["iron_boots"]), &bags(&["golden_boots"]), false), piece("iron_boots", WearSlot::Feet));
    }

    #[test]
    fn a_shield_carried_goes_to_the_off_hand_once() {
        assert_eq!(next_piece(&bags(&["shield"]), &bags(&[]), false), piece("shield", WearSlot::OffHand));
        assert_eq!(next_piece(&bags(&["shield"]), &bags(&["shield"]), false), None);
    }
}
