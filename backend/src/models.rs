use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brief {
    pub topic: String,
    pub summary: String,
    pub talking_points: String,
    pub audience: String,
    pub tone: String,
    pub keywords: String,
    pub reference_links: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContentPackage {
    pub title_ideas: Vec<String>,
    pub selected_title: String,
    pub description: String,
    pub pinned_comment: String,
    pub agenda_or_chapters: String,
    pub tags: Vec<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailConcept {
    pub id: String,
    pub name: String,
    pub core_visual_idea: String,
    pub main_subject: String,
    pub composition: String,
    pub background: String,
    pub lighting_color: String,
    pub suggested_text: String,
    pub promise: String,
    pub generation_prompt: String,
    pub created_at: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbnailVersion {
    pub id: String,
    pub concept_id: String,
    pub image_url_or_storage_key: String,
    pub prompt: String,
    pub generation_settings: String,
    pub created_at: i64,
    pub is_selected: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookEpisodePlan {
    pub id: String,
    pub number: u32,
    pub title: String,
    pub kind: String,
    pub context_excerpt: String,
    #[serde(default)]
    pub sections: Vec<String>,
    pub selected: bool,
    pub project_id: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookSeries {
    #[serde(default)]
    pub prompt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_text: Option<String>,
    pub title: String,
    pub author: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isbn: Option<String>,
    pub source_filename: String,
    pub source_format: String,
    pub source_asset_key: String,
    pub episodes: Vec<BookEpisodePlan>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovedVideo {
    pub id: String,
    pub filename: String,
    pub approved_at: i64,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ThumbnailTheme {
    #[default]
    Auto,
    Blue,
    Purple,
    Teal,
    Coral,
    Forest,
    Amber,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    #[serde(default)]
    pub thumbnail_theme: ThumbnailTheme,
    #[serde(default)]
    pub video: Option<crate::publishing::Video>,
    #[serde(default)]
    pub approved: Option<ApprovedVideo>,
    pub id: String,
    pub name: String,
    pub content_type: String,
    pub brief: Brief,
    pub content: ContentPackage,
    pub concepts: Vec<ThumbnailConcept>,
    pub selected_concept_id: Option<String>,
    pub refinement_instruction: String,
    #[serde(default)]
    pub book_series: Option<BookSeries>,
    #[serde(default)]
    pub is_playlist: bool,
    #[serde(default)]
    pub series_parent_id: Option<String>,
    #[serde(default)]
    pub series_episode_id: Option<String>,
    pub versions: Vec<ThumbnailVersion>,
    pub selected_thumbnail_version_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProjectRequest {
    #[serde(default)]
    pub thumbnail_theme: ThumbnailTheme,
    #[serde(default)]
    pub series_parent_id: Option<String>,
    pub name: String,
    pub content_type: String,
}
