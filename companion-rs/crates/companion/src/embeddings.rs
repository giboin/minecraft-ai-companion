// How much a few texts resemble a question, from an embedding model on the same server as the chat
// model (LM Studio serves both). Used to choose which sections of a wiki page to show the model: the
// words of a question and the title of its answer rarely match ("what do horses eat" is the section
// "Food"), and the meaning does. Optional: without the embedding model, the caller counts words.
use std::cell::Cell;
use std::rc::Rc;

use anyhow::anyhow;
use async_trait::async_trait;
use serde::Deserialize;
use serde_json::json;
use tokio_util::sync::CancellationToken;

use crate::fetch::{fetch_within, Fetch, HttpFetch, Request};
use crate::js::{self, Clock};

/** Scores, one per text, the higher the closer to the query. */
#[async_trait(?Send)]
pub trait Ranker {
    async fn rank(&self, query: &str, texts: &[String], signal: Option<&CancellationToken>) -> anyhow::Result<Vec<f64>>;
}

#[derive(Clone, Default)]
pub struct RankerOptions {
    /** The OpenAI-compatible API, up to and including "/v1". */
    pub base_url: String,
    pub model: String,
    /** Left out: the network. */
    pub fetch: Option<Rc<dyn Fetch>>,
    pub timeout_ms: Option<u64>,
    pub now: Option<Clock>,
}

/** After a failure the model is left alone this long: a server without it would cost a wait on every lookup. */
const RETRY_AFTER_MS: i64 = 5 * 60_000;
const MAX_TEXT: usize = 600;

fn cosine(a: &[f64], b: &[f64]) -> f64 {
    let mut dot = 0.0;
    let mut norm_a = 0.0;
    let mut norm_b = 0.0;
    for (i, of_a) in a.iter().enumerate() {
        // A vector that is shorter gives no number, as in JavaScript.
        let of_b = b.get(i).copied().unwrap_or(f64::NAN);
        dot += of_a * of_b;
        norm_a += of_a * of_a;
        norm_b += of_b * of_b;
    }
    let norm = (norm_a * norm_b).sqrt();
    // `|| 1`: nothing and no number both count as one.
    dot / if norm == 0.0 || norm.is_nan() { 1.0 } else { norm }
}

#[derive(Deserialize)]
struct Embedded {
    embedding: Vec<f64>,
}

#[derive(Deserialize)]
struct Answer {
    data: Vec<Embedded>,
}

/** A ranker that asks an embedding model: what `createRanker` of the TypeScript returns. */
pub struct EmbeddingRanker {
    base_url: String,
    model: String,
    get: Rc<dyn Fetch>,
    timeout_ms: u64,
    now: Clock,
    asking: &'static str,
    answering: &'static str,
    /// `None`: never (the `-Infinity` of the TypeScript).
    failed_at: Cell<Option<i64>>,
}

pub fn create_ranker(options: RankerOptions) -> EmbeddingRanker {
    // The nomic models are trained to be told which side of a search a text is on.
    let (asking, answering) = if options.model.to_ascii_lowercase().contains("nomic") { ("search_query: ", "search_document: ") } else { ("", "") };
    EmbeddingRanker {
        base_url: options.base_url,
        model: options.model,
        get: options.fetch.unwrap_or_else(|| Rc::new(HttpFetch::new())),
        timeout_ms: options.timeout_ms.unwrap_or(1500),
        now: options.now.unwrap_or_else(|| Rc::new(js::now)),
        asking,
        answering,
        failed_at: Cell::new(None),
    }
}

impl EmbeddingRanker {
    async fn ask(&self, query: &str, texts: &[String], signal: Option<&CancellationToken>) -> anyhow::Result<Vec<f64>> {
        let mut input = vec![format!("{}{query}", self.asking)];
        input.extend(texts.iter().map(|text| format!("{}{}", self.answering, js::head(text, MAX_TEXT))));
        let url = format!("{}/embeddings", self.base_url.strip_suffix('/').unwrap_or(&self.base_url));
        let request = Request::post(url, json!({ "model": self.model, "input": input }).to_string()).header("Content-Type", "application/json");
        let response = fetch_within(self.get.as_ref(), &request, signal, self.timeout_ms).await?;
        if !response.ok() {
            return Err(anyhow!("the embedding model answered {}", response.status));
        }
        let Answer { data } = serde_json::from_str(&response.body)?;
        if data.len() != texts.len() + 1 {
            return Err(anyhow!("the embedding model answered for a different number of texts"));
        }
        Ok(data[1..].iter().map(|Embedded { embedding }| cosine(&data[0].embedding, embedding)).collect())
    }
}

#[async_trait(?Send)]
impl Ranker for EmbeddingRanker {
    async fn rank(&self, query: &str, texts: &[String], signal: Option<&CancellationToken>) -> anyhow::Result<Vec<f64>> {
        if self.failed_at.get().is_some_and(|failed_at| (self.now)() - failed_at < RETRY_AFTER_MS) {
            return Err(anyhow!("the embedding model failed lately"));
        }
        let answer = self.ask(query, texts, signal).await;
        if answer.is_err() && !signal.is_some_and(CancellationToken::is_cancelled) {
            self.failed_at.set(Some((self.now)()));
        }
        answer
    }
}

#[cfg(test)]
mod tests {
    use std::cell::RefCell;

    use serde_json::Value;

    use super::*;
    use crate::fetch::Response;

    /// An embedding server: each text is the vector the function gives, and the bodies sent are kept.
    struct Server {
        vectors: fn(&str) -> Vec<f64>,
        status: u16,
        bodies: RefCell<Vec<Value>>,
        urls: RefCell<Vec<String>>,
    }

    #[async_trait(?Send)]
    impl Fetch for Server {
        async fn fetch(&self, request: &Request) -> anyhow::Result<Response> {
            let body: Value = serde_json::from_str(request.body.as_deref().unwrap_or_default())?;
            self.urls.borrow_mut().push(request.url.clone());
            let data: Vec<Value> = body["input"].as_array().unwrap().iter().map(|text| json!({ "embedding": (self.vectors)(text.as_str().unwrap()) })).collect();
            self.bodies.borrow_mut().push(body);
            Ok(if self.status == 200 { Response::of_json(&json!({ "data": data })) } else { Response { status: self.status, body: "no".to_string() } })
        }
    }

    fn server(vectors: fn(&str) -> Vec<f64>, status: u16) -> Rc<Server> {
        Rc::new(Server { vectors, status, bodies: RefCell::default(), urls: RefCell::default() })
    }

    fn texts(all: &[&str]) -> Vec<String> {
        all.iter().map(|text| text.to_string()).collect()
    }

    // the ranker

    #[tokio::test]
    async fn scores_each_text_by_how_close_it_is_to_the_query_in_one_call() {
        let get = server(|text| if text.contains("food") { vec![1.0, 0.0] } else if text.contains("eat") { vec![1.0, 0.1] } else { vec![0.0, 1.0] }, 200);
        let ranker = create_ranker(RankerOptions { base_url: "http://x/v1/".to_string(), model: "some-model".to_string(), fetch: Some(get.clone()), ..RankerOptions::default() });
        let scores = ranker.rank("eat", &texts(&["food", "sounds"]), None).await.unwrap();
        assert!(scores[0] > 0.9 && scores[1] < 0.2);
        assert_eq!(get.bodies.borrow().len(), 1);
        assert_eq!(get.bodies.borrow()[0]["input"], json!(["eat", "food", "sounds"]));
        // Not in the TypeScript test: what is sent is what the TypeScript sends.
        assert_eq!(get.bodies.borrow()[0].to_string(), r#"{"model":"some-model","input":["eat","food","sounds"]}"#);
        assert_eq!(*get.urls.borrow(), ["http://x/v1/embeddings"]);
    }

    #[tokio::test]
    async fn tells_a_nomic_model_which_side_of_the_search_each_text_is_on() {
        let get = server(|_| vec![1.0, 0.0], 200);
        let ranker = create_ranker(RankerOptions { base_url: "http://x/v1".to_string(), model: "text-embedding-nomic-embed-text-v1.5".to_string(), fetch: Some(get.clone()), ..RankerOptions::default() });
        ranker.rank("eat", &texts(&["food"]), None).await.unwrap();
        assert_eq!(get.bodies.borrow()[0]["input"], json!(["search_query: eat", "search_document: food"]));
    }

    #[tokio::test]
    async fn leaves_a_failing_server_alone_for_a_few_minutes() {
        let get = server(|_| vec![1.0, 0.0], 404);
        let clock = Rc::new(Cell::new(0i64));
        let now = clock.clone();
        let rank = create_ranker(RankerOptions { base_url: "http://x/v1".to_string(), model: "m".to_string(), fetch: Some(get.clone()), now: Some(Rc::new(move || now.get())), ..RankerOptions::default() });
        let failure = |answer: anyhow::Result<Vec<f64>>| answer.expect_err("fails").to_string();
        assert!(failure(rank.rank("q", &texts(&["a"]), None).await).contains("404"));
        assert!(failure(rank.rank("q", &texts(&["a"]), None).await).contains("lately"));
        assert_eq!(get.bodies.borrow().len(), 1);
        clock.set(6 * 60_000);
        assert!(failure(rank.rank("q", &texts(&["a"]), None).await).contains("404"));
        assert_eq!(get.bodies.borrow().len(), 2);
    }
}
