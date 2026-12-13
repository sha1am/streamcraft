use crate::models::{ContentPackage, Project, ThumbnailConcept};
use std::{
    env, fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

pub struct ProviderStatus {
    pub configured: bool,
    pub message: String,
    pub missing_environment_variables: Vec<&'static str>,
}

pub struct GeneratedThumbnail {
    pub image_bytes: Vec<u8>,
    pub mime_type: String,
    pub prompt: String,
    pub generation_settings: String,
}

pub trait AssetStorageProvider: Send + Sync {
    fn store_thumbnail(
        &self,
        version_id: &str,
        mime_type: &str,
        image_bytes: &[u8],
    ) -> Result<String, String>;
    fn delete_asset(&self, storage_key: &str) -> Result<(), String>;
    fn directory(&self) -> &Path;
}

pub trait TextGenerationProvider: Send + Sync {
    fn name(&self) -> &'static str;
    fn is_demo(&self) -> bool;
    fn generate_package(&self, project: &Project) -> ContentPackage;
    fn generate_concepts(&self, project: &Project) -> Vec<ThumbnailConcept>;
}

pub trait ImageGenerationProvider: Send + Sync {
    fn status(&self) -> ProviderStatus;
    fn generate_thumbnail(
        &self,
        project: &Project,
        concept: &ThumbnailConcept,
        refinement: Option<&str>,
    ) -> Result<GeneratedThumbnail, String>;
}

pub struct DevelopmentTextProvider;
pub struct UnconfiguredImageProvider;

pub struct LocalAssetStorageProvider {
    directory: PathBuf,
}

impl LocalAssetStorageProvider {
    pub fn from_environment() -> Self {
        let directory =
            env::var("STREAMCRAFT_ASSET_DIRECTORY").unwrap_or_else(|_| "data/assets".into());
        Self {
            directory: PathBuf::from(directory),
        }
    }
}

impl AssetStorageProvider for LocalAssetStorageProvider {
    fn store_thumbnail(
        &self,
        version_id: &str,
        mime_type: &str,
        image_bytes: &[u8],
    ) -> Result<String, String> {
        if !version_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-')
        {
            return Err("Invalid thumbnail version identifier.".into());
        }
        if image_bytes.is_empty() || image_bytes.len() > 15 * 1024 * 1024 {
            return Err("Thumbnail images must be between 1 byte and 15 MB.".into());
        }
        let extension = match mime_type {
            "image/png" => "png",
            "image/jpeg" => "jpg",
            _ => {
                return Err(
                    "The image provider returned an unsupported file type. Use PNG or JPEG.".into(),
                );
            }
        };
        fs::create_dir_all(&self.directory)
            .map_err(|_| "Could not create the local thumbnail storage directory.".to_owned())?;
        let storage_key = format!("{version_id}.{extension}");
        fs::write(self.directory.join(&storage_key), image_bytes)
            .map_err(|_| "Could not save the generated thumbnail to local storage.".to_owned())?;
        Ok(storage_key)
    }

    fn delete_asset(&self, storage_key: &str) -> Result<(), String> {
        if storage_key.contains("..")
            || storage_key.contains('/')
            || storage_key.contains('\\')
            || !storage_key.chars().all(|character| {
                character.is_ascii_alphanumeric() || character == '-' || character == '.'
            })
        {
            return Err("Invalid thumbnail storage reference.".into());
        }
        let path = self.directory.join(storage_key);
        if path.exists() {
            fs::remove_file(path)
                .map_err(|_| "Could not remove this thumbnail from local storage.".to_owned())?;
        }
        Ok(())
    }

    fn directory(&self) -> &Path {
        &self.directory
    }
}

fn timestamp() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

fn clean_topic(project: &Project) -> String {
    let topic = project.brief.topic.trim();
    if topic.is_empty() {
        project.name.trim()
    } else {
        topic
    }
    .to_owned()
}

fn short_label(topic: &str) -> String {
    let words = topic
        .split_whitespace()
        .take(4)
        .collect::<Vec<_>>()
        .join(" ");
    let mut characters = words.chars();
    let clipped = characters.clone().count() > 22;
    let mut label = characters.by_ref().take(19).collect::<String>();
    if clipped {
        label.push('…');
    } else {
        label = words;
    }
    label.to_uppercase()
}

impl TextGenerationProvider for DevelopmentTextProvider {
    fn name(&self) -> &'static str {
        "Local development suggestions"
    }
    fn is_demo(&self) -> bool {
        true
    }

    fn generate_package(&self, project: &Project) -> ContentPackage {
        let topic = clean_topic(project);
        if project.series_parent_id.is_some() {
            return generate_book_episode_package(project, &topic);
        }
        let audience = if project.brief.audience.trim().is_empty() {
            "curious viewers"
        } else {
            project.brief.audience.trim()
        };
        let summary = project.brief.summary.trim();
        let description = if summary.is_empty() {
            format!(
                "A clear, practical look at {topic}. We'll unpack what matters, what to watch for, and the questions worth asking next.\n\nIf this was useful, share your perspective in the comments.\n\n#{}",
                topic
                    .split_whitespace()
                    .next()
                    .unwrap_or("YouTube")
                    .replace(|c: char| !c.is_alphanumeric(), "")
            )
        } else {
            format!(
                "{summary}\n\nIn this {kind}, we'll look at {topic} with {audience} in mind, then finish with the most useful takeaways.\n\nIf this was useful, share your perspective in the comments.",
                kind = project.content_type.to_lowercase()
            )
        };
        let agenda = if project.content_type == "Livestream" {
            format!(
                "00:00 — The idea and why it matters\n00:00 — The key questions around {topic}\n00:00 — Live discussion and audience questions\n00:00 — Takeaways and what comes next"
            )
        } else {
            format!(
                "1. Set the scene: {topic}\n2. Explore the most important details\n3. What it means for {audience}\n4. The takeaway"
            )
        };
        let terms = topic
            .split(|character: char| !character.is_alphanumeric())
            .filter(|word| word.len() > 2)
            .take(5)
            .collect::<Vec<_>>();
        let tags = terms.iter().map(|word| word.to_lowercase()).collect();
        let title_ideas = vec![
            format!("What {topic} actually means"),
            format!("The part of {topic} most people miss"),
            format!("A clearer look at {topic}"),
            format!("{topic}: the questions worth asking"),
        ];
        ContentPackage {
            selected_title: title_ideas[0].clone(),
            title_ideas,
            description,
            pinned_comment: format!(
                "What is the one thing you still want to know about {topic}? Leave it below and I'll pick a few for the next discussion."
            ),
            agenda_or_chapters: agenda,
            tags,
        }
    }

    fn generate_concepts(&self, project: &Project) -> Vec<ThumbnailConcept> {
        let topic = clean_topic(project);
        let label = short_label(&topic);
        let summary = if project.brief.summary.trim().is_empty() {
            "A focused visual story about the topic"
        } else {
            project.brief.summary.trim()
        };
        let timestamp = timestamp();
        let directions = [
            (
                "The hero object",
                format!(
                    "One unmistakable object that represents {topic}, presented like a premium product reveal."
                ),
                format!(
                    "A single, oversized physical object linked to {topic}, with one crisp detail that rewards a closer look."
                ),
                "Place the hero object on the right third; keep a clean title zone on the left. Use a close, slightly low camera angle.",
                "A deep, quiet studio with a simple surface and generous negative space.",
                "Warm key light from the upper left, cool shadow detail, restrained amber accent.",
                "THE REAL STORY",
                "The single object makes an abstract topic instantly concrete and gives the viewer one clear thing to wonder about.",
            ),
            (
                "Inside the scene",
                format!(
                    "Put {topic} inside a believable environment that hints at scale and consequence."
                ),
                format!(
                    "A carefully art-directed environment related to {topic}, with a small but legible subject or device anchoring the scene."
                ),
                "Build depth from foreground to background. Let a bright focal point sit just off center, with no competing subjects.",
                "A cinematic real-world setting with tactile materials, clean edges, and controlled detail.",
                "Cool daylight with one warm practical light; natural contrast and soft atmospheric depth.",
                "WHAT'S REALLY GOING ON",
                "The environment suggests that there is more to the story, creating curiosity without relying on a face or visual clutter.",
            ),
            (
                "The revealing contrast",
                format!(
                    "Show a strong before-and-after or expectation-versus-reality metaphor for {topic}."
                ),
                format!(
                    "Two distinct states of one object or place: an ordinary version beside a transformed, surprising version tied to {topic}."
                ),
                "Use a decisive diagonal or vertical split with a single shared focal object crossing the divide. Keep text short and high contrast.",
                "A minimal graphic set with one believable object, two clearly different material or lighting states.",
                "Neutral slate on one side, a warm saturated accent on the other; crisp directional lighting.",
                "NOT WHAT I EXPECTED",
                "The visual comparison turns the video's question into a simple, readable promise at small size.",
            ),
        ];
        directions.into_iter().enumerate().map(|(index, direction)| {
            let name = direction.0.to_owned();
            let core_visual_idea = direction.1;
            let main_subject = direction.2;
            let composition = direction.3.to_owned();
            let background = direction.4.to_owned();
            let lighting_color = direction.5.to_owned();
            let suggested_text = if project.brief.keywords.trim().is_empty() { direction.6.to_owned() } else { short_label(&project.brief.keywords) };
            let promise = direction.7.to_owned();
            let generation_prompt = format!("Create a professional 16:9 YouTube thumbnail direction about {topic}. Context: {summary}. Concept: {core_visual_idea} Main subject: {main_subject} Composition: {composition} Background: {background} Lighting and color: {lighting_color} Optional exact on-image text: {suggested_text}. No faces, no creator portrait, no logos, no clutter, no random decoration, no fake interface text. Use strong object scale, readable hierarchy, clear edge margins, and a single focal point.");
            ThumbnailConcept {
                id: Uuid::new_v4().to_string(),
                name: format!("{}", name),
                core_visual_idea,
                main_subject,
                composition,
                background,
                lighting_color,
                suggested_text,
                promise,
                generation_prompt: format!("{generation_prompt} [direction {} · {}]", index + 1, label),
                created_at: timestamp,
            }
        }).collect()
    }
}

fn generate_book_episode_package(project: &Project, topic: &str) -> ContentPackage {
    let book = project
        .brief
        .summary
        .split_once(" for ")
        .map(|(_, title)| title.trim().trim_end_matches('.'))
        .unwrap_or("the source book");
    let intro = topic.to_ascii_lowercase().starts_with("introducing ");
    let number = topic
        .strip_prefix("Chapter ")
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap_or("1");
    let chapter_title = topic
        .split_once('—')
        .map(|(_, title)| title.trim())
        .unwrap_or(topic);
    let title_ideas = if intro {
        vec![
            format!("Introducing {book}: the preface and our reading plan"),
            format!("Before Chapter 1: why we're reading {book}"),
            format!("Starting {book} — a C programming book study"),
            format!("What to expect from {book}, chapter by chapter"),
        ]
    } else {
        vec![
            format!("{topic} | {book} Book Study"),
            format!("Chapter {number}: {chapter_title} explained live"),
            format!("Reading {book}: {chapter_title}"),
            format!("Learning C with {chapter_title}"),
        ]
    };
    let description = if intro {
        format!(
            "Join me for the opening stream in our reading series for {book}. We'll introduce the book, read its preface together, talk about the approach it takes to learning C, and set a pace for the chapters ahead.\n\nBring your questions and follow along with your own copy. This is a local development starter description; edit it to match the stream."
        )
    } else {
        format!(
            "Join me as we work through {topic} from {book}. We'll read the chapter, explain the ideas in our own words, connect them to practical C programming, and pause for questions as we go.\n\nFollow along with your own copy of the book. This is a local development starter description; edit it to match the stream."
        )
    };
    let agenda = if intro {
        format!(
            "00:00 — Meet the book: {book}\n00:00 — Read the preface and discuss its approach\n00:00 — Set expectations for the chapter streams\n00:00 — Questions and reading plan"
        )
    } else {
        format!(
            "00:00 — Introduce Chapter {number}: {topic}\n00:00 — Read and unpack the main ideas\n00:00 — Work through practical C examples\n00:00 — Live questions and recap"
        )
    };
    let title = title_ideas[0].clone();
    let tags = [
        "C programming",
        "C book study",
        book,
        if intro {
            "programming preface"
        } else {
            "chapter discussion"
        },
    ]
    .into_iter()
    .map(str::to_owned)
    .collect();
    ContentPackage {
        title_ideas,
        selected_title: title,
        description,
        pinned_comment: format!(
            "Are you reading along with {book}? Leave a question or tell me which idea from {topic} you'd like to explore further."
        ),
        agenda_or_chapters: agenda,
        tags,
    }
}

impl ImageGenerationProvider for UnconfiguredImageProvider {
    fn status(&self) -> ProviderStatus {
        ProviderStatus {
            configured: false,
            message: "No image generation adapter is connected. Add a server-side provider adapter and its credentials to enable image generation; the studio will keep all saved concepts available in the meantime.".into(),
            missing_environment_variables: vec!["STREAMCRAFT_IMAGE_PROVIDER_URL", "STREAMCRAFT_IMAGE_PROVIDER_KEY"],
        }
    }

    fn generate_thumbnail(
        &self,
        _project: &Project,
        _concept: &ThumbnailConcept,
        refinement: Option<&str>,
    ) -> Result<GeneratedThumbnail, String> {
        let suffix = refinement
            .map(|text| format!(" Refinement requested: {}", text.trim()))
            .unwrap_or_default();
        Err(format!(
            "Image generation is not configured on this server. Set STREAMCRAFT_IMAGE_PROVIDER_URL and STREAMCRAFT_IMAGE_PROVIDER_KEY, then connect an image provider adapter before retrying.{suffix}"
        ))
    }
}
