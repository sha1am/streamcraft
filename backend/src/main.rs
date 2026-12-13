mod book_ingest;
mod models;
mod providers;

use axum::{
    Json, Router,
    body::Body,
    extract::{DefaultBodyLimit, Multipart, Path, Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use book_ingest::parse_book;
use models::{
    BookEpisodePlan, BookSeries, Brief, ContentPackage, CreateProjectRequest, Project,
    ThumbnailVersion,
};
use providers::{
    AssetStorageProvider, DevelopmentTextProvider, ImageGenerationProvider,
    LocalAssetStorageProvider, TextGenerationProvider, UnconfiguredImageProvider,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    env,
    net::SocketAddr,
    path::Path as FsPath,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};
use tower_http::{cors::CorsLayer, services::ServeDir};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    db: Arc<Mutex<Connection>>,
    text_provider: Arc<dyn TextGenerationProvider>,
    image_provider: Arc<dyn ImageGenerationProvider>,
    asset_storage: Arc<dyn AssetStorageProvider>,
    book_directory: std::path::PathBuf,
    auth_enabled: bool,
}

#[derive(Clone)]
struct BasicCredentials {
    username: String,
    password: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderSettings {
    text_provider: String,
    text_provider_is_demo: bool,
    image_provider_configured: bool,
    image_provider_message: String,
    missing_environment_variables: Vec<&'static str>,
    project_database_path: String,
    asset_storage_backend: &'static str,
    asset_storage_directory: String,
    book_storage_directory: String,
    access_control_enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiError {
    error: String,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (StatusCode::BAD_REQUEST, Json(self)).into_response()
    }
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn database() -> Result<Connection, Box<dyn std::error::Error>> {
    let path =
        env::var("STREAMCRAFT_DATABASE_PATH").unwrap_or_else(|_| "data/streamcraft.sqlite3".into());
    if let Some(parent) = FsPath::new(&path).parent() {
        std::fs::create_dir_all(parent)?;
    }
    let connection = Connection::open(path)?;
    connection.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS projects (
             id TEXT PRIMARY KEY,
             data TEXT NOT NULL,
             updated_at INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS projects_updated_at_idx ON projects(updated_at DESC);",
    )?;
    Ok(connection)
}

fn save_project(connection: &Connection, project: &Project) -> Result<(), ApiError> {
    let data = serde_json::to_string(project).map_err(|_| ApiError {
        error: "Could not serialize project data.".into(),
    })?;
    connection
        .execute(
            "INSERT INTO projects (id, data, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at",
            params![project.id, data, project.updated_at],
        )
        .map_err(|_| ApiError {
            error: "Could not save this project to the local database.".into(),
        })?;
    Ok(())
}

fn find_project(connection: &Connection, id: &str) -> Result<Project, ApiError> {
    let data = connection
        .query_row("SELECT data FROM projects WHERE id = ?1", [id], |row| {
            row.get::<_, String>(0)
        })
        .optional()
        .map_err(|_| ApiError {
            error: "Could not read the local project database.".into(),
        })?
        .ok_or_else(|| ApiError {
            error: "Project not found. Refresh the dashboard and try again.".into(),
        })?;
    serde_json::from_str(&data).map_err(|_| ApiError {
        error: "This project could not be read. Its saved data may be damaged.".into(),
    })
}

async fn health() -> Json<serde_json::Value> {
    Json(serde_json::json!({"ok": true, "service": "streamcraft-api"}))
}

async fn settings(State(state): State<AppState>) -> Json<ProviderSettings> {
    let status = state.image_provider.status();
    Json(ProviderSettings {
        text_provider: state.text_provider.name().into(),
        text_provider_is_demo: state.text_provider.is_demo(),
        image_provider_configured: status.configured,
        image_provider_message: status.message,
        missing_environment_variables: status.missing_environment_variables,
        project_database_path: env::var("STREAMCRAFT_DATABASE_PATH")
            .unwrap_or_else(|_| "data/streamcraft.sqlite3".into()),
        asset_storage_backend: "Local filesystem",
        asset_storage_directory: state.asset_storage.directory().display().to_string(),
        book_storage_directory: state.book_directory.display().to_string(),
        access_control_enabled: state.auth_enabled,
    })
}

fn basic_credentials_from_environment()
-> Result<Option<BasicCredentials>, Box<dyn std::error::Error>> {
    let required = env::var("STREAMCRAFT_REQUIRE_AUTH")
        .map(|value| matches!(value.to_ascii_lowercase().as_str(), "true" | "1" | "yes"))
        .unwrap_or(false);
    let username = env::var("STREAMCRAFT_AUTH_USERNAME").ok();
    let password = env::var("STREAMCRAFT_AUTH_PASSWORD").ok();
    match (username, password) {
        (Some(username), Some(password)) if !username.is_empty() && !password.is_empty() => {
            if required && password.chars().count() < 16 {
                return Err(Box::new(std::io::Error::other(
                    "STREAMCRAFT_AUTH_PASSWORD must contain at least 16 characters when authentication is required.",
                )));
            }
            Ok(Some(BasicCredentials { username, password }))
        }
        _ if required => Err(Box::new(std::io::Error::other(
            "Set STREAMCRAFT_AUTH_USERNAME and STREAMCRAFT_AUTH_PASSWORD before starting with STREAMCRAFT_REQUIRE_AUTH=true.",
        ))),
        _ => Ok(None),
    }
}

async fn require_basic_auth(
    State(credentials): State<Option<BasicCredentials>>,
    request: Request,
    next: Next,
) -> Response {
    if request.uri().path() == "/api/health" || credentials.is_none() {
        return next.run(request).await;
    }
    let authorized = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Basic "))
        .and_then(|value| STANDARD.decode(value).ok())
        .and_then(|value| String::from_utf8(value).ok())
        .and_then(|value| {
            value
                .split_once(':')
                .map(|(username, password)| (username.to_owned(), password.to_owned()))
        })
        .is_some_and(|(username, password)| {
            credentials.as_ref().is_some_and(|expected| {
                username == expected.username && password == expected.password
            })
        });
    if authorized {
        next.run(request).await
    } else {
        Response::builder()
            .status(StatusCode::UNAUTHORIZED)
            .header(
                header::WWW_AUTHENTICATE,
                "Basic realm=\"Streamcraft\", charset=\"UTF-8\"",
            )
            .body(Body::from("Authentication required"))
            .expect("static unauthorized response is valid")
    }
}

async fn list_projects(State(state): State<AppState>) -> Result<Json<Vec<Project>>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut statement = db
        .prepare("SELECT data FROM projects ORDER BY updated_at DESC")
        .map_err(|_| ApiError {
            error: "Could not read the local project database.".into(),
        })?;
    let rows = statement
        .query_map([], |row| row.get::<_, String>(0))
        .map_err(|_| ApiError {
            error: "Could not list projects.".into(),
        })?;
    let mut projects = Vec::new();
    for row in rows {
        let data = row.map_err(|_| ApiError {
            error: "Could not read a saved project.".into(),
        })?;
        projects.push(serde_json::from_str(&data).map_err(|_| ApiError {
            error: "A saved project contains unreadable data.".into(),
        })?);
    }
    Ok(Json(projects))
}

async fn create_project(
    State(state): State<AppState>,
    Json(input): Json<CreateProjectRequest>,
) -> Result<Json<Project>, ApiError> {
    let name = input.name.trim();
    if name.is_empty() || name.len() > 140 {
        return Err(ApiError {
            error: "Add a project topic between 1 and 140 characters.".into(),
        });
    }
    if !["Livestream", "Video", "Other"].contains(&input.content_type.as_str()) {
        return Err(ApiError {
            error: "Choose Livestream, Video, or Other as the content type.".into(),
        });
    }
    let timestamp = now();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name: name.into(),
        content_type: input.content_type,
        brief: Brief {
            topic: name.into(),
            ..Brief::default()
        },
        content: ContentPackage::default(),
        concepts: Vec::new(),
        selected_concept_id: None,
        refinement_instruction: String::new(),
        book_series: None,
        series_parent_id: None,
        series_episode_id: None,
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    save_project(&db, &project)?;
    Ok(Json(project))
}

const MAX_BOOK_UPLOAD_BYTES: usize = 30 * 1024 * 1024;

async fn upload_book_series(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Project>, ApiError> {
    let mut upload: Option<(String, Vec<u8>)> = None;
    while let Some(mut field) = multipart.next_field().await.map_err(|_| ApiError {
        error: "Could not read the uploaded form. Choose a PDF or EPUB and try again.".into(),
    })? {
        if field.name() != Some("file") {
            continue;
        }
        if upload.is_some() {
            return Err(ApiError {
                error: "Upload one book file at a time.".into(),
            });
        }
        let filename = field.file_name().unwrap_or("book").to_owned();
        let mut bytes = Vec::new();
        while let Some(chunk) = field.chunk().await.map_err(|_| ApiError {
            error: "The book upload was interrupted. Try again.".into(),
        })? {
            if bytes.len().saturating_add(chunk.len()) > MAX_BOOK_UPLOAD_BYTES {
                return Err(ApiError {
                    error: "Book files must be 30 MB or smaller.".into(),
                });
            }
            bytes.extend_from_slice(&chunk);
        }
        upload = Some((filename, bytes));
    }
    let (filename, bytes) = upload.ok_or_else(|| ApiError {
        error: "Choose a PDF or EPUB file to upload.".into(),
    })?;
    if bytes.is_empty() {
        return Err(ApiError {
            error: "The selected book file is empty.".into(),
        });
    }
    let display_filename = clean_upload_filename(&filename);
    let extension = display_filename
        .rsplit_once('.')
        .map(|(_, extension)| extension.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(extension.as_str(), "pdf" | "epub") {
        return Err(ApiError {
            error: "Upload a PDF or EPUB book.".into(),
        });
    }
    let parser_filename = display_filename.clone();
    let parse_extension = extension.clone();
    let (parsed, bytes) = tokio::task::spawn_blocking(move || {
        (
            parse_book(&bytes, &parser_filename, &parse_extension),
            bytes,
        )
    })
    .await
    .map_err(|_| ApiError {
        error: "Book processing stopped unexpectedly. Try the upload again.".into(),
    })?;

    let mut parsed = parsed.map_err(|error| ApiError { error })?;
    parsed.title = limit_chars(&parsed.title, 120);
    parsed.author = limit_chars(&parsed.author, 120);
    let source_asset_key = format!("{}.{}", Uuid::new_v4(), extension);
    std::fs::create_dir_all(&state.book_directory).map_err(|_| ApiError {
        error: "Could not create the local book storage directory.".into(),
    })?;
    let source_path = state.book_directory.join(&source_asset_key);
    std::fs::write(&source_path, bytes).map_err(|_| ApiError {
        error: "Could not save the uploaded book to local storage.".into(),
    })?;
    let mut episodes = vec![BookEpisodePlan {
        id: Uuid::new_v4().to_string(),
        number: 0,
        title: limit_chars(
            &format!(
                "Introducing {}: the preface and what to expect",
                parsed.title
            ),
            140,
        ),
        kind: "intro".into(),
        context_excerpt: parsed.intro_excerpt,
        selected: true,
        project_id: None,
    }];
    episodes.extend(parsed.chapters.into_iter().map(|chapter| BookEpisodePlan {
        id: Uuid::new_v4().to_string(),
        number: chapter.number,
        title: limit_chars(
            &format!("Chapter {} — {}", chapter.number, chapter.title),
            140,
        ),
        kind: "chapter".into(),
        context_excerpt: chapter.context_excerpt,
        selected: true,
        project_id: None,
    }));
    let timestamp = now();
    let project = Project {
        id: Uuid::new_v4().to_string(),
        name: parsed.title.clone(),
        content_type: "Book Series".into(),
        brief: Brief {
            topic: parsed.title.clone(),
            summary: if parsed.author.is_empty() {
                format!(
                    "Livestream reading and discussion series based on {}.",
                    parsed.title
                )
            } else {
                format!(
                    "Livestream reading and discussion series based on {} by {}.",
                    parsed.title, parsed.author
                )
            },
            ..Brief::default()
        },
        content: ContentPackage::default(),
        concepts: Vec::new(),
        selected_concept_id: None,
        refinement_instruction: String::new(),
        book_series: Some(BookSeries {
            title: parsed.title,
            author: parsed.author,
            source_filename: display_filename,
            source_format: parsed.source_format.into(),
            source_asset_key,
            episodes,
        }),
        series_parent_id: None,
        series_episode_id: None,
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    if let Err(error) = save_project(&db, &project) {
        let _ = std::fs::remove_file(source_path);
        return Err(error);
    }
    Ok(Json(project))
}

fn clean_upload_filename(filename: &str) -> String {
    let basename = filename.rsplit(['/', '\\']).next().unwrap_or(filename);
    let cleaned = basename
        .chars()
        .filter(|character| !character.is_control())
        .take(180)
        .collect::<String>();
    if cleaned.is_empty() {
        "book".into()
    } else {
        cleaned
    }
}

fn limit_chars(value: &str, max_chars: usize) -> String {
    value
        .chars()
        .take(max_chars)
        .collect::<String>()
        .trim()
        .to_owned()
}

fn series_episode_project(
    parent: &Project,
    episode: &BookEpisodePlan,
    state: &AppState,
) -> Project {
    let series = parent.book_series.as_ref().expect("book series parent");
    let timestamp = now();
    let kind = if episode.kind == "intro" {
        "introduction"
    } else {
        "chapter"
    };
    let mut project = Project {
        id: Uuid::new_v4().to_string(),
        name: episode.title.trim().to_owned(),
        content_type: "Livestream".into(),
        brief: Brief {
            topic: episode.title.trim().to_owned(),
            summary: format!(
                "A {kind} livestream in the reading series for {}{}.",
                series.title,
                if series.author.trim().is_empty() {
                    String::new()
                } else {
                    format!(" by {}", series.author)
                },
            ),
            talking_points: format!(
                "Use the uploaded book as the source.\n\nEpisode context: {}",
                episode.context_excerpt
            ),
            audience: "Readers learning C programming".into(),
            tone: "Clear, practical, and discussion friendly".into(),
            keywords: format!("C programming, {}, book study", series.title),
            reference_links: String::new(),
        },
        content: ContentPackage::default(),
        concepts: Vec::new(),
        selected_concept_id: None,
        refinement_instruction: String::new(),
        book_series: None,
        series_parent_id: Some(parent.id.clone()),
        series_episode_id: Some(episode.id.clone()),
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    project.content = state.text_provider.generate_package(&project);
    project.concepts = state.text_provider.generate_concepts(&project);
    project
}

async fn create_series_episodes(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let mut db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let transaction = db.transaction().map_err(|_| ApiError {
        error: "Could not begin the episode creation.".into(),
    })?;
    let mut series_project = find_project(&transaction, &id)?;
    if series_project.content_type != "Book Series" || series_project.book_series.is_none() {
        return Err(ApiError {
            error: "This project is not a book series.".into(),
        });
    }
    let episodes = series_project
        .book_series
        .as_ref()
        .unwrap()
        .episodes
        .clone();
    let selected_count = episodes
        .iter()
        .filter(|episode| episode.selected && episode.project_id.is_none())
        .count();
    if selected_count == 0 {
        return Err(ApiError {
            error: "Select at least one episode that has not been created yet.".into(),
        });
    }
    if selected_count > 80 {
        return Err(ApiError {
            error: "Create up to 80 episodes at a time.".into(),
        });
    }
    let mut created = Vec::with_capacity(selected_count);
    for episode in episodes
        .into_iter()
        .filter(|episode| episode.selected && episode.project_id.is_none())
    {
        if episode.title.trim().is_empty() || episode.title.chars().count() > 140 {
            return Err(ApiError {
                error: "Episode titles must contain 1 to 140 characters before creating projects."
                    .into(),
            });
        }
        let project = series_episode_project(&series_project, &episode, &state);
        save_project(&transaction, &project)?;
        if let Some(series) = series_project.book_series.as_mut() {
            if let Some(stored_episode) = series
                .episodes
                .iter_mut()
                .find(|stored| stored.id == episode.id)
            {
                stored_episode.project_id = Some(project.id.clone());
            }
        }
        created.push(project);
    }
    series_project.updated_at = now();
    save_project(&transaction, &series_project)?;
    transaction.commit().map_err(|_| ApiError {
        error: "Could not save all episode projects.".into(),
    })?;
    Ok(Json(
        serde_json::json!({ "series": series_project, "projects": created }),
    ))
}

async fn get_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    Ok(Json(find_project(&db, &id)?))
}

async fn update_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(mut project): Json<Project>,
) -> Result<Json<Project>, ApiError> {
    if project.id != id {
        return Err(ApiError {
            error: "Project IDs do not match.".into(),
        });
    }
    if project.name.trim().is_empty() || project.name.len() > 140 {
        return Err(ApiError {
            error: "Project names must be between 1 and 140 characters.".into(),
        });
    }
    project.name = project.name.trim().into();
    project.brief.topic = project.brief.topic.trim().into();
    project.updated_at = now();
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    find_project(&db, &id)?;
    save_project(&db, &project)?;
    Ok(Json(project))
}

async fn duplicate_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    let timestamp = now();
    project.id = Uuid::new_v4().to_string();
    project.name = format!("{} copy", project.name);
    project.created_at = timestamp;
    project.updated_at = timestamp;
    for concept in &mut project.concepts {
        concept.id = Uuid::new_v4().to_string();
    }
    project.selected_concept_id = None;
    project.versions.clear();
    project.selected_thumbnail_version_id = None;
    project.series_parent_id = None;
    project.series_episode_id = None;
    let mut copied_book_path = None;
    if let Some(series) = project.book_series.as_mut() {
        let original_key = series.source_asset_key.clone();
        if !valid_local_key(&original_key) {
            return Err(ApiError {
                error: "This book series has an invalid stored source reference.".into(),
            });
        }
        let extension = if series.source_format == "PDF" {
            "pdf"
        } else {
            "epub"
        };
        let new_key = format!("{}.{}", Uuid::new_v4(), extension);
        std::fs::create_dir_all(&state.book_directory).map_err(|_| ApiError {
            error: "Could not access local book storage.".into(),
        })?;
        let destination = state.book_directory.join(&new_key);
        std::fs::copy(state.book_directory.join(original_key), &destination).map_err(|_| {
            ApiError {
                error: "The original book file is missing, so this series cannot be duplicated."
                    .into(),
            }
        })?;
        copied_book_path = Some(destination);
        series.source_asset_key = new_key;
        for episode in &mut series.episodes {
            episode.id = Uuid::new_v4().to_string();
            episode.project_id = None;
        }
    }
    if let Err(error) = save_project(&db, &project) {
        if let Some(path) = copied_book_path {
            let _ = std::fs::remove_file(path);
        }
        return Err(error);
    }
    Ok(Json(project))
}

async fn delete_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let mut db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let transaction = db.transaction().map_err(|_| ApiError {
        error: "Could not begin project deletion.".into(),
    })?;
    let project = find_project(&transaction, &id)?;
    let mut book_keys = Vec::new();
    let mut thumbnail_keys = project
        .versions
        .iter()
        .map(|version| asset_key(&version.image_url_or_storage_key))
        .collect::<Vec<_>>();
    if let Some(series) = project.book_series.as_ref() {
        book_keys.push(series.source_asset_key.clone());
        let serialized_projects = {
            let mut statement = transaction
                .prepare("SELECT data FROM projects")
                .map_err(|_| ApiError {
                    error: "Could not inspect related episode projects.".into(),
                })?;
            let rows = statement
                .query_map([], |row| row.get::<_, String>(0))
                .map_err(|_| ApiError {
                    error: "Could not inspect related episode projects.".into(),
                })?;
            rows.collect::<Result<Vec<_>, _>>().map_err(|_| ApiError {
                error: "Could not inspect related episode projects.".into(),
            })?
        };
        for data in serialized_projects {
            let child: Project = serde_json::from_str(&data).map_err(|_| ApiError {
                error: "A saved project contains unreadable data.".into(),
            })?;
            if child.series_parent_id.as_deref() == Some(id.as_str()) {
                thumbnail_keys.extend(
                    child
                        .versions
                        .iter()
                        .map(|version| asset_key(&version.image_url_or_storage_key)),
                );
                transaction
                    .execute("DELETE FROM projects WHERE id = ?1", [&child.id])
                    .map_err(|_| ApiError {
                        error: "Could not delete a related episode project.".into(),
                    })?;
            }
        }
    } else if let Some(parent_id) = project.series_parent_id.as_deref() {
        if let Ok(mut parent) = find_project(&transaction, parent_id) {
            if let Some(series) = parent.book_series.as_mut() {
                for episode in &mut series.episodes {
                    if episode.project_id.as_deref() == Some(id.as_str()) {
                        episode.project_id = None;
                    }
                }
                parent.updated_at = now();
                save_project(&transaction, &parent)?;
            }
        }
    }
    transaction
        .execute("DELETE FROM projects WHERE id = ?1", [&id])
        .map_err(|_| ApiError {
            error: "Could not delete this project.".into(),
        })?;
    transaction.commit().map_err(|_| ApiError {
        error: "Could not complete project deletion.".into(),
    })?;
    for key in book_keys {
        if valid_local_key(&key) {
            let _ = std::fs::remove_file(state.book_directory.join(key));
        }
    }
    for key in thumbnail_keys.into_iter().flatten() {
        let _ = state.asset_storage.delete_asset(&key);
    }
    Ok(StatusCode::NO_CONTENT)
}

fn valid_local_key(key: &str) -> bool {
    !key.is_empty()
        && !key.contains("..")
        && !key.contains('/')
        && !key.contains('\\')
        && key
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '.'))
}

fn asset_key(reference: &str) -> Option<String> {
    let key = reference.strip_prefix("/assets/").unwrap_or(reference);
    valid_local_key(key).then(|| key.to_owned())
}

async fn generate_package(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    project.content = state.text_provider.generate_package(&project);
    project.updated_at = now();
    save_project(&db, &project)?;
    Ok(Json(project))
}

async fn regenerate_package_section(
    State(state): State<AppState>,
    Path((id, section)): Path<(String, String)>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    let suggestion = state.text_provider.generate_package(&project);
    match section.as_str() {
        "title" => {
            project.content.title_ideas = suggestion.title_ideas;
            project.content.selected_title = suggestion.selected_title;
        }
        "description" => project.content.description = suggestion.description,
        "comment" => project.content.pinned_comment = suggestion.pinned_comment,
        "agenda" => project.content.agenda_or_chapters = suggestion.agenda_or_chapters,
        "tags" => project.content.tags = suggestion.tags,
        _ => {
            return Err(ApiError {
                error: "Choose a valid content section to regenerate.".into(),
            });
        }
    }
    project.updated_at = now();
    save_project(&db, &project)?;
    Ok(Json(project))
}

async fn generate_concepts(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    let new_concepts = state.text_provider.generate_concepts(&project);
    project.concepts.extend(new_concepts);
    project.updated_at = now();
    save_project(&db, &project)?;
    Ok(Json(project))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateImageRequest {
    concept_id: String,
    refinement: Option<String>,
}

async fn generate_image(
    State(state): State<AppState>,
    Path(id): Path<String>,
    Json(request): Json<GenerateImageRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    let concept = project
        .concepts
        .iter()
        .find(|concept| concept.id == request.concept_id)
        .ok_or_else(|| ApiError {
            error: "Choose a saved concept before generating an image.".into(),
        })?;
    let generated = state
        .image_provider
        .generate_thumbnail(&project, concept, request.refinement.as_deref())
        .map_err(|message| ApiError { error: message })?;
    let version_id = Uuid::new_v4().to_string();
    let storage_key = state
        .asset_storage
        .store_thumbnail(&version_id, &generated.mime_type, &generated.image_bytes)
        .map_err(|message| ApiError { error: message })?;
    let version = ThumbnailVersion {
        id: version_id,
        concept_id: request.concept_id,
        image_url_or_storage_key: format!("/assets/{storage_key}"),
        prompt: generated.prompt,
        generation_settings: generated.generation_settings,
        created_at: now(),
        is_selected: false,
    };
    project.versions.push(version.clone());
    project.updated_at = now();
    if let Err(error) = save_project(&db, &project) {
        let _ = state.asset_storage.delete_asset(&storage_key);
        return Err(error);
    }
    Ok(Json(
        serde_json::json!({ "project": project, "version": version }),
    ))
}

async fn select_thumbnail_version(
    State(state): State<AppState>,
    Path((id, version_id)): Path<(String, String)>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    if !project
        .versions
        .iter()
        .any(|version| version.id == version_id)
    {
        return Err(ApiError {
            error: "That thumbnail version is no longer available.".into(),
        });
    }
    project.selected_thumbnail_version_id = Some(version_id.clone());
    for version in &mut project.versions {
        version.is_selected = version.id == version_id;
    }
    project.updated_at = now();
    save_project(&db, &project)?;
    Ok(Json(project))
}

async fn delete_thumbnail_version(
    State(state): State<AppState>,
    Path((id, version_id)): Path<(String, String)>,
) -> Result<Json<Project>, ApiError> {
    let db = state.db.lock().map_err(|_| ApiError {
        error: "The local project database is unavailable.".into(),
    })?;
    let mut project = find_project(&db, &id)?;
    let version = project
        .versions
        .iter()
        .find(|version| version.id == version_id)
        .ok_or_else(|| ApiError {
            error: "That thumbnail version is no longer available.".into(),
        })?;
    let storage_key = version
        .image_url_or_storage_key
        .strip_prefix("/assets/")
        .unwrap_or(&version.image_url_or_storage_key)
        .to_owned();
    let original_count = project.versions.len();
    project.versions.retain(|version| version.id != version_id);
    if project.versions.len() == original_count {
        return Err(ApiError {
            error: "That thumbnail version is no longer available.".into(),
        });
    }
    if project.selected_thumbnail_version_id.as_deref() == Some(version_id.as_str()) {
        project.selected_thumbnail_version_id = None;
    }
    project.updated_at = now();
    save_project(&db, &project)?;
    let _ = state.asset_storage.delete_asset(&storage_key);
    Ok(Json(project))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let auth_credentials = basic_credentials_from_environment()?;
    let asset_storage = Arc::new(LocalAssetStorageProvider::from_environment());
    let asset_directory = asset_storage.directory().to_path_buf();
    let book_directory =
        env::var("STREAMCRAFT_BOOK_DIRECTORY").unwrap_or_else(|_| "data/books".into());
    let state = AppState {
        db: Arc::new(Mutex::new(database()?)),
        text_provider: Arc::new(DevelopmentTextProvider),
        image_provider: Arc::new(UnconfiguredImageProvider),
        asset_storage,
        book_directory: std::path::PathBuf::from(book_directory),
        auth_enabled: auth_credentials.is_some(),
    };
    let cors = CorsLayer::new()
        .allow_origin([
            HeaderValue::from_static("http://localhost:5173"),
            HeaderValue::from_static("http://127.0.0.1:5173"),
        ])
        .allow_methods([Method::GET, Method::POST, Method::PUT, Method::DELETE])
        .allow_headers([header::CONTENT_TYPE, header::AUTHORIZATION]);

    let app = Router::new()
        .route("/api/health", get(health))
        .route("/api/settings", get(settings))
        .route("/api/book-series", post(upload_book_series))
        .route("/api/projects", get(list_projects).post(create_project))
        .route(
            "/api/projects/{id}/series/episodes",
            post(create_series_episodes),
        )
        .route(
            "/api/projects/{id}",
            get(get_project).put(update_project).delete(delete_project),
        )
        .route("/api/projects/{id}/duplicate", post(duplicate_project))
        .route(
            "/api/projects/{id}/package/generate",
            post(generate_package),
        )
        .route(
            "/api/projects/{id}/package/generate/{section}",
            post(regenerate_package_section),
        )
        .route(
            "/api/projects/{id}/concepts/generate",
            post(generate_concepts),
        )
        .route("/api/projects/{id}/images/generate", post(generate_image))
        .route(
            "/api/projects/{id}/versions/{version_id}/select",
            post(select_thumbnail_version),
        )
        .route(
            "/api/projects/{id}/versions/{version_id}",
            axum::routing::delete(delete_thumbnail_version),
        )
        .nest_service("/assets", ServeDir::new(asset_directory))
        .fallback_service(ServeDir::new("../frontend/dist"))
        .layer(DefaultBodyLimit::max(MAX_BOOK_UPLOAD_BYTES + 1024 * 1024))
        .layer(cors)
        .layer(middleware::from_fn_with_state(
            auth_credentials,
            require_basic_auth,
        ))
        .with_state(state);

    let port = env::var("PORT")
        .or_else(|_| env::var("STREAMCRAFT_API_PORT"))
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(8787);
    let address = SocketAddr::from(([0, 0, 0, 0], port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!("Streamcraft API listening on http://{address}");
    axum::serve(listener, app).await?;
    Ok(())
}
