use crate::{
    ApiError, AppState, artwork,
    models::{ApprovedVideo, Project},
    now, repo_error, require_project,
};
use axum::{
    Json,
    extract::{Multipart, Path, State},
    http::header,
    response::{IntoResponse, Response},
};
use uuid::Uuid;

pub fn editable(project: &Project) -> Result<(), ApiError> {
    if project.approved.is_some() {
        return Err(repo_error(
            "This video was finalized. Reopen it to make changes.".into(),
        ));
    }
    Ok(())
}

pub fn cleanup(state: &AppState, project: &Project) {
    if let Some(saved) = &project.approved
        && let (Ok(key), Ok(id)) = (Uuid::parse_str(&project.id), Uuid::parse_str(&saved.id))
    {
        let _ = state
            .asset_storage
            .delete_art(&artwork::scope(state, key), id);
    }
}

fn png(bytes: &[u8]) -> bool {
    bytes.len() > 32
        && bytes.starts_with(b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR")
        && bytes[16..20] == 1280u32.to_be_bytes()
        && bytes[20..24] == 720u32.to_be_bytes()
        && bytes.ends_with(b"IEND\xaeB\x60\x82")
}

pub async fn accept(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
    mut form: Multipart,
) -> Result<Json<Project>, ApiError> {
    let mut snapshot = None;
    let mut expected = None;
    let mut copy = None;
    while let Some(field) = form
        .next_field()
        .await
        .map_err(|_| repo_error("Could not read approval.".into()))?
    {
        match field.name() {
            Some("thumbnail") => {
                snapshot = Some(
                    field
                        .bytes()
                        .await
                        .map_err(|_| repo_error("Invalid thumbnail.".into()))?,
                )
            }
            Some("copy") => {
                copy = field
                    .text()
                    .await
                    .ok()
                    .and_then(|text| serde_json::from_str::<[String; 2]>(&text).ok());
            }
            Some("updatedAt") => {
                expected = field.text().await.ok().and_then(|t| t.parse::<i64>().ok())
            }
            _ => {}
        }
    }
    let data = snapshot
        .filter(|b| png(b))
        .ok_or_else(|| repo_error("Review the 1280 × 720 thumbnail first.".into()))?;
    tokio::task::spawn_blocking(move || {
        let mut project = require_project(&state, &key.to_string())?;
        editable(&project)?;
        if expected != Some(project.updated_at)
            || !copy.is_some_and(|[title, description]| {
                title == project.content.selected_title
                    && description == project.content.description
            })
        {
            return Err(repo_error(
                "The video changed. Reload and review it before accepting.".into(),
            ));
        }
        if project.is_playlist
            || project.book_series.is_some()
            || project.content.selected_title.trim().is_empty()
            || project.content.description.trim().is_empty()
        {
            return Err(repo_error(
                "Add a title and description for this video.".into(),
            ));
        }
        if project.content.selected_title.chars().count() > 100
            || project.content.description.chars().count() > 5000
        {
            return Err(repo_error(
                "YouTube allows 100 characters for a title and 5,000 for a description.".into(),
            ));
        }
        if project.content.selected_title.contains(['<', '>'])
            || project.content.description.contains(['<', '>'])
        {
            return Err(repo_error(
                "Remove angle brackets before publishing.".into(),
            ));
        }
        let scope = artwork::scope(&state, key);
        let id = Uuid::new_v4();
        let slug = project
            .content
            .selected_title
            .chars()
            .map(|c| {
                if c.is_alphanumeric() {
                    c.to_ascii_lowercase()
                } else {
                    ' '
                }
            })
            .collect::<String>();
        let slug = slug
            .split_whitespace()
            .collect::<Vec<_>>()
            .join("-")
            .chars()
            .take(52)
            .collect::<String>();
        project.approved = Some(ApprovedVideo {
            id: id.to_string(),
            filename: format!(
                "{}-{}.png",
                if slug.is_empty() {
                    "stream"
                } else {
                    slug.trim_end_matches('-')
                },
                &id.simple().to_string()[..12]
            ),
            approved_at: now(),
        });
        project.updated_at = now();
        state
            .asset_storage
            .store_art(&scope, id, "image/png", &data)
            .map_err(repo_error)?;
        if let Err(e) = state.projects.save(&project) {
            let _ = state.asset_storage.delete_art(&scope, id);
            return Err(repo_error(e));
        }
        Ok(Json(project))
    })
    .await
    .map_err(|_| repo_error("Could not finalize video.".into()))?
}

pub async fn image(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
) -> Result<Response, ApiError> {
    tokio::task::spawn_blocking(move || {
        let project = require_project(&state, &key.to_string())?;
        let id = project
            .approved
            .and_then(|a| Uuid::parse_str(&a.id).ok())
            .ok_or_else(|| repo_error("No approved thumbnail.".into()))?;
        let data = state
            .asset_storage
            .load_art(&artwork::scope(&state, key), id)
            .map_err(repo_error)?;
        Ok((
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "private, no-store"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            data,
        )
            .into_response())
    })
    .await
    .map_err(|_| repo_error("Could not load thumbnail.".into()))?
}

pub async fn reopen(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
) -> Result<Json<Project>, ApiError> {
    let saved = require_project(&state, &key.to_string())?;
    if saved.approved.is_none() {
        return Err(repo_error("This video is already a draft.".into()));
    }
    let mut draft = saved.clone();
    draft.approved = None;
    crate::publishing::hydrate_one(&state, &mut draft)?;
    draft.updated_at = now();
    state.projects.save(&draft).map_err(repo_error)?;
    cleanup(&state, &saved);
    Ok(Json(draft))
}
