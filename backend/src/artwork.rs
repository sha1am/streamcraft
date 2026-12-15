// The server derives the storage prefix from its authenticated, single-account
// workspace. A client supplies only the book/project UUID and opaque photo IDs.
use crate::{ApiError, AppState, repo_error, require_project};
use axum::{
    Json,
    body::Bytes,
    extract::{Path, State},
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

pub fn account(username: Option<&str>) -> String {
    username
        .map(|name| format!("{:x}", Sha256::digest(name.as_bytes())))
        .unwrap_or_else(|| "local".into())
}
pub(crate) fn scope(state: &AppState, key: Uuid) -> String {
    format!("art-{}-{key}", state.account)
}

#[derive(Serialize, Deserialize, Default)]
pub struct Library {
    pub revision: u32,
    cover: Option<Photo>,
    photos: Vec<Photo>,
    active: Option<Vec<usize>>,
    streams: HashMap<Uuid, Settings>,
}
#[derive(Serialize, Deserialize)]
struct Photo {
    id: Uuid,
    name: String,
    preview: String,
}
#[derive(Serialize, Deserialize)]
struct Settings {
    #[serde(default, rename = "photoId")]
    photo_id: Option<Uuid>,
    #[serde(default)]
    design: Option<serde_json::Value>,
    #[serde(default)]
    background: Option<Uuid>,
    pose: i16,
    theme: i16,
    frame: Frame,
    layout: Option<Layout>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Layout {
    Cover,
    Cards,
}
#[derive(Serialize, Deserialize)]
struct Frame {
    x: f64,
    y: f64,
    zoom: f64,
}

impl Library {
    fn ids(&self) -> HashSet<Uuid> {
        self.photos
            .iter()
            .chain(self.cover.iter())
            .map(|f| f.id)
            .chain(self.streams.values().filter_map(|s| s.background))
            .collect()
    }
    fn valid(&self) -> bool {
        self.photos.len() <= 24
            && self.streams.len() <= 1000
            && self
                .photos
                .iter()
                .chain(self.cover.iter())
                .map(|f| f.id)
                .collect::<HashSet<_>>()
                .len()
                == self.photos.len() + usize::from(self.cover.is_some())
            && self.photos.iter().chain(self.cover.iter()).all(|p| {
                p.name.len() <= 1024
                    && p.preview.len() <= 32000
                    && p.preview.starts_with("data:image/jpeg;base64,")
            })
            && self.active.as_ref().is_none_or(|v| {
                v.iter().all(|i| *i < self.photos.len()) && v.windows(2).all(|w| w[0] < w[1])
            })
            && self.streams.values().all(|s| {
                (-2..24).contains(&s.pose)
                    && (-1..=2).contains(&s.theme)
                    && s.design
                        .as_ref()
                        .is_none_or(|d| d.is_object() && d.to_string().len() < 4096)
                    && (0.65..=1.8).contains(&s.frame.zoom)
                    && s.frame.x.abs() <= 150.0
                    && (-150.0..=565.0).contains(&s.frame.y)
            })
    }
}

fn mime(data: &[u8]) -> Result<&'static str, ApiError> {
    if data.starts_with(b"\x89PNG\r\n\x1a\n") {
        Ok("image/png")
    } else if data.starts_with(&[255, 216, 255]) {
        Ok("image/jpeg")
    } else {
        Err(repo_error("Choose a PNG or JPEG image.".into()))
    }
}

async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(f)
        .await
        .map_err(|_| repo_error("Could not access the artwork library.".into()))?
}

pub async fn get(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
) -> Result<Response, ApiError> {
    blocking(move || {
        let project = if key.is_nil() {
            None
        } else {
            Some(require_project(&state, &key.to_string())?)
        };
        let library = state
            .projects
            .artwork(&scope(&state, key))
            .map_err(repo_error)?
            .unwrap_or_default();
        let episodes: Vec<_> = project
            .iter()
            .filter_map(|p| p.book_series.as_ref())
            .flat_map(|book| book.episodes.iter())
            .filter_map(|episode| episode.project_id.as_ref())
            .collect();
        let result = serde_json::json!({
            "library": library, "episodes": episodes, "authenticated": state.auth_enabled
        });
        Ok(([(header::CACHE_CONTROL, "private, no-store")], Json(result)).into_response())
    })
    .await
}

fn conflict() -> Response {
    let message = "Artwork changed on another device. Reload to see the latest choices.";
    (
        StatusCode::CONFLICT,
        Json(serde_json::json!({"error": message})),
    )
        .into_response()
}

pub async fn save(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
    Json(mut library): Json<Library>,
) -> Result<Response, ApiError> {
    blocking(move || {
        if key.is_nil() {
            library.cover = None;
            library.streams.clear();
        } else {
            let project = require_project(&state, &key.to_string())?;
            if project.book_series.is_some() || !project.is_playlist {
                let streams: HashSet<_> = project
                    .book_series
                    .iter()
                    .flat_map(|book| book.episodes.iter())
                    .filter_map(|episode| episode.project_id.as_deref())
                    .collect();
                library
                    .streams
                    .retain(|id, _| *id == key || streams.contains(id.to_string().as_str()));
            } else {
                let streams: HashSet<_> = state
                    .projects
                    .list()
                    .map_err(repo_error)?
                    .into_iter()
                    .filter(|item| item.series_parent_id.as_deref() == Some(project.id.as_str()))
                    .map(|item| item.id)
                    .collect();
                library
                    .streams
                    .retain(|id, _| streams.contains(&id.to_string()));
            }
        }
        let prefix = scope(&state, key);
        let previous = state
            .projects
            .artwork(&prefix)
            .map_err(repo_error)?
            .unwrap_or_default();
        if library.revision != previous.revision {
            return Ok(conflict());
        }
        // Existing picker previews are immutable. Do not send them back on every checkbox change.
        let previews: HashMap<_, _> = previous
            .photos
            .iter()
            .chain(previous.cover.iter())
            .map(|photo| (photo.id, &photo.preview))
            .collect();
        for photo in library.photos.iter_mut().chain(library.cover.iter_mut()) {
            if let Some(preview) = previews.get(&photo.id) {
                photo.preview.clone_from(preview);
            }
        }
        if !library.valid() {
            return Err(repo_error(
                "Check the photo selection and stream settings.".into(),
            ));
        }
        library.revision += 1;
        if !state
            .projects
            .save_artwork(&prefix, &library)
            .map_err(repo_error)?
        {
            return Ok(conflict());
        }
        for &id in previous.ids().difference(&library.ids()) {
            if state.asset_storage.delete_art(&prefix, id).is_err() {
                eprintln!("Could not remove an unused artwork file.");
            }
        }
        Ok(Json(library.revision).into_response())
    })
    .await
}

pub async fn upload(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
    headers: axum::http::HeaderMap,
    bytes: Bytes,
) -> Result<Json<Uuid>, ApiError> {
    if headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        != Some("application/octet-stream")
    {
        return Err(repo_error("Use a binary photo upload.".into()));
    }
    let kind = mime(&bytes)?;
    blocking(move || {
        if !key.is_nil() {
            require_project(&state, &key.to_string())?;
        }
        // Retrying an interrupted import reuses its objects within this account and book.
        let mut digest = Sha256::new();
        digest.update(scope(&state, key));
        digest.update(&bytes);
        let mut id_bytes = [0; 16];
        id_bytes.copy_from_slice(&digest.finalize()[..16]);
        let id = Uuid::from_bytes(id_bytes);
        state
            .asset_storage
            .store_art(&scope(&state, key), id, kind, &bytes)
            .map_err(repo_error)?;
        Ok(Json(id))
    })
    .await
}

pub async fn image(
    State(state): State<AppState>,
    Path((key, id)): Path<(Uuid, Uuid)>,
) -> Result<Response, ApiError> {
    blocking(move || {
        let prefix = scope(&state, key);
        let data = state
            .asset_storage
            .load_art(&prefix, id)
            .map_err(repo_error)?;
        Ok((
            [
                (header::CONTENT_TYPE, mime(&data)?),
                (header::CACHE_CONTROL, "private, no-store"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
                (
                    header::HeaderName::from_static("cross-origin-resource-policy"),
                    "same-origin",
                ),
            ],
            data,
        )
            .into_response())
    })
    .await
}

pub fn remove(state: &AppState, key: Uuid) -> Result<(), String> {
    let prefix = scope(state, key);
    if let Some(library) = state.projects.artwork(&prefix)? {
        state.projects.delete_artwork(&prefix)?;
        for id in library.ids() {
            let _ = state.asset_storage.delete_art(&prefix, id);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn account_scopes_are_distinct() {
        assert_ne!(account(Some("one")), account(Some("two")));
        assert_ne!(account(None), account(Some("local")));
        assert!(!account(Some("user/foo")).contains('/'));
    }
    #[test]
    fn rejects_invalid_selections() {
        let mut lib = Library::default();
        assert!(lib.valid());
        lib.active = Some(vec![0]);
        assert!(!lib.valid());
        lib.photos.push(Photo {
            id: Uuid::new_v4(),
            name: "test".into(),
            preview: "data:image/jpeg;base64,AA==".into(),
        });
        assert!(lib.valid());
        lib.active = Some(vec![0, 0]);
        assert!(!lib.valid());
        assert!(mime(b"<svg>").is_err());
    }
}

// Copy once into independent account storage, so deleting the original playlist
// cannot remove the shared cutouts. Retain IDs to preserve existing chapter pins.
pub async fn use_for_account(
    State(state): State<AppState>,
    Path(key): Path<Uuid>,
    Json(_): Json<serde_json::Value>,
) -> Result<Response, ApiError> {
    blocking(move || {
        require_project(&state, &key.to_string())?;
        let target = scope(&state, Uuid::nil());
        let src = scope(&state, key);
        if state
            .projects
            .artwork(&target)
            .map_err(repo_error)?
            .is_some()
        {
            return Ok(conflict());
        }
        let mut pool = state
            .projects
            .artwork(&src)
            .map_err(repo_error)?
            .filter(|p| !p.photos.is_empty())
            .ok_or_else(|| repo_error("This playlist has no saved portraits.".into()))?;
        pool.streams.clear();
        pool.cover = None;
        pool.revision = 1;
        for photo in &pool.photos {
            let bytes = state
                .asset_storage
                .load_art(&src, photo.id)
                .map_err(repo_error)?;
            state
                .asset_storage
                .store_art(&target, photo.id, mime(&bytes)?, &bytes)
                .map_err(repo_error)?;
        }
        if !state
            .projects
            .save_artwork(&target, &pool)
            .map_err(repo_error)?
        {
            return Ok(conflict());
        }
        Ok(StatusCode::NO_CONTENT.into_response())
    })
    .await
}
