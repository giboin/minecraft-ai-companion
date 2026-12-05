// What the TypeScript of this layer got from JavaScript itself and that Rust does differently:
// `trim` and `\s` and their own idea of a space, a string counted in UTF-16 code units, numbers
// rounded half up, `normalize('NFD')`, and `localeCompare`. The bot is spoken to in French: where
// the TypeScript reads a name with an accent, this reads it the same.
use std::cmp::Ordering;

use unicode_normalization::UnicodeNormalization;

/** What JavaScript calls white space (`trim`, `\s`): U+FEFF is one, U+0085 is not, the reverse of Rust's `char::is_whitespace`. */
pub fn is_space(character: char) -> bool {
    match character {
        '\u{FEFF}' => true,
        '\u{85}' => false,
        other => other.is_whitespace(),
    }
}

/** `text.trim()`. */
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/** `text.length`: in UTF-16 code units. */
pub fn length(text: &str) -> usize {
    if text.is_ascii() {
        text.len()
    } else {
        text.encode_utf16().count()
    }
}

/** `Math.round`: a half goes up, whatever the sign. */
pub fn round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/**
 * `Math.hypot`, summed the way V8 sums it (scaled by the largest, with Kahan's compensation): a
 * distance compared with a radius falls on the same side here and there, to the last bit.
 */
pub fn hypot(values: &[f64]) -> f64 {
    let max = values.iter().fold(0.0_f64, |max, value| max.max(value.abs()));
    if max == 0.0 || max.is_infinite() {
        return max;
    }
    let mut sum = 0.0;
    let mut compensation = 0.0;
    for value in values {
        let scaled = value.abs() / max;
        let summand = scaled * scaled - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}

/**
 * `text.trim().toLowerCase().replace(/[\s-]+/g, '_')`: how a name somebody typed is turned into
 * one word, in `items.ts`, `livestock.ts` and `places.ts` alike.
 */
pub fn one_word(text: &str) -> String {
    let mut word = String::new();
    let mut in_gap = false;
    for letter in trim(text).to_lowercase().chars() {
        if is_space(letter) || letter == '-' {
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

/** `text.normalize('NFD').replace(/[̀-ͯ]/g, '')`: the letters without their accents. */
pub fn without_accents(text: &str) -> String {
    text.nfd().filter(|letter| !is_mark(*letter)).collect()
}

fn is_mark(letter: char) -> bool {
    ('\u{300}'..='\u{36F}').contains(&letter)
}

// ---- localeCompare ------------------------------------------------------------------
//
// `a.localeCompare(b)` is the collation of ICU, which no crate of this workspace carries. This is
// that order for what the companion sorts with it (ids and names of places: letters with or
// without accents, digits, signs), read off Node: spaces, then signs, then digits, then letters;
// accents only count between words that are otherwise the same, and capitals after that.
// Checked against Node on ASCII and the letters of French. It is not the whole of ICU: letters
// of other alphabets and signs outside ASCII come in the order of their code points, each in
// its class, where ICU has tables.

/** The signs of ASCII in the order ICU gives them, all before the digits. */
const SIGNS: &str = "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$";

/** The accents in the order ICU weighs them, the lightest first (those it takes for nothing or for another one left out). */
const ACCENTS: &[u32] = &[
    0x332, 0x313, 0x314, 0x301, 0x300, 0x306, 0x302, 0x30c, 0x30a, 0x342, 0x308, 0x30b, 0x303, 0x307, 0x338, 0x327, 0x328, 0x304, 0x30d, 0x30e, 0x312, 0x315, 0x31a, 0x33d, 0x33e, 0x33f, 0x346, 0x34a, 0x34b,
    0x34c, 0x350, 0x351, 0x352, 0x357, 0x35b, 0x35d, 0x35e, 0x316, 0x317, 0x318, 0x319, 0x31c, 0x31d, 0x31e, 0x31f, 0x320, 0x329, 0x32a, 0x32b, 0x32c, 0x32f, 0x333, 0x33a, 0x33b, 0x33c, 0x347, 0x348, 0x349,
    0x34d, 0x34e, 0x353, 0x354, 0x355, 0x356, 0x359, 0x35a, 0x35c, 0x35f, 0x362, 0x336, 0x337, 0x335, 0x305, 0x309, 0x30f, 0x310, 0x311, 0x31b, 0x321, 0x322, 0x323, 0x324, 0x325, 0x326, 0x32d, 0x32e, 0x330,
    0x331, 0x334, 0x339, 0x345, 0x358, 0x360, 0x361, 0x363, 0x368, 0x369, 0x364, 0x36a, 0x365, 0x36b, 0x366, 0x36c, 0x36d, 0x367, 0x36e, 0x36f,
];

/** What a character weighs: which one it is (0 for an accent, which is none on its own), its accent, its case. */
#[derive(Clone, Copy)]
struct Weight {
    primary: (u8, u32),
    secondary: u32,
    tertiary: u8,
}

const NO_LETTER: (u8, u32) = (0, 0);

fn letter(primary: (u8, u32), tertiary: u8) -> Weight {
    Weight { primary, secondary: 0, tertiary }
}

fn weights(text: &str) -> Vec<Weight> {
    let mut out = Vec::new();
    for character in text.nfd() {
        // A letter that is two in one is weighed as the two, and told from them by its case only.
        let pair = match character {
            'œ' => Some(("oe", 2)),
            'Œ' => Some(("oe", 3)),
            'æ' => Some(("ae", 2)),
            'Æ' => Some(("ae", 3)),
            'ß' => Some(("ss", 2)),
            _ => None,
        };
        if let Some((letters, tertiary)) = pair {
            out.extend(letters.chars().map(|one| letter((4, one as u32), tertiary)));
        } else if is_mark(character) {
            // U+034F joins and weighs nothing.
            if let Some(rank) = ACCENTS.iter().position(|accent| *accent == character as u32) {
                out.push(Weight { primary: NO_LETTER, secondary: rank as u32 + 1, tertiary: 0 });
            }
        } else if is_space(character) {
            out.push(letter((1, character as u32), 0));
        } else if let Some(rank) = SIGNS.chars().position(|sign| sign == character) {
            out.push(letter((2, rank as u32), 0));
        } else if character.is_ascii_digit() {
            out.push(letter((3, character as u32), 0));
        } else if character.is_alphabetic() {
            let lower = character.to_lowercase().next().unwrap_or(character);
            out.push(letter((4, lower as u32), u8::from(lower != character)));
        } else {
            // A sign outside ASCII: after those of ASCII, before the digits.
            out.push(letter((2, 0x1000 + character as u32), 0));
        }
    }
    out
}

/** `a.localeCompare(b)`, as an `Ordering` (see above for how far it goes). */
pub fn locale_compare(a: &str, b: &str) -> Ordering {
    let (a, b) = (weights(a), weights(b));
    let primary = |weights: &[Weight]| weights.iter().filter(|weight| weight.primary != NO_LETTER).map(|weight| weight.primary).collect::<Vec<_>>();
    let secondary = |weights: &[Weight]| weights.iter().map(|weight| weight.secondary).collect::<Vec<_>>();
    let tertiary = |weights: &[Weight]| weights.iter().map(|weight| weight.tertiary).collect::<Vec<_>>();
    primary(&a).cmp(&primary(&b)).then_with(|| secondary(&a).cmp(&secondary(&b))).then_with(|| tertiary(&a).cmp(&tertiary(&b)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spaces_are_those_of_javascript() {
        assert_eq!(trim("\u{FEFF} a\u{A0}\n"), "a");
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(one_word("  Chez  -  Nous\t"), "chez_nous");
        assert_eq!(one_word("Épée-de fer"), "épée_de_fer");
    }

    #[test]
    fn a_string_is_counted_as_javascript_does() {
        assert_eq!(length("épée"), 4);
        assert_eq!(length("a😀"), 3);
        assert_eq!(round(2.5), 3.0);
        assert_eq!(round(-2.5), -2.0);
        assert_eq!(without_accents("entrepôt étable cœur"), "entrepot etable cœur");
    }

    /** Read off Node: the plain square root of the sum of the squares gives 27, 15 and another last digit. */
    #[test]
    fn a_distance_is_summed_as_v8_sums_it() {
        assert_eq!(hypot(&[2.0, 7.0, 26.0]), 27.000000000000004);
        assert_eq!(hypot(&[2.0, 10.0, 11.0]), 14.999999999999998);
        assert_eq!(hypot(&[1.0, 5.0]), 5.099019513592785);
        assert_eq!(hypot(&[1.0, 12.0]), 12.041594578792294);
        assert_eq!(hypot(&[3.0, -4.0]), 5.0);
        assert_eq!(hypot(&[0.0, 0.0, 0.0]), 0.0);
    }

    /** Sorted by Node (`list.sort((a, b) => a.localeCompare(b))`): each line is in the order it gave. */
    #[test]
    fn words_are_sorted_as_node_sorts_them() {
        let sorted = [
            "10|9|a|A|á|a b|a_b|a-b|a1|ab|ae|æ|af|b|od|oe|œ|of|ss|ß|st",
            "cote|coté|côte|côté",
            "bed_1|bed_10|bed_2|bed1|bedroom|chest_3|chez_nous|étable|ezzz",
        ];
        for line in sorted {
            let words: Vec<&str> = line.split('|').collect();
            let mut again = words.clone();
            again.reverse();
            again.sort_by(|a, b| locale_compare(a, b));
            assert_eq!(again, words);
        }
        assert_eq!(locale_compare("é", "e\u{301}"), Ordering::Equal);
        assert_eq!(locale_compare("a_", "a"), Ordering::Greater);
        assert_eq!(locale_compare("áb", "ac"), Ordering::Less);
    }
}
