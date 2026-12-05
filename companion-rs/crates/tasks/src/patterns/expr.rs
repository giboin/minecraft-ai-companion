// Formulas over the parameters of a pattern, written after an "=": whole numbers,
// parameter names, + - * / % and parentheses. Division rounds down. Nothing else: no comparison, no condition, no call.
// A parameter that is a choice holds a name, not a number: "=crop" alone stands for that name.
// A flag holds true or false, and likewise only stands alone: "=irrigate".
use indexmap::IndexMap;
use vocab::js;

use super::schema::Expr;

/** What a parameter holds for one call of a pattern. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EnvValue {
    Number(i64),
    Name(String),
    Flag(bool),
}

impl From<i64> for EnvValue {
    fn from(number: i64) -> Self {
        EnvValue::Number(number)
    }
}

impl From<&str> for EnvValue {
    fn from(name: &str) -> Self {
        EnvValue::Name(name.to_string())
    }
}

impl From<String> for EnvValue {
    fn from(name: String) -> Self {
        EnvValue::Name(name)
    }
}

impl From<bool> for EnvValue {
    fn from(flag: bool) -> Self {
        EnvValue::Flag(flag)
    }
}

pub type Env = IndexMap<String, EnvValue>;

/** What `nameOf` answers: the name a choice holds, or what a flag says. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Named {
    Name(String),
    Flag(bool),
}

fn is_identifier(text: &str) -> bool {
    let mut characters = text.chars();
    characters.next().is_some_and(|first| first.is_ascii_lowercase()) && characters.all(|character| character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_')
}

/** What a choice or a flag holds, when `text` is nothing but a reference to one ("=crop", "=irrigate"); else null. */
pub fn name_of(text: &str, env: &Env) -> Option<Named> {
    // /^=\s*([a-z][a-z0-9_]*)\s*$/
    let name = js::trim(text.strip_prefix('=')?);
    if !is_identifier(name) {
        return None;
    }
    match env.get(name)? {
        EnvValue::Name(value) => Some(Named::Name(value.clone())),
        EnvValue::Flag(value) => Some(Named::Flag(*value)),
        EnvValue::Number(_) => None,
    }
}

/** The value of a formula, or what is wrong with it. */
pub type Evaluated = Result<i64, String>;

/** /\s*(\d+|[a-z][a-z0-9_]*|[-+*\/%()])/y, one after the other until only spaces are left. */
fn tokens(source: &str) -> Result<Vec<&str>, String> {
    let mut found = Vec::new();
    let mut rest = source;
    loop {
        rest = rest.trim_start_matches(js::is_space);
        let Some(first) = rest.chars().next() else { break };
        let length = if first.is_ascii_digit() {
            rest.find(|character: char| !character.is_ascii_digit()).unwrap_or(rest.len())
        } else if first.is_ascii_lowercase() {
            rest.find(|character: char| !(character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_')).unwrap_or(rest.len())
        } else if "-+*/%()".contains(first) {
            1
        } else {
            return Err(format!("unexpected \"{first}\" in \"{source}\""));
        };
        found.push(&rest[..length]);
        rest = &rest[length..];
    }
    Ok(found)
}

/** The formula being read: its tokens, how far the reading is, and the parameters. */
struct Reading<'a> {
    list: Vec<&'a str>,
    at: usize,
    env: &'a Env,
    expr: &'a str,
}

// The arithmetic is that of JavaScript, on its one kind of number: a formula too long for a whole
// number of 64 bits is read as JavaScript reads it, and cut to one at the very end.
impl<'a> Reading<'a> {
    fn peek(&self) -> Option<&'a str> {
        self.list.get(self.at).copied()
    }

    fn next(&mut self) -> Option<&'a str> {
        let token = self.list.get(self.at).copied();
        self.at += 1;
        token
    }

    fn fail<T>(&self, message: impl AsRef<str>) -> Result<T, String> {
        Err(format!("{} in \"{}\"", message.as_ref(), self.expr))
    }

    fn atom(&mut self) -> Result<f64, String> {
        let Some(token) = self.next() else { return self.fail("something is missing at the end") };
        if token == "(" {
            let inner = self.sum()?;
            if self.next() != Some(")") {
                return self.fail("a \")\" is missing");
            }
            return Ok(inner);
        }
        if token == "-" {
            return Ok(-self.atom()?);
        }
        if token.bytes().all(|byte| byte.is_ascii_digit()) {
            return Ok(token.parse::<f64>().unwrap_or(f64::INFINITY));
        }
        if token.starts_with(|first: char| first.is_ascii_lowercase()) {
            return match self.env.get(token) {
                Some(EnvValue::Name(value)) => self.fail(format!("\"{token}\" is a choice (here \"{value}\"), not a number: it can only stand alone, as \"={token}\"")),
                Some(EnvValue::Flag(value)) => self.fail(format!("\"{token}\" is a flag (here {value}), not a number: it can only stand alone, as \"={token}\"")),
                Some(EnvValue::Number(value)) => Ok(*value as f64),
                None => self.fail(format!("\"{token}\" is not a parameter")),
            };
        }
        self.fail(format!("unexpected \"{token}\""))
    }

    fn product(&mut self) -> Result<f64, String> {
        let mut left = self.atom()?;
        while let Some(op @ ("*" | "/" | "%")) = self.peek() {
            let op = op.as_bytes()[0];
            self.at += 1;
            let right = self.atom()?;
            if op != b'*' && right == 0.0 {
                return self.fail("division by zero");
            }
            left = match op {
                b'*' => left * right,
                b'/' => (left / right).floor(),
                _ => left % right,
            };
        }
        Ok(left)
    }

    fn sum(&mut self) -> Result<f64, String> {
        let mut left = self.product()?;
        while let Some(op @ ("+" | "-")) = self.peek() {
            let plus = op == "+";
            self.at += 1;
            let right = self.product()?;
            left = if plus { left + right } else { left - right };
        }
        Ok(left)
    }
}

pub fn evaluate(expr: &Expr, env: &Env) -> Evaluated {
    let expr = match expr {
        Expr::Number(number) => return Ok(*number),
        Expr::Formula(formula) => formula.strip_prefix('=').unwrap_or(formula),
    };
    let list = tokens(expr)?;
    let mut reading = Reading { list, at: 0, env, expr };
    let value = reading.sum()?;
    if let Some(token) = reading.peek() {
        return reading.fail(format!("unexpected \"{token}\""));
    }
    Ok(value as i64)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(size: i64) -> Env {
        Env::from([("size".to_string(), EnvValue::Number(size))])
    }

    fn formula(text: &str, env: &Env) -> Evaluated {
        evaluate(&Expr::from(text), env)
    }

    #[test]
    fn formulas_whole_numbers_parameters_the_four_operations() {
        assert_eq!(formula("=(size - 1) / 2 + 3 * 2", &env(6)), Ok(8));
        assert_eq!(formula("=-size % 4", &env(6)), Ok(-2));
        assert!(formula("=size / 0", &env(6)).is_err());
        assert!(formula("=width + 1", &env(6)).is_err());
        assert!(formula("=size > 2", &env(6)).is_err());
        assert!(formula("=size +", &env(6)).is_err());
    }

    // What the TypeScript answers to the same calls (node, on expr.ts): the words of each refusal,
    // a division that rounds down below zero, and what only stands alone.
    #[test]
    fn what_is_wrong_with_a_formula_is_said_in_the_words_of_the_typescript() {
        let mut given = env(6);
        given.insert("crop".to_string(), EnvValue::from("carrots"));
        given.insert("irrigate".to_string(), EnvValue::from(true));
        assert_eq!(evaluate(&Expr::Number(-3), &given), Ok(-3));
        assert_eq!(formula("=-7 / 2", &given), Ok(-4));
        assert_eq!(formula("=7 % -2", &given), Ok(1));
        assert_eq!(formula("= ( size )\u{a0}* 2", &given), Ok(12));
        assert_eq!(formula("size", &given), Ok(6));
        assert_eq!(formula("=size / 0", &given), Err("division by zero in \"size / 0\"".to_string()));
        assert_eq!(formula("=size % 0", &given), Err("division by zero in \"size % 0\"".to_string()));
        assert_eq!(formula("=width + 1", &given), Err("\"width\" is not a parameter in \"width + 1\"".to_string()));
        assert_eq!(formula("=size > 2", &given), Err("unexpected \">\" in \"size > 2\"".to_string()));
        assert_eq!(formula("=size +", &given), Err("something is missing at the end in \"size +\"".to_string()));
        assert_eq!(formula("=(size", &given), Err("a \")\" is missing in \"(size\"".to_string()));
        assert_eq!(formula("=size 2", &given), Err("unexpected \"2\" in \"size 2\"".to_string()));
        assert_eq!(formula("=size * é", &given), Err("unexpected \"é\" in \"size * é\"".to_string()));
        assert_eq!(formula("=)", &given), Err("unexpected \")\" in \")\"".to_string()));
        assert_eq!(formula("=", &given), Err("something is missing at the end in \"\"".to_string()));
        assert_eq!(formula("=crop + 1", &given), Err("\"crop\" is a choice (here \"carrots\"), not a number: it can only stand alone, as \"=crop\" in \"crop + 1\"".to_string()));
        assert_eq!(formula("=irrigate", &given), Err("\"irrigate\" is a flag (here true), not a number: it can only stand alone, as \"=irrigate\" in \"irrigate\"".to_string()));
        assert_eq!(name_of("= crop ", &given), Some(Named::Name("carrots".to_string())));
        assert_eq!(name_of("=irrigate", &given), Some(Named::Flag(true)));
        assert_eq!(name_of("=size", &given), None);
        assert_eq!(name_of("=crop + 1", &given), None);
        assert_eq!(name_of("crop", &given), None);
        assert_eq!(name_of("=other", &given), None);
    }
}
