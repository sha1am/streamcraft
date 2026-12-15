// Episode identity comes from the parent and its ordered links. The editable
// topic lives in brief.topic. Never parse a formatted YouTube title to render it.
use crate::{ApiError, AppState, models::Project, repo_error};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Video {
    pub playlist_title: String,
    pub number: usize,
    pub automatic_description: bool,
    pub author: String,
    pub instructions: String,
}

pub fn title(playlist: &str, number: usize, topic: &str) -> String {
    format!("{playlist} | {number:02} – {topic}")
}

fn tag(text: &str) -> String {
    text.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .take(4)
        .map(|word| {
            let mut chars = word.chars();
            let mut out = chars.next().unwrap().to_uppercase().to_string();
            out.push_str(chars.as_str());
            out
        })
        .collect::<String>()
        .chars()
        .take(32)
        .collect()
}

pub fn hashtags(video: &Video, topic: &str) -> String {
    let mut tags = Vec::new();
    let mut add = |name: &str| {
        if !name.is_empty()
            && !tags.iter().any(|s: &String| s.eq_ignore_ascii_case(name))
            && tags.len() < 7
        {
            tags.push(name.to_owned());
        }
    };
    let subject = video.playlist_title.split(':').next().unwrap_or_default();
    add(&tag(subject));
    add(&tag(&video.author));
    let coding = subject.to_lowercase().contains("programming");
    if subject.eq_ignore_ascii_case("C Programming") {
        add("LearnC");
    }
    if !matches!(topic, "Preface & Introduction" | "Introduction") {
        add(&tag(topic.split_once(": ").map_or(topic, |(_, s)| s)));
    }
    if coding {
        for s in ["Programming", "ComputerScience", "CodingLive"] {
            add(s);
        }
    }
    for s in [
        "LearningInPublic",
        "Livestream",
        "LiveLearning",
        "StudyWithMe",
        "StudySession",
        "LearningJourney",
    ] {
        add(s);
    }
    tags.into_iter()
        .map(|s| format!("#{s}"))
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn description(video: &Video, topic: &str, context: &str) -> String {
    let playlist = &video.playlist_title;
    let by = if video.author.is_empty() {
        String::new()
    } else {
        format!(" by {}", video.author)
    };
    let mut body = if topic == "Preface & Introduction" {
        format!("I’m starting {playlist}{by}.\n\nI’ll introduce the book and read the preface.")
    } else if topic == "Introduction" {
        format!("I’ll introduce {playlist} and how I plan to work through it.")
    } else {
        format!("I’m working through {topic} in {playlist}.")
    };
    if !context.trim().is_empty() {
        body.push_str("\n\n");
        body.push_str(context.trim());
    } else if topic != "Preface & Introduction" {
        let prompt = video.instructions.to_lowercase();
        if prompt.contains("example") && !prompt.contains("no examples") {
            body.push_str(" I’ll try the examples as I go.");
        }
        if prompt.contains("exercise") && !prompt.contains("no exercises") {
            body.push_str(" I’ll work through the exercises.");
        }
    }
    format!("{body}\n\n{}", hashtags(video, topic))
}

pub fn render(p: &mut Project) {
    let Some(v) = &p.video else { return };
    if p.approved.is_some() {
        return;
    }
    let topic = &p.brief.topic;
    p.content.selected_title = title(&v.playlist_title, v.number, topic);
    p.content.title_ideas = vec![p.content.selected_title.clone()];
    if v.automatic_description {
        p.content.description = description(v, topic, &p.brief.summary);
    }
}

pub fn prepare(p: &mut Project, parent: &Project, number: usize) {
    if p.approved.is_some() || p.content_type != "Livestream" {
        return;
    }
    let book = parent.book_series.as_ref();
    let old = p.video.is_none();
    // Legacy episodes can have hand-edited copy. Upgrade only the known templates.
    let automatic = p.video.as_ref().map_or_else(
        || {
            let body = p.content.description.as_str();
            body.is_empty()
                || body == p.brief.topic
                || [
                    "I’m starting ",
                    "I’m reading Chapter ",
                    "I’m working through ",
                    "I’m introducing ",
                ]
                .iter()
                .any(|prefix| body.starts_with(prefix))
        },
        |v| v.automatic_description,
    );
    if old {
        if p.brief.topic.is_empty() {
            p.brief.topic = p.name.clone();
        }
        if !p.content.selected_title.trim().is_empty()
            && !p.content.title_ideas.contains(&p.content.selected_title)
            && p.content.selected_title != p.brief.topic
            && !p.content.selected_title.contains(" | ")
        {
            p.brief.topic = p.content.selected_title.clone();
        }
        let topic = &p.brief.topic;
        if book.is_some()
            && (topic.ends_with(" | Preface and Intro")
                || topic.ends_with(" | Preface & Introduction")
                || topic.starts_with("Introducing ")
                    && topic.ends_with(": the preface and what to expect"))
        {
            p.brief.topic = "Preface & Introduction".into();
        } else if book.is_some() && topic.ends_with(" | Introduction") {
            p.brief.topic = "Introduction".into();
        }
        if p.brief
            .talking_points
            .starts_with("Use the uploaded book as the source.")
            && p.brief
                .summary
                .contains("livestream in the reading series for")
        {
            p.brief.summary.clear();
        }
    }
    let mut author = book.map(|b| b.author.clone()).unwrap_or_default();
    if book.is_some_and(|b| b.title == "C Programming: A Modern Approach") && author.is_empty() {
        author = "K. N. King".into()
    }
    p.video = Some(Video {
        playlist_title: parent.name.clone(),
        number,
        author,
        automatic_description: automatic,
        instructions: book.map(|b| b.prompt.clone()).unwrap_or_default(),
    });
    p.name = p.brief.topic.clone();
    render(p);
}

// Compute positions once per list, including older playlists without video metadata.
pub fn hydrate(items: &mut [Project]) {
    for i in 0..items.len() {
        if items[i].book_series.is_none() && !items[i].is_playlist {
            continue;
        }
        let parent = items[i].clone();
        let mut children: Vec<_> = items
            .iter_mut()
            .filter(|p| p.series_parent_id.as_ref() == Some(&parent.id))
            .collect();
        children.sort_by_key(|p| {
            (
                order(&parent, p).unwrap_or(usize::MAX),
                p.created_at,
                p.id.clone(),
            )
        });
        // An approved image includes its number. Reserve that number even when
        // another draft is removed, so no two videos get the same identifier.
        let frozen: std::collections::HashSet<_> = children
            .iter()
            .enumerate()
            .filter(|(_, child)| child.approved.is_some())
            // Approvals saved before structured titles still occupy a playlist slot.
            .map(|(index, child)| child.video.as_ref().map_or(index + 1, |v| v.number))
            .collect();
        let mut next = 1;
        for child in children {
            if child.approved.is_some() {
                continue;
            }
            while frozen.contains(&next) {
                next += 1;
            }
            prepare(child, &parent, next);
            next += 1;
        }
    }
}
pub fn order(parent: &Project, p: &Project) -> Option<usize> {
    parent
        .book_series
        .as_ref()?
        .episodes
        .iter()
        .filter_map(|e| e.project_id.as_ref())
        .position(|id| id == &p.id)
}

pub fn hydrate_one(state: &AppState, p: &mut Project) -> Result<(), ApiError> {
    let Some(id) = &p.series_parent_id else {
        return Ok(());
    };
    if p.approved.is_some() || p.content_type != "Livestream" {
        return Ok(());
    }
    let Some(parent) = state.projects.get(id).map_err(repo_error)? else {
        return Ok(());
    };
    if let Some(index) = order(&parent, p)
        && parent
            .book_series
            .as_ref()
            .is_some_and(|s| s.episodes.iter().all(|e| e.project_id.is_some()))
    {
        prepare(p, &parent, index + 1);
        return Ok(());
    }
    let mut list = state.projects.list().map_err(repo_error)?;
    list.retain(|item| item.series_parent_id == p.series_parent_id && item.id != p.id);
    list.push(parent);
    list.push(p.clone());
    hydrate(&mut list);
    *p = list.pop().unwrap();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_approval_reserves_its_position_and_keeps_the_frozen_copy() {
        let playlist = Project {
            id: "playlist".into(),
            name: "C".into(),
            is_playlist: true,
            ..Default::default()
        };
        let child = |id: &str, topic: &str| Project {
            id: id.into(),
            name: topic.into(),
            content_type: "Livestream".into(),
            series_parent_id: Some(playlist.id.clone()),
            brief: crate::models::Brief {
                topic: topic.into(),
                ..Default::default()
            },
            ..Default::default()
        };
        let mut first = child("a", "C | Preface and Intro");
        first.content.selected_title = "C | 01 – Preface & Introduction".into();
        first.content.description = "My custom copy".into();
        first.approved = Some(crate::models::ApprovedVideo {
            id: "frozen".into(),
            filename: "original.png".into(),
            approved_at: 1,
        });
        let before = serde_json::to_value(&first).unwrap();
        let mut items = vec![
            child("b", "Chapter 1"),
            first,
            child("c", "Chapter 2"),
            playlist,
        ];
        hydrate(&mut items);
        assert_eq!(serde_json::to_value(&items[1]).unwrap(), before);
        assert_eq!(items[0].content.selected_title, "C | 02 – Chapter 1");
        assert_eq!(items[2].content.selected_title, "C | 03 – Chapter 2");
    }

    #[test]
    fn title_preserves_every_character_and_does_not_cap_numbers() {
        assert_eq!(
            title(
                "C Programming: A Modern Approach",
                1,
                "Preface & Introduction"
            ),
            "C Programming: A Modern Approach | 01 – Preface & Introduction"
        );
        assert_eq!(
            title("A | B", 2, "Chapter 1: ツ | α"),
            "A | B | 02 – Chapter 1: ツ | α"
        );
        assert_eq!(title("A", 100, "Z"), "A | 100 – Z");
        assert!(title(&"A".repeat(100), 99, "Z").chars().count() > 100);
    }
    #[test]
    fn copy_uses_context_and_separate_relevant_tags() {
        let v = Video {
            playlist_title: "C Programming: A Modern Approach".into(),
            number: 1,
            author: "K. N. King".into(),
            instructions: String::new(),
            automatic_description: true,
        };
        let result = description(&v, "Preface & Introduction", "I’ll read slowly.");
        assert!(result.contains("K. N. King."));
        assert!(result.ends_with("I’ll read slowly.\n\n#CProgramming #KNKing #LearnC #Programming #ComputerScience #CodingLive #LearningInPublic"));
    }
}
