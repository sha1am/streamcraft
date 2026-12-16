// Optional, server-configured generation. A layout edit never invokes a provider.
// Both adapters receive only the session metadata their task needs.
use crate::{ApiError, AppState, approval, publishing, repo_error, require_project};
use axum::{
    Json,
    extract::{Path, State},
    http::header,
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use std::{env, time::Duration};

const COPY: &str = "Write only a short first-person livestream description for the supplied session. Use its facts and context. Avoid promotional phrasing, invented outcomes, filler, titles and hashtags. Return JSON with one string field named description.";
const BACKGROUND: &str = "Create a landscape 16:9 professional background plate. Use atmospheric lighting and a subtle texture inspired by the topic. Keep the bottom half dark and quiet for lettering. Reserve the upper left for a cover and the right for a portrait. No text, letters, numbers, watermarks, logos, LIVE badges, books, faces or people. Return only PNG or JPEG bytes.";

fn config(kind: &str, key: &str) -> Option<String> {
    env::var(format!("STREAMCRAFT_{}_{}", kind.to_uppercase(), key))
        .ok()
        .filter(|s| !s.trim().is_empty())
}
pub fn enabled(kind: &str) -> bool {
    config(kind, "URL").is_some()
}

#[derive(Deserialize)]
pub struct Request {
    instructions: String,
}

pub async fn generate(
    State(state): State<AppState>,
    Path((id, kind)): Path<(String, String)>,
    Json(input): Json<Request>,
) -> Result<Response, ApiError> {
    if !matches!(kind.as_str(), "description" | "background")
        || input.instructions.chars().count() > 1200
    {
        return Err(repo_error("Invalid studio request.".into()));
    }
    let url = config(&kind, "URL")
        .ok_or_else(|| repo_error("Optional AI provider is disabled.".into()))?;
    tokio::task::spawn_blocking(move || request_provider(&state, &id, &kind, &url, input))
        .await
        .map_err(|_| repo_error("Studio provider stopped unexpectedly.".into()))?
}

fn request_provider(
    state: &AppState,
    id: &str,
    kind: &str,
    url: &str,
    input: Request,
) -> Result<Response, ApiError> {
    let p = require_project(state, id)?;
    approval::editable(&p)?;
    let v = p
        .video
        .as_ref()
        .ok_or_else(|| repo_error("Open a playlist video first.".into()))?;
    let copy = kind == "description";
    let mut inputs = serde_json::json!({"playlistTitle":v.playlist_title,"videoNumber":format!("{:02}",v.number),"topic":p.brief.topic});
    if copy {
        inputs["author"] = v.author.clone().into();
        inputs["context"] = p.brief.summary.clone().into();
    } else {
        inputs["creativeInstructions"] = input.instructions.into();
    }
    let prompt = config(kind, "PROMPT")
        .unwrap_or_else(|| if copy { COPY.into() } else { BACKGROUND.into() });
    let error = || {
        repo_error(
            "Provider request failed. Check the adapter settings or use the built-in studio."
                .into(),
        )
    };
    let client = reqwest::blocking::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(100))
        .build()
        .map_err(|_| error())?;
    let mut req = client
        .post(url)
        .json(&serde_json::json!({"prompt":prompt,"inputs":inputs}));
    if let Some(token) = config(kind, "KEY") {
        req = req.bearer_auth(token);
    }
    let res = req
        .send()
        .and_then(|r| r.error_for_status())
        .map_err(|_| error())?;
    use std::io::Read;
    let limit = if copy { 32000 } else { 12 * 1024 * 1024 };
    let mut bytes = Vec::new();
    res.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| error())?;
    if bytes.len() as u64 > limit {
        return Err(error());
    }
    if copy {
        let result: serde_json::Value = serde_json::from_slice(&bytes).map_err(|_| error())?;
        let text = result["description"]
            .as_str()
            .map(str::trim)
            .filter(|t| !t.is_empty() && !t.contains('#') && t.chars().count() <= 1200)
            .ok_or_else(error)?;
        let text = publishing::clean_description(text);
        let description = format!("{text}\n\n{}", publishing::hashtags(v, &p.brief.topic));
        return Ok(Json(serde_json::json!({"description":description})).into_response());
    }
    let mime = if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[255, 216, 255]) {
        "image/jpeg"
    } else {
        return Err(error());
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, "no-store"),
        ],
        bytes,
    )
        .into_response())
}
