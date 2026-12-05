// The `fetch` of the TypeScript, reduced to what the wiki and the embedding model ask of it: one
// request, one answer read whole. A trait, so that a test passes its own in place of the network
// the way the TypeScript passes a `fetch` in the options.
use std::time::Duration;

use anyhow::anyhow;
use async_trait::async_trait;
use serde_json::Value;
use tokio_util::sync::CancellationToken;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub method: Method,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

impl Request {
    pub fn get(url: impl Into<String>) -> Self {
        Request { method: Method::Get, url: url.into(), headers: Vec::new(), body: None }
    }

    pub fn post(url: impl Into<String>, body: impl Into<String>) -> Self {
        Request { method: Method::Post, url: url.into(), headers: Vec::new(), body: Some(body.into()) }
    }

    pub fn header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_string(), value.to_string()));
        self
    }
}

/** An answer, its body read to the end. */
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub body: String,
}

impl Response {
    /** `Response.json(value)`: what a test answers with. */
    pub fn of_json(value: &Value) -> Self {
        Response { status: 200, body: value.to_string() }
    }

    /** `response.ok`. */
    pub fn ok(&self) -> bool {
        (200..300).contains(&self.status)
    }

    /** `response.json()`. */
    pub fn json(&self) -> anyhow::Result<Value> {
        Ok(serde_json::from_str(&self.body)?)
    }
}

/** Something that answers a request: the network, or a test. Giving up is the caller's: the future is dropped. */
#[async_trait(?Send)]
pub trait Fetch {
    async fn fetch(&self, request: &Request) -> anyhow::Result<Response>;
}

/** The network. */
#[derive(Debug, Clone, Default)]
pub struct HttpFetch {
    client: reqwest::Client,
}

impl HttpFetch {
    pub fn new() -> Self {
        Self::default()
    }
}

#[async_trait(?Send)]
impl Fetch for HttpFetch {
    async fn fetch(&self, request: &Request) -> anyhow::Result<Response> {
        let mut call = match request.method {
            Method::Get => self.client.get(&request.url),
            Method::Post => self.client.post(&request.url),
        };
        for (name, value) in &request.headers {
            call = call.header(name, value);
        }
        if let Some(body) = &request.body {
            call = call.body(body.clone());
        }
        let answer = call.send().await?;
        let status = answer.status().as_u16();
        Ok(Response { status, body: answer.text().await? })
    }
}

/**
 * A request given up when `signal` says so or after `timeout_ms`, whichever comes first: the
 * `AbortSignal.any([signal, AbortSignal.timeout(ms)])` of the TypeScript. A signal already raised
 * sends nothing.
 */
pub async fn fetch_within(get: &dyn Fetch, request: &Request, signal: Option<&CancellationToken>, timeout_ms: u64) -> anyhow::Result<Response> {
    let told = async {
        match signal {
            Some(signal) => signal.cancelled().await,
            None => std::future::pending().await,
        }
    };
    tokio::select! {
        biased;
        () = told => Err(anyhow!("This operation was aborted")),
        answer = tokio::time::timeout(Duration::from_millis(timeout_ms), get.fetch(request)) => answer.unwrap_or_else(|_| Err(anyhow!("The operation was aborted due to timeout"))),
    }
}
