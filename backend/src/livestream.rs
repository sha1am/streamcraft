use crate::models::{BookEpisodePlan, BookSeries, ContentPackage, Project, ThumbnailConcept};
use crate::providers::{short_label, timestamp};
use uuid::Uuid;

// Resolve the book and chapter independently of the editable title and summary.
pub struct Reading {
    book: String,
    chapter: Option<u32>,
}

impl Reading {
    pub fn new(series: &BookSeries, episode: &BookEpisodePlan) -> Self {
        Self {
            book: series.title.clone(),
            chapter: (episode.kind == "chapter").then_some(episode.number),
        }
    }

    pub fn label(&self) -> String {
        match self.chapter {
            Some(n) => format!("Chapter {n}"),
            None => "Preface and Intro".into(),
        }
    }

    // Update the previous generated defaults, leaving custom episode names intact.
    pub fn title(&self, topic: &str) -> String {
        match self.chapter {
            Some(n) => topic
                .strip_prefix(&format!("Chapter {n} — "))
                .map(|name| format!("Chapter {n}: {name}"))
                .unwrap_or_else(|| topic.to_owned()),
            None if topic
                == format!("Introducing {}: the preface and what to expect", self.book) =>
            {
                format!("{} | Preface and Intro", self.book)
            }
            None => topic.to_owned(),
        }
    }
}

fn intro_book(title: &str) -> Option<&str> {
    let (book, suffix) = title.split_once('|')?;
    suffix
        .trim()
        .eq_ignore_ascii_case("Preface and Intro")
        .then_some(book.trim())
}

fn titles(title: &str, reading: Option<&Reading>, points: &str, summary: &str) -> Vec<String> {
    let mut ideas = vec![title.to_owned()];
    if title.contains('|') {
        return ideas;
    }
    let mut add = |detail: &str| {
        let idea = format!("{title} | {detail}");
        if !detail.is_empty()
            && !detail.contains('|')
            && !title.to_lowercase().contains(&detail.to_lowercase())
            && idea.chars().count() <= 140
            && !ideas.contains(&idea)
        {
            ideas.push(idea);
        }
    };
    if let Some(episode) = reading {
        add(&episode.book);
    } else if summary.to_lowercase().contains("preface")
        || points.to_lowercase().contains("preface")
    {
        add("Preface and Intro");
    }
    if let Some(first) = points.lines().next().filter(|s| s.chars().count() <= 55) {
        add(first.trim());
    }
    if reading.is_none() {
        add("Livestream");
    }
    ideas
}

pub fn package(project: &Project, topic: &str, reading: Option<&Reading>) -> ContentPackage {
    let title = match reading {
        Some(episode) => episode.title(topic),
        None => topic
            .strip_suffix('.')
            .filter(|s| !s.is_empty() && !s.ends_with('.'))
            .unwrap_or(topic)
            .to_owned(),
    };
    let brief = &project.brief;
    let points = brief.talking_points.trim();
    // Old projects stored a private book excerpt here instead of a public outline.
    let legacy = reading.is_some() && points.starts_with("Use the uploaded book as the source.");
    let points = if legacy { "" } else { points };
    let summary = brief.summary.trim();
    let intro = match reading {
        Some(episode) if episode.chapter.is_none() => Some(episode.book.as_str()),
        _ => intro_book(&title),
    };
    let description = if !summary.is_empty()
        && !(legacy && summary.contains("livestream in the reading series for"))
    {
        summary.to_owned()
    } else if let Some(book) = intro {
        format!("I’m starting {book}. I’ll introduce the book and read the preface.")
    } else if let Some(Reading {
        book,
        chapter: Some(n),
    }) = reading
    {
        let mut text = format!("I’m reading Chapter {n} of {book}.");
        if !points.is_empty() {
            text.push('\n');
            for section in points
                .lines()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .take(3)
            {
                text.push_str(&format!("\n• {section}"));
            }
        }
        text
    } else {
        title.clone()
    };
    let agenda = if !points.is_empty() {
        points.to_owned()
    } else if intro.is_some() {
        "Introduce the book\nRead the preface".to_owned()
    } else {
        title.clone()
    };
    let mut tags: Vec<_> = brief
        .keywords
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect();
    if tags.is_empty() || legacy {
        tags = match reading {
            Some(episode) => vec![episode.book.clone(), episode.label()],
            None => vec![title.clone()],
        };
    }
    ContentPackage {
        title_ideas: titles(&title, reading, points, summary),
        selected_title: title,
        description: crate::publishing::clean_description(&description),
        pinned_comment: String::new(),
        agenda_or_chapters: agenda,
        tags,
    }
}

pub fn concepts(topic: &str, reading: Option<&Reading>) -> Vec<ThumbnailConcept> {
    let title = reading
        .map(|r| r.title(topic))
        .unwrap_or_else(|| topic.to_owned());
    let label = match reading {
        Some(episode) => episode.label().to_uppercase(),
        None if intro_book(topic).is_some() => "PREFACE AND INTRO".into(),
        None => short_label(topic.split('|').next().unwrap_or(topic)),
    };
    let subject = match reading {
        Some(episode) if episode.chapter.is_some() => format!("{} · {title}", episode.book),
        _ => title,
    };
    [
        ("Title card", "Set the title flush left with a thin rule below it.", "Solid charcoal", "Warm white type with a lime accent"),
        ("Notebook", "Place a handwritten heading at the top of an open notebook, seen from above.", "A lightly grained desk", "Soft daylight and blue ink"),
        ("Index tab", "Set the label in a colored tab on the left and the subject on the right.", "Cream paper", "Dark navy type with an amber tab"),
    ].into_iter().map(|(name, composition, background, color)| ThumbnailConcept {
        id: Uuid::new_v4().to_string(),
        name: name.into(),
        core_visual_idea: format!("{name} for {subject}"),
        main_subject: subject.clone(),
        composition: composition.into(),
        background: background.into(),
        lighting_color: color.into(),
        suggested_text: label.clone(),
        promise: "The label identifies this session at a glance. Use the same layout for later streams.".into(),
        generation_prompt: format!("16:9 livestream thumbnail for {subject}. {composition} {background}. {color}. Use the exact label “{label}”. Keep the type legible at small sizes."),
        created_at: timestamp(),
    }).collect()
}
