// What the TypeScript got from JavaScript itself and that Rust does differently: a string counted
// and cut in UTF-16 code units (`length`, `slice`), `trim` and its own idea of a space,
// `replaceAll` and the `$` of its replacement, `Date.now()`. The bot is spoken to in French and
// reads a wiki full of signs: where the TypeScript counts, this counts the same.
use std::rc::Rc;
use std::time::{SystemTime, UNIX_EPOCH};

/** A clock, in milliseconds since 1970: what a test passes in place of `Date.now`. */
pub type Clock = Rc<dyn Fn() -> i64>;

/** `Date.now()`. */
pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |since| since.as_millis() as i64)
}

/** `text.length`: in UTF-16 code units. */
pub fn length(text: &str) -> usize {
    if text.is_ascii() {
        text.len()
    } else {
        text.encode_utf16().count()
    }
}

/**
 * `text.slice(start, end)`, both counted in UTF-16 code units, a negative one from the end.
 * A cut that falls inside a character outside the basic plane (an emoji) leaves half of it in
 * JavaScript; here that half is U+FFFD, so that the length is the same.
 */
pub fn slice(text: &str, start: i64, end: Option<i64>) -> String {
    let total = length(text) as i64;
    let bound = |index: i64| if index < 0 { (total + index).max(0) } else { index.min(total) };
    let (from, to) = (bound(start), bound(end.unwrap_or(total)));
    if from >= to {
        return String::new();
    }
    if text.is_ascii() {
        return text[from as usize..to as usize].to_string();
    }
    let mut out = String::new();
    let mut at = 0i64;
    for character in text.chars() {
        let units = character.len_utf16() as i64;
        let (first, last) = (at, at + units);
        at = last;
        if last <= from {
            continue;
        }
        if first >= to {
            break;
        }
        out.push(if first >= from && last <= to { character } else { char::REPLACEMENT_CHARACTER });
    }
    out
}

/** `text.slice(0, length)`. */
pub fn head(text: &str, length: usize) -> String {
    slice(text, 0, Some(length as i64))
}

/** The UTF-16 index of a byte index of `text`: what `indexOf` would have answered. */
pub fn index_of_byte(text: &str, byte: usize) -> usize {
    length(&text[..byte])
}

/** What JavaScript calls white space (`trim`, `\s`): not quite the set of Rust's `char::is_whitespace`. */
pub fn is_space(character: char) -> bool {
    matches!(character, '\t' | '\n' | '\u{B}' | '\u{C}' | '\r' | ' ' | '\u{A0}' | '\u{1680}' | '\u{2000}'..='\u{200A}' | '\u{2028}' | '\u{2029}' | '\u{202F}' | '\u{205F}' | '\u{3000}' | '\u{FEFF}')
}

/** `\s` of a JavaScript regular expression, as a character class for the `regex` crate. */
pub const SPACE: &str = r"[\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}]";
/** `\S` of a JavaScript regular expression. */
pub const NOT_SPACE: &str = r"[^\t\n\x0B\x0C\r \u{A0}\u{1680}\u{2000}-\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}\u{FEFF}]";

/** `text.trim()`. */
pub fn trim(text: &str) -> &str {
    text.trim_matches(is_space)
}

/** `text.trimEnd()`. */
pub fn trim_end(text: &str) -> &str {
    text.trim_end_matches(is_space)
}

/**
 * `text.replaceAll(pattern, replacement)` for a string pattern. As in JavaScript, the replacement
 * is not taken to the letter: `$$` is a dollar, `$&` what was matched, `` $` `` what comes before
 * it and `$'` what comes after.
 */
pub fn replace_all(text: &str, pattern: &str, replacement: &str) -> String {
    if pattern.is_empty() || !text.contains(pattern) {
        return text.to_string();
    }
    let literal = !replacement.contains('$');
    let mut out = String::with_capacity(text.len());
    let mut from = 0;
    while let Some(found) = text[from..].find(pattern) {
        let start = from + found;
        let end = start + pattern.len();
        out.push_str(&text[from..start]);
        if literal {
            out.push_str(replacement);
        } else {
            let mut rest = replacement.chars().peekable();
            while let Some(character) = rest.next() {
                if character != '$' {
                    out.push(character);
                    continue;
                }
                match rest.peek() {
                    Some('$') => out.push('$'),
                    Some('&') => out.push_str(pattern),
                    Some('`') => out.push_str(&text[..start]),
                    Some('\'') => out.push_str(&text[end..]),
                    _ => {
                        out.push('$');
                        continue;
                    }
                }
                rest.next();
            }
        }
        from = end;
    }
    out.push_str(&text[from..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_string_is_counted_and_cut_as_javascript_does() {
        assert_eq!(length("été"), 3);
        assert_eq!(length("a😀b"), 4);
        assert_eq!(slice("été comme hiver", 0, Some(3)), "été");
        assert_eq!(slice("a😀b", 0, Some(3)), "a😀");
        assert_eq!(slice("a😀b", 0, Some(2)), "a\u{FFFD}");
        assert_eq!(slice("abcdef", 2, None), "cdef");
        assert_eq!(slice("abcdef", 0, Some(-2)), "abcd");
        assert_eq!(slice("abcdef", 4, Some(2)), "");
        assert_eq!(index_of_byte("é: x", 2), 1);
    }

    #[test]
    fn spaces_are_those_of_javascript() {
        assert_eq!(trim("\u{FEFF} a\u{A0}\n"), "a");
        // The "next line" sign is a space for Rust, not for JavaScript.
        assert_eq!(trim("\u{85}a"), "\u{85}a");
        assert_eq!(trim_end(" a \t"), " a");
    }

    #[test]
    fn a_replacement_reads_its_dollars() {
        assert_eq!(replace_all("Hi $NAME, $NAME!", "$NAME", "Andy"), "Hi Andy, Andy!");
        assert_eq!(replace_all("a $X b", "$X", "5$$"), "a 5$ b");
        assert_eq!(replace_all("a $X b", "$X", "[$&]"), "a [$X] b");
        assert_eq!(replace_all("a $X b", "$X", "$`|$'"), "a a | b b");
        assert_eq!(replace_all("a $X b", "$X", "$1 $"), "a $1 $ b");
    }
}
