mod approval;
mod artwork;
mod book_ingest;
mod covers;
mod livestream;
mod planning;
mod publishing;
mod refresh;
mod studio;
use livestream::Reading;
mod models;
mod providers;
mod repository;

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
use book_ingest::{ParsedBook, parse_book};
use models::{
    BookEpisodePlan, BookSeries, Brief, ContentPackage, CreateProjectRequest, Project,
    ThumbnailTheme, ThumbnailVersion,
};
use providers::{
    AssetStorageProvider, DevelopmentTextProvider, ImageGenerationProvider,
    LocalAssetStorageProvider, SupabaseAssetStorageProvider, TextGenerationProvider,
    UnconfiguredImageProvider,
};
use repository::{ProjectRepository, from_environment as repository_from_environment};
use serde::{Deserialize, Serialize};
use std::{
    env,
    net::SocketAddr,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tower_http::{cors::CorsLayer, services::ServeDir};
use uuid::Uuid;

#[derive(Clone)]
struct AppState {
    projects: Arc<dyn ProjectRepository>,
    text_provider: Arc<dyn TextGenerationProvider>,
    image_provider: Arc<dyn ImageGenerationProvider>,
    asset_storage: Arc<dyn AssetStorageProvider>,
    auth_enabled: bool,
    account: String,
}

#[derive(Clone)]
struct BasicCredentials {
    username: String,
    password: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ProviderSettings {
    studio_artwork: bool,
    studio_description: bool,
    text_provider: String,
    text_provider_is_demo: bool,
    image_provider_configured: bool,
    image_provider_message: String,
    missing_environment_variables: Vec<&'static str>,
    project_database_backend: &'static str,
    project_database_path: String,
    asset_storage_backend: &'static str,
    asset_storage_directory: String,
    book_storage_directory: String,
    access_control_enabled: bool,
}

#[derive(Debug, Serialize)]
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

fn repo_error(error: String) -> ApiError {
    ApiError { error }
}

fn supabase_is_configured() -> bool {
    ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]
        .iter()
        .all(|name| {
            env::var(name)
                .ok()
                .is_some_and(|value| !value.trim().is_empty())
        })
}

fn require_project(state: &AppState, id: &str) -> Result<Project, ApiError> {
    let mut project = state
        .projects
        .get(id)
        .map_err(repo_error)?
        .ok_or_else(|| ApiError {
            error: "Project not found. Refresh the dashboard and try again.".into(),
        })?;
    publishing::hydrate_one(state, &mut project)?;
    Ok(project)
}

async fn health() -> Json<serde_json::Value> {
    let revision = env::var("RENDER_GIT_COMMIT")
        .ok()
        .map(|sha| limit_chars(&sha, 8));
    Json(serde_json::json!({"ok": true, "service": "streamcraft-api", "revision": revision}))
}

async fn settings(State(state): State<AppState>) -> Json<ProviderSettings> {
    let status = state.image_provider.status();
    Json(ProviderSettings {
        studio_artwork: studio::enabled("background"),
        studio_description: studio::enabled("description"),
        text_provider: state.text_provider.name().into(),
        text_provider_is_demo: state.text_provider.is_demo(),
        image_provider_configured: status.configured,
        image_provider_message: status.message,
        missing_environment_variables: status.missing_environment_variables,
        project_database_backend: state.projects.name(),
        project_database_path: state.projects.location(),
        asset_storage_backend: state.asset_storage.name(),
        asset_storage_directory: state.asset_storage.location(),
        book_storage_directory: state.asset_storage.location(),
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
    let mut items = state.projects.list().map_err(repo_error)?;
    publishing::hydrate(&mut items);
    Ok(Json(items))
}

async fn create_project(
    State(state): State<AppState>,
    Json(input): Json<CreateProjectRequest>,
) -> Result<Json<Project>, ApiError> {
    let name = publishing::clean_line(&input.name);
    if name.is_empty() || name.chars().count() > 140 {
        return Err(ApiError {
            error: "Add a project topic between 1 and 140 characters.".into(),
        });
    }
    if !["Livestream", "Video", "Other"].contains(&input.content_type.as_str()) {
        return Err(ApiError {
            error: "Choose Livestream, Video, or Other as the content type.".into(),
        });
    }
    // A new project is a playlist. Manual playlists contain entries of the
    // chosen format. Books use the chapter planner to create their entries.
    if let Some(id) = &input.series_parent_id {
        let parent = require_project(&state, id)?;
        if !parent.is_playlist
            || parent.book_series.is_some()
            || parent.series_parent_id.is_some()
            || parent.content_type != input.content_type
        {
            return Err(repo_error("Choose a matching manual playlist.".into()));
        }
    }
    let timestamp = now();
    let mut project = Project {
        thumbnail_theme: input.thumbnail_theme,
        video: None,
        approved: None,
        id: Uuid::new_v4().to_string(),
        name: name.clone(),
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
        is_playlist: input.series_parent_id.is_none(),
        series_parent_id: input.series_parent_id,
        series_episode_id: None,
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    publishing::hydrate_one(&state, &mut project)?;
    state.projects.save(&project).map_err(repo_error)?;
    Ok(Json(project))
}

const MAX_BOOK_UPLOAD_BYTES: usize = 30 * 1024 * 1024;

async fn upload_book_series(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Project>, ApiError> {
    let mut prompt = None;
    let mut playlist_title = None;
    let mut thumbnail_theme = ThumbnailTheme::Auto;
    let mut upload: Option<(String, Vec<u8>)> = None;
    while let Some(mut field) = multipart.next_field().await.map_err(|_| ApiError {
        error: "Could not read the uploaded form. Choose a PDF or EPUB and try again.".into(),
    })? {
        if field.name() == Some("thumbnailTheme") {
            let value = field
                .text()
                .await
                .map_err(|_| repo_error("Could not read the thumbnail theme.".into()))?;
            thumbnail_theme = serde_json::from_value(serde_json::Value::String(value))
                .map_err(|_| repo_error("Choose a valid thumbnail theme.".into()))?;
            continue;
        }
        if field.name() == Some("playlistTitle") {
            let title = field
                .text()
                .await
                .map_err(|_| repo_error("Could not read the playlist title.".into()))?;
            if title.chars().count() > 140 || title.contains(['\r', '\n']) {
                return Err(repo_error(
                    "Use one line of up to 140 characters for the playlist title.".into(),
                ));
            }
            if !title.trim().is_empty() {
                playlist_title = Some(publishing::clean_line(&title));
            }
            continue;
        }
        if field.name() == Some("prompt") {
            let text = field
                .text()
                .await
                .map_err(|_| repo_error("Could not read the prompt.".into()))?;
            if text.chars().count() > 1200 {
                return Err(repo_error("Limit the prompt to 1,200 characters.".into()));
            }
            prompt = Some(text.trim().to_owned());
            continue;
        }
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
        error: "Choose a book or notes file to upload.".into(),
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
    if !matches!(extension.as_str(), "pdf" | "epub" | "md" | "txt") {
        return Err(ApiError {
            error: "Upload a PDF, EPUB, TXT or Markdown file.".into(),
        });
    }
    let is_text = matches!(extension.as_str(), "md" | "txt");
    let parser_filename = display_filename.clone();
    let parse_extension = extension.clone();
    let (parsed, bytes) = tokio::task::spawn_blocking(move || {
        (
            if is_text {
                std::str::from_utf8(&bytes)
                    .map_err(|_| "Use UTF-8 notes.".to_owned())
                    .and_then(|s| planning::notes(s, &parser_filename))
            } else {
                parse_book(&bytes, &parser_filename, &parse_extension)
            },
            bytes,
        )
    })
    .await
    .map_err(|_| ApiError {
        error: "Book processing stopped unexpectedly. Try the upload again.".into(),
    })?;

    let parsed = parsed.map_err(|error| ApiError { error })?;
    let source_asset_key = if is_text {
        String::new()
    } else {
        format!("{}.{}", Uuid::new_v4(), extension)
    };
    let mut series = plan_series(parsed, display_filename, source_asset_key.clone());
    if let Some(text) = &prompt {
        planning::arrange(&mut series, text).map_err(repo_error)?;
    }
    if is_text {
        series.source_text = String::from_utf8(bytes).ok();
    } else {
        state
            .asset_storage
            .store_book(&source_asset_key, &bytes)
            .map_err(repo_error)?;
    }
    let timestamp = now();
    let mut project = Project {
        thumbnail_theme,
        video: None,
        approved: None,
        id: Uuid::new_v4().to_string(),
        name: playlist_title.unwrap_or_else(|| series.title.clone()),
        content_type: "Book Series".into(),
        brief: Brief {
            topic: series.title.clone(),
            summary: format!("Livestream series based on {}.", series.title),
            ..Brief::default()
        },
        content: ContentPackage::default(),
        concepts: Vec::new(),
        selected_concept_id: None,
        refinement_instruction: String::new(),
        book_series: Some(series),
        is_playlist: true,
        series_parent_id: None,
        series_episode_id: None,
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    let mut batch = Vec::new();
    if prompt.is_some() {
        for (i, ep) in project
            .book_series
            .as_ref()
            .unwrap()
            .episodes
            .clone()
            .iter()
            .enumerate()
        {
            let mut child = series_episode_project(&project, ep, &state);
            publishing::prepare(&mut child, &project, i + 1);
            project.book_series.as_mut().unwrap().episodes[i].project_id = Some(child.id.clone());
            batch.push(child);
        }
    }
    batch.push(project.clone());
    if let Err(error) = state.projects.save_batch(&batch) {
        if !is_text {
            let _ = state.asset_storage.delete_book(&source_asset_key);
        }
        return Err(repo_error(error));
    }
    Ok(Json(project))
}

fn plan_series(
    mut parsed: ParsedBook,
    display_filename: String,
    source_asset_key: String,
) -> BookSeries {
    parsed.title = limit_chars(&publishing::clean_line(&parsed.title), 120);
    parsed.author = limit_chars(&publishing::clean_line(&parsed.author), 120);
    let mut episodes = vec![BookEpisodePlan {
        id: Uuid::new_v4().to_string(),
        number: 0,
        title: "Preface & Introduction".into(),
        kind: "intro".into(),
        context_excerpt: parsed.intro_excerpt,
        sections: Vec::new(),
        selected: true,
        project_id: None,
    }];
    episodes.extend(parsed.chapters.into_iter().map(|chapter| BookEpisodePlan {
        id: Uuid::new_v4().to_string(),
        number: chapter.number,
        title: limit_chars(
            &publishing::clean_topic(&format!("Chapter {}: {}", chapter.number, chapter.title)),
            140,
        ),
        kind: "chapter".into(),
        context_excerpt: chapter.context_excerpt,
        sections: chapter.sections,
        selected: true,
        project_id: None,
    }));
    BookSeries {
        prompt: String::new(),
        source_text: None,
        title: parsed.title,
        author: parsed.author,
        isbn: parsed.isbn,
        source_filename: display_filename,
        source_format: parsed.source_format.into(),
        source_asset_key,
        episodes,
    }
}

// A preview never writes to the project. The author can review it before applying.
async fn preview_series(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<BookSeries>, ApiError> {
    let current = require_project(&state, &id)?
        .book_series
        .ok_or_else(|| ApiError {
            error: "This project is not a book series.".into(),
        })?;
    if current
        .episodes
        .iter()
        .any(|episode| episode.project_id.is_some())
    {
        return Err(ApiError {
            error: "Only drafts without livestream projects can be rescanned.".into(),
        });
    }
    let preview = tokio::task::spawn_blocking(move || {
        if let Some(text) = &current.source_text {
            let parsed = planning::notes(text, &current.source_filename)?;
            let mut result = plan_series(parsed, current.source_filename, String::new());
            planning::arrange(&mut result, &current.prompt)?;
            result.source_text = current.source_text;
            return Ok(result);
        }
        let bytes = state.asset_storage.load_book(&current.source_asset_key)?;
        let parsed = parse_book(
            &bytes,
            &current.source_filename,
            &current.source_format.to_ascii_lowercase(),
        )?;
        let mut result = plan_series(parsed, current.source_filename, current.source_asset_key);
        planning::arrange(&mut result, &current.prompt)?;
        Ok::<_, String>(result)
    })
    .await
    .map_err(|_| ApiError {
        error: "Could not finish reading the book. Try again.".into(),
    })?
    .map_err(|error| ApiError { error })?;
    Ok(Json(preview))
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
    let reading = Reading::new(series, episode);
    let topic = episode.title.clone();
    let mut project = Project {
        thumbnail_theme: parent.thumbnail_theme,
        video: None,
        approved: None,
        id: Uuid::new_v4().to_string(),
        name: topic.clone(),
        content_type: "Livestream".into(),
        brief: Brief {
            topic,
            talking_points: episode.sections.join("\n"),
            tone: "Personal and straightforward".into(),
            keywords: format!("{}, {}", series.title, reading.label()),
            ..Brief::default()
        },
        content: ContentPackage::default(),
        concepts: Vec::new(),
        selected_concept_id: None,
        refinement_instruction: String::new(),
        book_series: None,
        is_playlist: false,
        series_parent_id: Some(parent.id.clone()),
        series_episode_id: Some(episode.id.clone()),
        versions: Vec::new(),
        selected_thumbnail_version_id: None,
        created_at: timestamp,
        updated_at: timestamp,
    };
    project.content = state
        .text_provider
        .generate_package(&project, Some(&reading));
    project.concepts = state
        .text_provider
        .generate_concepts(&project, Some(&reading));
    project
}

async fn create_series_episodes(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let mut series_project = require_project(&state, &id)?;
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
        if episode.title.trim().is_empty()
            || episode.title.chars().count() > 140
            || episode.title.trim() == format!("Chapter {}:", episode.number)
        {
            return Err(ApiError {
                error: "Give each selected episode a title of up to 140 characters.".into(),
            });
        }
        let project = series_episode_project(&series_project, &episode, &state);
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
    for p in &mut created {
        publishing::prepare(
            p,
            &series_project,
            publishing::order(&series_project, p).unwrap() + 1,
        );
    }
    let mut projects_to_save = created.clone();
    projects_to_save.push(series_project.clone());
    state
        .projects
        .save_batch(&projects_to_save)
        .map_err(repo_error)?;
    Ok(Json(
        serde_json::json!({ "series": series_project, "projects": created }),
    ))
}

async fn get_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    Ok(Json(require_project(&state, &id)?))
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
    project.name = publishing::clean_line(&project.name);
    if project.name.is_empty() || project.name.chars().count() > 140 {
        return Err(ApiError {
            error: "Project names must be between 1 and 140 characters.".into(),
        });
    }
    if project.series_parent_id.is_none() {
        project.brief.topic = project.brief.topic.trim().into();
    }
    project.updated_at = now();
    let saved = require_project(&state, &id)?;
    approval::editable(&saved)?;
    project.approved = None;
    project.video = saved.video;
    if saved.series_parent_id.is_some() {
        project.thumbnail_theme = saved.thumbnail_theme;
    }
    if let Some(v) = &mut project.video {
        if project.brief.topic.trim().is_empty() || project.brief.topic.chars().count() > 140 {
            return Err(repo_error(
                "Provide a video topic of up to 140 characters.".into(),
            ));
        }
        project.name = project.brief.topic.clone();
        if project.content.description != saved.content.description {
            v.automatic_description = false;
        }
        publishing::render(&mut project);
    }
    project.is_playlist = saved.is_playlist || saved.book_series.is_some();
    project.content_type = saved.content_type;
    project.series_parent_id = saved.series_parent_id;
    project.series_episode_id = saved.series_episode_id;
    if saved.book_series.is_some() != project.book_series.is_some() {
        return Err(repo_error("Cannot change a playlist’s type.".into()));
    }
    if let Some(series) = &mut project.book_series {
        let source = saved.book_series.ok_or_else(|| ApiError {
            error: "This project has no book.".into(),
        })?;
        series.source_asset_key = source.source_asset_key;
        series.source_format = source.source_format;
        series.source_filename = source.source_filename;
        series.isbn = source.isbn.or(series.isbn.take());
        series.source_text = source.source_text;
    }
    state.projects.save(&project).map_err(repo_error)?;
    Ok(Json(project))
}

async fn duplicate_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let mut project = require_project(&state, &id)?;
    let timestamp = now();
    project.id = Uuid::new_v4().to_string();
    project.name = format!("{} copy", project.name);
    project.created_at = timestamp;
    project.updated_at = timestamp;
    for concept in &mut project.concepts {
        concept.id = Uuid::new_v4().to_string();
    }
    project.selected_concept_id = None;
    project.approved = None;
    project.video = None;
    project.versions.clear();
    project.selected_thumbnail_version_id = None;
    project.series_parent_id = None;
    project.series_episode_id = None;
    let mut copied_book_key = None;
    if let Some(series) = project.book_series.as_mut() {
        if series.source_text.is_none() {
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
            state
                .asset_storage
                .copy_book(&original_key, &new_key)
                .map_err(repo_error)?;
            copied_book_key = Some(new_key.clone());
            series.source_asset_key = new_key;
        }
        for episode in &mut series.episodes {
            episode.id = Uuid::new_v4().to_string();
            episode.project_id = None;
        }
    }
    if let Err(error) = state.projects.save(&project).map_err(repo_error) {
        if let Some(key) = copied_book_key {
            let _ = state.asset_storage.delete_book(&key);
        }
        return Err(error);
    }
    Ok(Json(project))
}

async fn delete_project(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<StatusCode, ApiError> {
    let project = require_project(&state, &id)?;
    let all_projects = state.projects.list().map_err(repo_error)?;
    let mut book_keys = Vec::new();
    let mut thumbnail_keys = project
        .versions
        .iter()
        .map(|version| asset_key(&version.image_url_or_storage_key))
        .collect::<Vec<_>>();
    if let Some(series) = project.book_series.as_ref() {
        book_keys.push(series.source_asset_key.clone());
    }
    if project.is_playlist || project.book_series.is_some() {
        for child in all_projects
            .iter()
            .filter(|child| child.series_parent_id.as_deref() == Some(id.as_str()))
        {
            thumbnail_keys.extend(
                child
                    .versions
                    .iter()
                    .map(|version| asset_key(&version.image_url_or_storage_key)),
            );
            approval::cleanup(&state, child);
            state.projects.delete(&child.id).map_err(repo_error)?;
        }
    } else if let Some(parent_id) = project.series_parent_id.as_deref() {
        if let Some(mut parent) = state.projects.get(parent_id).map_err(repo_error)? {
            if let Some(series) = parent.book_series.as_mut() {
                for episode in &mut series.episodes {
                    if episode.project_id.as_deref() == Some(id.as_str()) {
                        episode.project_id = None;
                    }
                }
                parent.updated_at = now();
                state.projects.save(&parent).map_err(repo_error)?;
            }
        }
    }
    if let Ok(key) = Uuid::parse_str(&id) {
        artwork::remove(&state, key).map_err(repo_error)?;
    }
    state.projects.delete(&id).map_err(repo_error)?;
    approval::cleanup(&state, &project);
    for key in book_keys {
        if valid_local_key(&key) {
            let _ = state.asset_storage.delete_book(&key);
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
    let key = reference
        .strip_prefix("/media/")
        .or_else(|| reference.strip_prefix("/assets/"))
        .unwrap_or(reference);
    valid_local_key(key).then(|| key.to_owned())
}

#[derive(Deserialize)]
struct CoverOptions {
    #[serde(default)]
    embedded: bool,
}

async fn get_book_cover(
    State(state): State<AppState>,
    Path(id): Path<String>,
    axum::extract::Query(options): axum::extract::Query<CoverOptions>,
) -> Result<Response, ApiError> {
    let (bytes, mime, origin) = tokio::task::spawn_blocking(move || {
        let series = require_project(&state, &id)?
            .book_series
            .ok_or_else(|| ApiError {
                error: "No source book for this project.".into(),
            })?;
        if !options.embedded
            && let Some(cover) = covers::online(&series)
        {
            return Ok((cover, "image/jpeg", "openlibrary"));
        }
        let source = state
            .asset_storage
            .load_book(&series.source_asset_key)
            .map_err(repo_error)?;
        book_ingest::book_cover(&source, &series.source_format)
            .map(|(bytes, mime)| (bytes, mime, "embedded"))
            .map_err(|error| ApiError { error })
    })
    .await
    .map_err(|_| ApiError {
        error: "Could not extract the book cover.".into(),
    })??;
    let cache = if options.embedded || origin == "openlibrary" {
        "private, max-age=86400"
    } else {
        "private, max-age=300"
    };
    Ok((
        [
            (header::CONTENT_TYPE, mime),
            (header::CACHE_CONTROL, cache),
            (
                axum::http::HeaderName::from_static("x-streamcraft-cover"),
                origin,
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        bytes,
    )
        .into_response())
}

async fn get_asset(
    State(state): State<AppState>,
    Path(key): Path<String>,
) -> Result<Response, ApiError> {
    let (bytes, mime) = state
        .asset_storage
        .load_thumbnail(&key)
        .map_err(repo_error)?;
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::CACHE_CONTROL, "private, max-age=3600")
        .body(Body::from(bytes))
        .map_err(|_| ApiError {
            error: "Could not serve this thumbnail.".into(),
        })
}

fn project_reading(state: &AppState, project: &Project) -> Result<Option<Reading>, ApiError> {
    let (Some(parent_id), Some(episode_id)) =
        (&project.series_parent_id, &project.series_episode_id)
    else {
        return Ok(None);
    };
    let parent = state.projects.get(parent_id).map_err(repo_error)?;
    let Some(series) = parent.and_then(|p| p.book_series) else {
        return Ok(None);
    };
    Ok(series
        .episodes
        .iter()
        .find(|ep| &ep.id == episode_id)
        .map(|ep| Reading::new(&series, ep)))
}

async fn generate_package(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
    project.content = state
        .text_provider
        .generate_package(&project, project_reading(&state, &project)?.as_ref());
    if let Some(v) = &mut project.video {
        v.automatic_description = true;
    }
    publishing::render(&mut project);
    project.updated_at = now();
    state.projects.save(&project).map_err(repo_error)?;
    Ok(Json(project))
}

async fn regenerate_package_section(
    State(state): State<AppState>,
    Path((id, section)): Path<(String, String)>,
) -> Result<Json<Project>, ApiError> {
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
    let suggestion = state
        .text_provider
        .generate_package(&project, project_reading(&state, &project)?.as_ref());
    if section == "description"
        && let Some(v) = &mut project.video
    {
        v.automatic_description = true;
    }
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
    publishing::render(&mut project);
    project.updated_at = now();
    state.projects.save(&project).map_err(repo_error)?;
    Ok(Json(project))
}

async fn generate_concepts(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<Project>, ApiError> {
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
    let new_concepts = state
        .text_provider
        .generate_concepts(&project, project_reading(&state, &project)?.as_ref());
    project.concepts.extend(new_concepts);
    project.updated_at = now();
    state.projects.save(&project).map_err(repo_error)?;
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
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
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
        image_url_or_storage_key: format!("/media/{storage_key}"),
        prompt: generated.prompt,
        generation_settings: generated.generation_settings,
        created_at: now(),
        is_selected: false,
    };
    project.versions.push(version.clone());
    project.updated_at = now();
    if let Err(error) = state.projects.save(&project).map_err(repo_error) {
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
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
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
    state.projects.save(&project).map_err(repo_error)?;
    Ok(Json(project))
}

async fn delete_thumbnail_version(
    State(state): State<AppState>,
    Path((id, version_id)): Path<(String, String)>,
) -> Result<Json<Project>, ApiError> {
    let mut project = require_project(&state, &id)?;
    approval::editable(&project)?;
    let version = project
        .versions
        .iter()
        .find(|version| version.id == version_id)
        .ok_or_else(|| ApiError {
            error: "That thumbnail version is no longer available.".into(),
        })?;
    let storage_key = version
        .image_url_or_storage_key
        .strip_prefix("/media/")
        .or_else(|| version.image_url_or_storage_key.strip_prefix("/assets/"))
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
    state.projects.save(&project).map_err(repo_error)?;
    let _ = state.asset_storage.delete_asset(&storage_key);
    Ok(Json(project))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let auth_credentials = basic_credentials_from_environment()?;
    let host = if auth_credentials.is_some() {
        [0, 0, 0, 0]
    } else {
        [127, 0, 0, 1]
    };
    let use_supabase = supabase_is_configured();
    if use_supabase && auth_credentials.is_none() {
        return Err(std::io::Error::other(
            "Set Streamcraft login credentials before using Supabase.",
        )
        .into());
    }
    let projects = repository_from_environment()?;
    let asset_storage: Arc<dyn AssetStorageProvider> = if use_supabase {
        Arc::new(SupabaseAssetStorageProvider::from_environment()?)
    } else {
        Arc::new(LocalAssetStorageProvider::from_environment())
    };
    let state = AppState {
        projects,
        text_provider: Arc::new(DevelopmentTextProvider),
        image_provider: Arc::new(UnconfiguredImageProvider),
        asset_storage,
        auth_enabled: auth_credentials.is_some(),
        account: artwork::account(auth_credentials.as_ref().map(|a| a.username.as_str())),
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
        .route("/media/{key}", get(get_asset))
        .route("/api/settings", get(settings))
        .route(
            "/api/artwork/{key}",
            get(artwork::get)
                .put(artwork::save)
                .layer(DefaultBodyLimit::max(1024 * 1024)),
        )
        .route(
            "/api/artwork/{key}/files",
            post(artwork::upload).layer(DefaultBodyLimit::max(12 * 1024 * 1024)),
        )
        .route("/api/artwork/{key}/files/{id}", get(artwork::image))
        .route("/api/book-series", post(upload_book_series))
        .route(
            "/api/projects/{id}/studio/{kind}",
            post(studio::generate).layer(DefaultBodyLimit::max(8192)),
        )
        .route("/api/artwork/{key}/account", post(artwork::use_for_account))
        .route("/api/projects/{id}/refresh", post(refresh::video))
        .route(
            "/api/projects/{id}/approval",
            get(approval::image)
                .post(approval::accept)
                .delete(approval::reopen)
                .layer(DefaultBodyLimit::max(6 * 1024 * 1024)),
        )
        .route("/api/projects/{id}/series/cover", get(get_book_cover))
        .route("/api/projects/{id}/series/preview", post(preview_series))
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

    let address = SocketAddr::from((host, port));
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!("Streamcraft API listening on http://{address}");
    axum::serve(listener, app).await?;
    Ok(())
}
