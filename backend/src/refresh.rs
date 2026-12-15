use crate::{ApiError, AppState, approval, models::Project, now, publishing, repo_error};
use axum::{
    Json,
    extract::{Path, State},
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[derive(Deserialize)]
pub struct Refresh {
    // Omit to preview. Send the returned token to replace the reviewed version.
    apply: Option<String>,
}

fn regenerate(project: &mut Project) -> Result<(), ApiError> {
    let video = project
        .video
        .as_mut()
        .ok_or_else(|| repo_error("This episode could not be located in its playlist.".into()))?;
    video.automatic_description = true;
    publishing::render(project);
    Ok(())
}

fn token(saved: &Project, draft: &Project) -> Result<String, ApiError> {
    // updated_at has second precision. Include the actual inputs and output so
    // even rapid edits or a deployment during review invalidate the preview.
    let revision = std::env::var("RENDER_GIT_COMMIT").unwrap_or_default();
    let bytes = serde_json::to_vec(&(saved, draft, revision))
        .map_err(|_| repo_error("Could not verify this preview.".into()))?;
    Ok(format!("{:x}", Sha256::digest(bytes)))
}

pub async fn video(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
    Json(request): Json<Refresh>,
) -> Result<Json<serde_json::Value>, ApiError> {
    tokio::task::spawn_blocking(move || {
        let saved = state
            .projects
            .get(&key.to_string())
            .map_err(repo_error)?
            .ok_or_else(|| repo_error("Video not found.".into()))?;
        if saved.series_parent_id.is_none()
            || saved.content_type != "Livestream"
            || saved.is_playlist
            || saved.book_series.is_some()
        {
            return Err(repo_error("Choose a livestream episode to refresh.".into()));
        }
        let mut project = saved.clone();
        project.approved = None;
        publishing::hydrate_one(&state, &mut project)?;
        regenerate(&mut project)?;
        let token = token(&saved, &project)?;
        if let Some(expected) = request.apply {
            if expected != token {
                return Err(repo_error(
                    "This video or the generator changed. Close this preview and refresh again."
                        .into(),
                ));
            }
            project.updated_at = now();
            state.projects.save(&project).map_err(repo_error)?;
            approval::cleanup(&state, &saved);
        }
        Ok(Json(serde_json::json!({
            "project": project, "token": token, "approved": saved.approved.is_some()
        })))
    })
    .await
    .map_err(|_| repo_error("Could not refresh this video.".into()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn refresh_rebuilds_copy_and_detects_edits_even_with_same_timestamp() {
        let mut saved = Project::default();
        saved.brief.topic = "Chapter 1".into();
        saved.brief.summary = "Trying the examples.".into();
        saved.content.description = "My manual edit".into();
        saved.video = Some(publishing::Video {
            playlist_title: "C".into(),
            number: 2,
            automatic_description: false,
            author: String::new(),
            instructions: String::new(),
        });
        let mut draft = saved.clone();
        regenerate(&mut draft).unwrap();
        assert_eq!(draft.content.selected_title, "C | 02 – Chapter 1");
        assert!(draft.content.description.contains("Trying the examples."));
        assert!(draft.content.description.contains("#Livestream"));
        assert_eq!(saved.content.description, "My manual edit");
        let preview = token(&saved, &draft).unwrap();
        saved.content.description.push('!');
        assert_ne!(preview, token(&saved, &draft).unwrap());
    }
}
