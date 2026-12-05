//! Which lines of the game's chat are a player talking to the bot: `respondFunc` of the Node bot's `agent.ts`.

const IGNORED_MESSAGES: [&str; 6] = ["Set own game mode to", "Set the time to", "Set the difficulty to", "Teleported ", "Set the weather to", "Gamerule "];

/// True when `message`, said by `username`, is for the companion to answer.
pub fn heard(bot: &str, only_chat_with: &[String], username: &str, message: &str) -> bool {
    if message.is_empty() || username.is_empty() || username == bot {
        return false;
    }
    if !only_chat_with.is_empty() && !only_chat_with.iter().any(|name| name == username) {
        return false;
    }
    if IGNORED_MESSAGES.iter().any(|prefix| message.starts_with(prefix)) {
        return false;
    }
    // Feedback of a command run by a player, echoed as "[player: Set … to …]": what is left of it
    // ends on a bracket that nothing opened. It may hold brackets of its own ("Gave 1 [Stick] to
    // andy]"), which a player's "look at this [thing]" closes as many times as it opens.
    !(message.ends_with(']') && message.matches(']').count() > message.matches('[').count())
}

/// What goes to the game's chat: newlines are read as separate chats, which triggers spam filters.
pub fn one_line(message: &str) -> String {
    message.trim().replace('\n', " ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_player_is_heard_and_the_game_talking_to_itself_is_not() {
        let nobody: [String; 0] = [];
        assert!(heard("andy", &nobody, "liandrox", "get me some wood"));
        assert!(heard("andy", &nobody, "liandrox", "look at this [thing]"));
        assert!(!heard("andy", &nobody, "andy", "On my way."));
        assert!(!heard("andy", &nobody, "liandrox", ""));
        assert!(!heard("andy", &nobody, "liandrox", "Set the time to 1000"));
        assert!(!heard("andy", &nobody, "liandrox", "Gave 1 [Stick] to andy]"));
        let only = ["steve".to_string()];
        assert!(!heard("andy", &only, "liandrox", "hello"));
        assert!(heard("andy", &only, "steve", "hello"));
    }

    #[test]
    fn what_is_said_in_the_game_is_one_line() {
        assert_eq!(one_line("  first\nsecond \n"), "first second");
    }
}
