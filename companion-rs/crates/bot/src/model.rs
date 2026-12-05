//! The model server, spoken to over HTTP: the Rust counterpart of `src/models/` for the servers
//! that speak the OpenAI chat API (LM Studio, vLLM, OpenAI, OpenRouter, Ollama's `/v1`). The
//! companion is made for a small local model behind LM Studio; the other providers of the Node bot
//! (Anthropic, Gemini...) have their own protocols and are not spoken here.
use std::time::Duration;

use anyhow::{anyhow, bail, Context, Result};
use async_trait::async_trait;
use companion::brain::{ChatModel, ChatTurn, Role, TokenLogprob};
use futures::StreamExt;
use once_cell::sync::Lazy;
use regex::Regex;
use serde_json::{json, Map, Value};
use tokio_util::sync::CancellationToken;

/// Several times the longest turn seen: a full set of tasks with free-form boxes.
const MAX_ANSWER_TOKENS: u64 = 2000;
/// The most the servers send back; a closed question has far fewer options.
const TOP_LOGPROBS: u64 = 20;

/// What a profile's `model` entry comes down to: which server, which model, with what parameters.
#[derive(Debug, Clone)]
pub struct ModelChoice {
    pub api: String,
    pub model: Option<String>,
    pub url: Option<String>,
    pub params: Map<String, Value>,
}

struct Server {
    api: &'static str,
    url: &'static str,
    /// The name of the key in `keys.json` or the environment; none for a local server.
    key: Option<&'static str>,
    default_model: &'static str,
    /// Whether the server sends the log probabilities a closed question is read from.
    logprobs: bool,
}

const SERVERS: &[Server] = &[
    Server { api: "lmstudio", url: "http://localhost:1234/v1", key: None, default_model: "andy-4.1", logprobs: true },
    Server { api: "vllm", url: "http://0.0.0.0:8000/v1", key: None, default_model: "", logprobs: true },
    Server { api: "ollama", url: "http://127.0.0.1:11434/v1", key: None, default_model: "sweaterdog/andy-4:micro-q8_0", logprobs: false },
    Server { api: "openai", url: "https://api.openai.com/v1", key: Some("OPENAI_API_KEY"), default_model: "gpt-4o-mini", logprobs: false },
    Server { api: "openrouter", url: "https://openrouter.ai/api/v1", key: Some("OPENROUTER_API_KEY"), default_model: "", logprobs: false },
];

/// `selectAPI` of `_model_map.js`: a profile names its model as a string ("lmstudio/andy-4.2") or
/// as an object with `api`, `model`, `url` and `params`.
pub fn select_api(entry: &Value) -> Result<ModelChoice> {
    let (mut api, mut model, url, params) = match entry {
        Value::String(name) => (None, Some(name.clone()), None, Map::new()),
        Value::Object(fields) => (
            fields.get("api").and_then(Value::as_str).map(str::to_string),
            fields.get("model").and_then(Value::as_str).map(str::to_string),
            fields.get("url").and_then(Value::as_str).map(str::to_string),
            fields.get("params").and_then(Value::as_object).cloned().unwrap_or_default(),
        ),
        _ => bail!("the profile has no model"),
    };
    // backwards compatibility with local->ollama
    if api.as_deref().is_some_and(|api| api.contains("local")) || model.as_deref().is_some_and(|model| model.contains("local")) {
        api = Some("ollama".into());
        model = model.map(|model| model.replace("local", "ollama"));
    }
    let name = model.clone().unwrap_or_default();
    let api = match api {
        Some(api) => api,
        None => {
            let known = SERVERS.iter().map(|server| server.api).chain(["anthropic", "google", "xai", "mistral", "deepseek", "qwen", "groq", "azure", "cerebras", "huggingface", "hyperbolic", "mercury", "novita", "replicate"]);
            let by_prefix = known.into_iter().find(|api| name.starts_with(api)).map(str::to_string);
            by_prefix
                .or_else(|| (name.contains("gpt") || name.contains("o1") || name.contains("o3")).then(|| "openai".to_string()))
                .ok_or_else(|| anyhow!("Unknown model: {name}"))?
        }
    };
    let model = name.replacen(&format!("{api}/"), "", 1);
    let model = if model.is_empty() || SERVERS.iter().any(|server| server.api == model) { None } else { Some(model) };
    Ok(ModelChoice { api, model, url, params })
}

/// A key of `keys.json` (looked for in `root`), else of the environment.
fn key_named(root: &std::path::Path, name: &str) -> Result<String> {
    let from_file = std::fs::read_to_string(root.join("keys.json")).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()).and_then(|keys| keys.get(name).and_then(Value::as_str).map(str::to_string)).filter(|key| !key.is_empty());
    from_file.or_else(|| std::env::var(name).ok()).ok_or_else(|| anyhow!("API key \"{name}\" not found in keys.json or environment variables!"))
}

pub struct OpenAiModel {
    client: reqwest::Client,
    pub base_url: String,
    pub api: String,
    key: String,
    model: String,
    params: Map<String, Value>,
    logprobs: bool,
}

impl OpenAiModel {
    pub fn new(choice: &ModelChoice, root: &std::path::Path) -> Result<OpenAiModel> {
        let server = SERVERS.iter().find(|server| server.api == choice.api).ok_or_else(|| {
            anyhow!("The Rust bot speaks to OpenAI-compatible servers only ({}); the profile asks for \"{}\". Use the Node bot for that provider, or serve the model behind one of these.", SERVERS.iter().map(|s| s.api).collect::<Vec<_>>().join(", "), choice.api)
        })?;
        let key = match server.key {
            Some(name) => key_named(root, name)?,
            // A local server ignores it, but some refuse a request without one.
            None => "lm-studio".to_string(),
        };
        Ok(OpenAiModel {
            client: reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).build()?,
            base_url: choice.url.clone().unwrap_or_else(|| server.url.to_string()).trim_end_matches('/').to_string(),
            api: server.api.to_string(),
            key,
            model: choice.model.clone().unwrap_or_else(|| server.default_model.to_string()),
            params: choice.params.clone(),
            logprobs: server.logprobs,
        })
    }

    fn body(&self, fields: Value) -> Value {
        let mut body = fields.as_object().cloned().unwrap_or_default();
        // The profile's parameters come last: they may set their own ceiling.
        for (key, value) in &self.params {
            body.insert(key.clone(), value.clone());
        }
        Value::Object(body)
    }

    async fn post(&self, body: &Value) -> Result<reqwest::Response> {
        let response = self.client.post(format!("{}/chat/completions", self.base_url)).bearer_auth(&self.key).json(body).send().await.with_context(|| format!("the model server at {} did not answer", self.base_url))?;
        if !response.status().is_success() {
            let status = response.status();
            let text = response.text().await.unwrap_or_default();
            bail!("the model server answered {status}: {}", text.chars().take(500).collect::<String>());
        }
        Ok(response)
    }

    async fn complete(&self, turns: &[ChatTurn], system: &str) -> Result<String> {
        let body = self.body(json!({ "model": self.model, "messages": messages(system, turns), "stop": "***" }));
        let answer: Value = self.post(&body).await?.json().await?;
        let choice = &answer["choices"][0];
        if choice["finish_reason"] == "length" {
            bail!("Context length exceeded");
        }
        Ok(strip_thinking(choice["message"]["content"].as_str().unwrap_or_default()))
    }
}

/// The system message, then the turns in the strict order the servers want.
fn messages(system: &str, turns: &[ChatTurn]) -> Vec<Value> {
    let mut messages = vec![json!({ "role": "system", "content": system })];
    messages.extend(strict_format(turns).into_iter().map(|(role, content)| json!({ "role": role, "content": content })));
    messages
}

/// `strictFormat` of `utils/text.js`: system messages become user messages prefixed with SYSTEM:,
/// repeated user messages are joined, repeated assistant messages are separated by a filler.
pub fn strict_format(turns: &[ChatTurn]) -> Vec<(&'static str, String)> {
    const FILLER: (&str, &str) = ("user", "_");
    let mut messages: Vec<(&'static str, String)> = Vec::new();
    let mut previous: Option<&'static str> = None;
    for turn in turns {
        let content = turn.content.trim();
        let (role, content) = match turn.role {
            Role::System => ("user", format!("SYSTEM: {content}")),
            Role::User => ("user", content.to_string()),
            Role::Assistant => ("assistant", content.to_string()),
        };
        if previous == Some(role) && role == "assistant" {
            messages.push((FILLER.0, FILLER.1.to_string()));
            messages.push((role, content));
        } else if previous == Some(role) {
            if let Some(last) = messages.last_mut() {
                last.1.push('\n');
                last.1.push_str(&content);
            }
        } else {
            messages.push((role, content));
        }
        previous = Some(role);
    }
    if messages.first().is_some_and(|first| first.0 != "user") {
        messages.insert(0, (FILLER.0, FILLER.1.to_string()));
    }
    if messages.is_empty() {
        messages.push((FILLER.0, FILLER.1.to_string()));
    }
    messages
}

static THINKING: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?s)<think>.*?</think>").unwrap());

/// Remove the reasoning block some local models emit before their answer.
pub fn strip_thinking(text: &str) -> String {
    if !text.contains("</think>") {
        return text.trim().to_string();
    }
    let text = if text.contains("<think>") { text.to_string() } else { format!("<think>{text}") };
    THINKING.replace_all(&text, "").trim().to_string()
}

/// Wait for `work` unless `signal` fires first: dropping the request closes the connection, and
/// the server stops generating.
async fn unless_aborted<T>(signal: Option<&CancellationToken>, work: impl std::future::Future<Output = Result<T>>) -> Result<T> {
    match signal {
        None => work.await,
        Some(signal) => tokio::select! {
            biased;
            _ = signal.cancelled() => Err(anyhow!("This operation was aborted")),
            result = work => result,
        },
    }
}

#[async_trait(?Send)]
impl ChatModel for OpenAiModel {
    async fn send_request(&self, turns: &[ChatTurn], system: &str) -> Result<String> {
        let mut turns = turns;
        loop {
            match self.complete(turns, system).await {
                Ok(answer) => return Ok(answer),
                Err(err) if (err.to_string().contains("Context length exceeded") || err.to_string().contains("context_length_exceeded")) && turns.len() > 1 => {
                    println!("Context length exceeded, trying again with shorter context.");
                    turns = &turns[1..];
                }
                Err(err) => {
                    eprintln!("{err:#}");
                    return Ok("My brain disconnected, try again.".to_string());
                }
            }
        }
    }

    fn can_structure(&self) -> bool {
        true
    }

    /// Schema-constrained, streamed so that aborting closes the connection and stops the generation on the server.
    async fn send_structured(&self, turns: &[ChatTurn], system: &str, schema: &Value, signal: Option<&CancellationToken>) -> Result<String> {
        let body = self.body(json!({
            "model": self.model,
            "messages": messages(system, turns),
            "response_format": { "type": "json_schema", "json_schema": { "name": "answer", "strict": true, "schema": schema } },
            "stream": true,
            // A structured answer is short. Without a ceiling, a model that starts repeating itself
            // inside the JSON never stops, and every request behind it waits.
            "max_tokens": MAX_ANSWER_TOKENS,
        }));
        unless_aborted(signal, async {
            let mut stream = self.post(&body).await?.bytes_stream();
            let mut pending = Vec::<u8>::new();
            let mut text = String::new();
            while let Some(chunk) = stream.next().await {
                pending.extend_from_slice(&chunk.context("the model server stopped in the middle of its answer")?);
                while let Some(end) = pending.iter().position(|byte| *byte == b'\n') {
                    let line: Vec<u8> = pending.drain(..=end).collect();
                    let line = String::from_utf8_lossy(&line);
                    let Some(data) = line.trim().strip_prefix("data:") else { continue };
                    let data = data.trim();
                    if data == "[DONE]" {
                        continue;
                    }
                    if let Ok(event) = serde_json::from_str::<Value>(data) {
                        if let Some(error) = event.get("error") {
                            bail!("the model server failed while answering: {error}");
                        }
                        text.push_str(event["choices"][0]["delta"]["content"].as_str().unwrap_or_default());
                    }
                }
            }
            Ok(strip_thinking(&text))
        })
        .await
    }

    fn reads_first_token(&self) -> bool {
        self.logprobs
    }

    /// The tokens the answer may start with, likeliest first: nothing is sampled.
    async fn first_token(&self, system: &str, user: &str, signal: Option<&CancellationToken>) -> Result<Vec<TokenLogprob>> {
        let body = self.body(json!({
            "model": self.model,
            "messages": [{ "role": "system", "content": system }, { "role": "user", "content": user }],
            "max_tokens": 1,
            "temperature": 0,
            "logprobs": true,
            "top_logprobs": TOP_LOGPROBS,
        }));
        unless_aborted(signal, async {
            let answer: Value = self.post(&body).await?.json().await?;
            let top = answer["choices"][0]["logprobs"]["content"][0]["top_logprobs"].as_array().ok_or_else(|| anyhow!("The server sent no log probabilities for {}: it cannot answer a closed question.", self.model))?;
            Ok(top.iter().filter_map(|entry| Some(TokenLogprob { token: entry["token"].as_str()?.to_string(), logprob: entry["logprob"].as_f64()? })).collect())
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_profile_names_its_server_by_prefix_or_by_field() {
        let choice = select_api(&json!({ "api": "lmstudio", "model": "andy-4.2", "params": { "reasoning_effort": "none" } })).unwrap();
        assert_eq!((choice.api.as_str(), choice.model.as_deref()), ("lmstudio", Some("andy-4.2")));
        assert_eq!(choice.params["reasoning_effort"], "none");
        let choice = select_api(&json!("lmstudio/andy-4.2")).unwrap();
        assert_eq!((choice.api.as_str(), choice.model.as_deref()), ("lmstudio", Some("andy-4.2")));
        let choice = select_api(&json!("gpt-4o-mini")).unwrap();
        assert_eq!((choice.api.as_str(), choice.model.as_deref()), ("openai", Some("gpt-4o-mini")));
        assert_eq!(select_api(&json!("lmstudio")).unwrap().model, None);
    }

    #[test]
    fn turns_are_put_in_the_strict_order_servers_want() {
        let turns = [ChatTurn::new(Role::System, "one"), ChatTurn::new(Role::User, " louis: two "), ChatTurn::new(Role::Assistant, "a"), ChatTurn::new(Role::Assistant, "b")];
        let formatted = strict_format(&turns);
        assert_eq!(formatted, vec![("user", "SYSTEM: one\nlouis: two".to_string()), ("assistant", "a".to_string()), ("user", "_".to_string()), ("assistant", "b".to_string())]);
        assert_eq!(strict_format(&[]), vec![("user", "_".to_string())]);
    }

    #[test]
    fn the_reasoning_block_is_removed() {
        assert_eq!(strip_thinking("<think>hm</think> {\"a\":1} "), "{\"a\":1}");
        assert_eq!(strip_thinking("hm</think>ok"), "ok");
        assert_eq!(strip_thinking(" plain "), "plain");
    }

    /// A model server reduced to what this client reads of one: the stream of a structured answer, cut in the
    /// middle of a line as a network cuts it, and the log probabilities of a first token.
    async fn fake_server() -> String {
        use axum::body::Body;
        let answer = |axum::Json(asked): axum::Json<Value>| async move {
            if asked["stream"] == true {
                assert_eq!(asked["response_format"]["json_schema"]["schema"]["type"], "object");
                assert_eq!(asked["reasoning_effort"], "none", "the profile's parameters go with every request");
                let piece = |content: &str| format!("data: {}\n\n", json!({ "choices": [{ "delta": { "content": content } }] }));
                let whole = format!("{}{}{}data: [DONE]\n\n", piece("{\"reply\":"), piece("\"salut\""), piece("}"));
                let (first, second) = whole.split_at(whole.len() / 2 + 3);
                let chunks = [first.to_string(), second.to_string()].map(Ok::<_, std::io::Error>);
                Body::from_stream(futures::stream::iter(chunks))
            } else {
                assert_eq!(asked["max_tokens"], 1);
                Body::from(json!({ "choices": [{ "logprobs": { "content": [{ "top_logprobs": [{ "token": "B", "logprob": -0.1 }, { "token": "A", "logprob": -2.5 }] }] } }] }).to_string())
            }
        };
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let url = format!("http://{}/v1", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, axum::Router::new().route("/v1/chat/completions", axum::routing::post(answer))).await });
        url
    }

    #[tokio::test(flavor = "current_thread")]
    async fn a_structured_answer_is_read_from_its_stream_and_a_first_token_from_its_log_probabilities() {
        let choice = select_api(&json!({ "api": "lmstudio", "model": "andy-4.2", "url": fake_server().await, "params": { "reasoning_effort": "none" } })).unwrap();
        let model = OpenAiModel::new(&choice, std::path::Path::new(".")).unwrap();
        let turns = [ChatTurn::new(companion::brain::Role::User, "liandrox: salut")];
        let answer = model.send_structured(&turns, "You are andy.", &json!({ "type": "object" }), None).await.unwrap();
        assert_eq!(answer, r#"{"reply":"salut"}"#);

        assert!(model.reads_first_token());
        let tokens = model.first_token("A closed question.", "A or B?", None).await.unwrap();
        assert_eq!(tokens.iter().map(|token| (token.token.as_str(), token.logprob)).collect::<Vec<_>>(), [("B", -0.1), ("A", -2.5)]);

        // An answer nobody waits for any more is given up, not read to its end.
        let aborted = CancellationToken::new();
        aborted.cancel();
        assert!(model.send_structured(&turns, "You are andy.", &json!({ "type": "object" }), Some(&aborted)).await.is_err());
    }
}
