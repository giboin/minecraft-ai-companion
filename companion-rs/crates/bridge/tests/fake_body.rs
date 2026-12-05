//! The line to the body, against a body that is twenty lines of test: a socket that says hello and
//! answers what the test tells it to. What mineflayer does behind the real one is not this crate's.
use std::io::{BufRead, BufReader, Write};
use std::net::TcpStream;
use std::time::Duration;

use bridge::{BodyEvent, Door, Incoming, Port};
use serde_json::{json, Value};

/// Connect as the body would, say hello, then answer every call with `answer` (lines to send back).
fn fake_body(port: u16, token: String, answer: impl Fn(u64, &str, &Value) -> Vec<Value> + Send + 'static) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let reader = BufReader::new(stream.try_clone().unwrap());
        writeln!(stream, "{}", json!({ "t": "hello", "token": token, "settings": { "port": 55916 } })).unwrap();
        for line in reader.lines() {
            let Ok(line) = line else { break };
            let message: Value = serde_json::from_str(&line).unwrap();
            if message["t"] != "call" {
                continue;
            }
            let lines = answer(message["id"].as_u64().unwrap(), message["method"].as_str().unwrap(), &message["args"]);
            // An empty answer is a body that hangs up in the middle of a call.
            if lines.is_empty() {
                return;
            }
            for line in lines {
                writeln!(stream, "{line}").unwrap();
            }
        }
    })
}

const SOON: Duration = Duration::from_secs(5);

#[test]
fn a_stranger_that_knocks_is_not_let_in() {
    let door = Door::open().unwrap();
    let body = fake_body(door.port(), "not the token".to_string(), |_, _, _| vec![]);
    assert!(door.admit(SOON).is_err());
    body.join().unwrap();
}

#[test]
fn nobody_at_the_door_is_said_after_the_wait() {
    let door = Door::open().unwrap();
    let error = door.admit(Duration::from_millis(100)).err().unwrap();
    assert!(error.to_string().contains("did not connect"), "{error}");
}

#[test]
fn a_question_is_answered_on_the_spot_and_a_refusal_is_an_error() {
    let door = Door::open().unwrap();
    let _body = fake_body(door.port(), door.token().to_string(), |id, method, args| match method {
        "position" => vec![json!({ "t": "result", "id": id, "ok": true, "value": { "x": 1, "y": 64, "z": -3 } })],
        "echo" => vec![json!({ "t": "result", "id": id, "ok": true, "value": args })],
        _ => vec![json!({ "t": "result", "id": id, "ok": false, "error": "no world.nothing" })],
    });
    let (link, settings, _incoming) = door.admit(SOON).unwrap();
    assert_eq!(settings["port"], json!(55916));
    assert_eq!(link.ask(Port::World, "position", vec![]).unwrap(), json!({ "x": 1, "y": 64, "z": -3 }));
    assert_eq!(link.ask(Port::World, "echo", vec![json!("oak_log"), json!(3)]).unwrap(), json!(["oak_log", 3]));
    let refused = link.ask(Port::World, "nothing", vec![]).err().unwrap().to_string();
    assert!(refused.contains("no world.nothing"), "{refused}");
}

#[tokio::test(flavor = "current_thread")]
async fn a_gesture_is_awaited_while_what_the_body_tells_unasked_comes_through() {
    let door = Door::open().unwrap();
    let _body = fake_body(door.port(), door.token().to_string(), |id, _, _| {
        vec![
            json!({ "t": "event", "event": { "type": "chat", "username": "liandrox", "message": "hello", "whisper": false } }),
            json!({ "t": "result", "id": id, "ok": true, "value": { "ok": true } }),
        ]
    });
    let (link, _, mut incoming) = door.admit(SOON).unwrap();
    assert_eq!(link.run(Port::Skills, "goTo", vec![]).await.unwrap(), json!({ "ok": true }));
    match incoming.recv().await {
        Some(Incoming::Event(BodyEvent::Chat { username, message, whisper })) => assert_eq!((username.as_str(), message.as_str(), whisper), ("liandrox", "hello", false)),
        other => panic!("expected the chat, got {other:?}"),
    }
}

#[tokio::test(flavor = "current_thread")]
async fn the_trees_a_mine_begins_are_told_to_that_call_before_it_answers() {
    let door = Door::open().unwrap();
    let _body = fake_body(door.port(), door.token().to_string(), |id, _, _| {
        let stump = |x: i64| json!({ "t": "event", "event": { "type": "felled", "call": id, "stump": { "feet": [{ "x": x, "y": 64, "z": 0 }], "sapling": "oak_sapling" } } });
        vec![
            stump(1),
            // A tree of another call is nobody's here.
            json!({ "t": "event", "event": { "type": "felled", "call": id + 100, "stump": { "feet": [], "sapling": "birch_sapling" } } }),
            stump(2),
            json!({ "t": "result", "id": id, "ok": true, "value": { "ok": true } }),
        ]
    });
    let (link, _, _incoming) = door.admit(SOON).unwrap();
    let told = std::cell::RefCell::new(Vec::new());
    link.run_mine(vec![], &|stump| told.borrow_mut().push((stump.feet[0].x, stump.sapling.to_string()))).await.unwrap();
    assert_eq!(*told.borrow(), [(1, "oak_sapling".to_string()), (2, "oak_sapling".to_string())]);
}

#[tokio::test(flavor = "current_thread")]
async fn a_body_that_goes_away_fails_what_waited_and_is_said_once() {
    let door = Door::open().unwrap();
    let _body = fake_body(door.port(), door.token().to_string(), |_, _, _| vec![]);
    let (link, _, mut incoming) = door.admit(SOON).unwrap();
    let gone = link.run(Port::Skills, "goTo", vec![]).await.err().unwrap().to_string();
    assert!(gone.contains("closed the socket"), "{gone}");
    assert!(matches!(incoming.recv().await, Some(Incoming::Closed(_))));
}
