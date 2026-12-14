use crate::{
    book_ingest::{DetectedChapter, ParsedBook},
    limit_chars,
    models::{BookEpisodePlan, BookSeries, Project},
};
use regex::Regex;
use uuid::Uuid;

pub fn notes(text: &str, filename: &str) -> Result<ParsedBook, String> {
    let text = text.trim();
    if text.is_empty() || text.len() > 200_000 || text.contains('\0') {
        return Err("Choose UTF-8 notes with up to 200 KB of text.".into());
    }
    let mut title = filename
        .rsplit_once('.')
        .map(|x| x.0)
        .unwrap_or(filename)
        .replace(['_', '-'], " ");
    let mut blocks: Vec<(String, Vec<String>)> = Vec::new();
    let mut words = 0;
    let mut lines = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .peekable();
    if let Some(t) = lines.peek().and_then(|l| l.strip_prefix("# "))
        && text.contains("\n## ")
    {
        title = t.to_string();
        lines.next();
    }
    let headings = Regex::new(
        r"(?i)^(?:#{1,5}\s+|(?:chapter|section|lesson)\s+\d+\s*[:.-]?\s*|\d+[.)]\s+)(.+)",
    )
    .unwrap();
    for line in lines {
        let heading = headings.captures(line).map(|c| c[1].trim().to_owned());
        if blocks.is_empty() || heading.is_some() || words >= 900 {
            let name = heading.clone().unwrap_or_else(|| {
                line.split_whitespace()
                    .take(9)
                    .collect::<Vec<_>>()
                    .join(" ")
            });
            blocks.push((limit_chars(&name, 90), Vec::new()));
            words = 0;
        }
        if heading.is_none() {
            words += line.split_whitespace().count();
            blocks.last_mut().unwrap().1.push(line.to_string());
        }
    }
    let chapters = blocks
        .into_iter()
        .enumerate()
        .map(|(i, (title, body))| DetectedChapter {
            number: i as u32 + 1,
            title,
            context_excerpt: limit_chars(&body.join(" "), 600),
            sections: body
                .iter()
                .take(3)
                .map(|line| limit_chars(line, 105))
                .collect(),
        })
        .collect();
    Ok(ParsedBook {
        title,
        author: String::new(),
        source_format: "Text".into(),
        intro_excerpt: String::new(),
        chapters,
    })
}

fn quantity(text: &str, pattern: &str) -> Option<usize> {
    let re = Regex::new(&format!(
        r"\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+{pattern}\b"
    ))
    .unwrap();
    let capture = re.captures(text)?;
    let raw = &capture[1];
    raw.parse().ok().or_else(|| {
        [
            "", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
            "eleven", "twelve",
        ]
        .iter()
        .position(|s| *s == raw)
    })
}

pub fn arrange(series: &mut BookSeries, prompt: &str) -> Result<(), String> {
    let text = prompt.to_lowercase();
    let notes = series.source_format == "Text";
    let skip = Regex::new(
        r"(no|without|skip|omit|exclude|drop)\s+(?:a |the |an |separate )?(?:preface|intro)|start (?:at|with|from) chapter 1\b",
    ).unwrap().is_match(&text);
    let normalized = Regex::new(
        r"\b(?:one|1)\s+(?:video|episode|livestream|stream)\s+(?:(?:per|for (?:each|every))\s+(?:chapter|section|topic)|for (?:the )?(?:intro(?:duction)?|preface))\b",
    ).unwrap().replace_all(&text, "");
    let total = quantity(
        &normalized,
        r"(?:videos?|episodes?|livestreams?|streams?|parts?)",
    );
    let size = quantity(
        &text,
        r"(?:chapters?|sections?|topics?)\s+(?:per|each|a|in (?:one|each))",
    );
    let mut intro = !skip && (!notes || text.contains("intro") || text.contains("preface"));
    if total == Some(1) {
        intro = false;
    }
    let chapters = &series.episodes[1..];
    let n = chapters.len();
    if n == 0 || total == Some(0) || size == Some(0) {
        return Err("Provide at least one section and a positive video count.".into());
    }
    let count = if let Some(t) = total {
        t - usize::from(intro)
    } else if let Some(s) = size {
        n.div_ceil(s)
    } else {
        n.min(80 - usize::from(intro))
    };
    if count == 0 || count > n || count + usize::from(intro) > 80 {
        return Err(format!(
            "Found {n} sections. Choose up to {} videos including any introduction.",
            (n + usize::from(intro)).min(80)
        ));
    }
    let mut output = Vec::new();
    if intro {
        let mut first = series.episodes[0].clone();
        if notes {
            first.title = limit_chars(&format!("{} | Introduction", series.title), 140);
        }
        output.push(first);
    }
    let boundary = |i: usize| match (total, size) {
        (None, Some(k)) => i.saturating_mul(k).min(n),
        _ => i * n / count,
    };
    for i in 0..count {
        let group = &chapters[boundary(i)..boundary(i + 1)];
        let start = &group[0];
        let last = group.last().unwrap();
        let mut ep = start.clone();
        let labels = group
            .iter()
            .map(|part| {
                part.title
                    .split_once(": ")
                    .map(|x| x.1)
                    .unwrap_or(&part.title)
            })
            .collect::<Vec<_>>();
        if group.len() > 1 || notes {
            let range = if notes {
                format!("Part {}", i + 1)
            } else {
                format!("Chapters {}–{}", start.number, last.number)
            };
            let topics = if labels.len() > 2 {
                format!("{} to {}", labels[0], labels.last().unwrap())
            } else {
                labels.join(" and ")
            };
            ep.title = limit_chars(&format!("{range}: {topics}"), 140);
            ep.sections = if group.len() > 1 {
                labels.iter().map(|v| v.to_string()).collect()
            } else {
                start.sections.clone()
            };
            ep.id = Uuid::new_v4().to_string();
        }
        if (text.contains("book title")
            || text.contains("book name")
            || text.contains("include the title"))
            && !text.contains("no book")
            && !text.contains("without the book")
        {
            let full = format!("{} | {}", ep.title, series.title);
            if full.chars().count() <= 140 {
                ep.title = full;
            }
        }
        output.push(ep);
    }
    series.prompt = prompt.to_string();
    series.episodes = output;
    Ok(())
}

pub fn customize(project: &mut Project, series: &BookSeries, episode: &BookEpisodePlan) {
    let prompt = series.prompt.to_lowercase();
    let concise = ["short", "brief", "concise", "simple", "one sentence"]
        .iter()
        .any(|w| prompt.contains(w));
    let mut description = project.content.description.clone();
    if episode.kind == "intro" && series.source_format != "Text" && concise {
        description = format!("I’m introducing {} and reading the preface.", series.title);
    } else if episode.kind == "intro" && series.source_format == "Text" {
        description = format!(
            "I’m introducing {} and the topics I’ll work through.",
            series.title
        );
    } else if episode.kind == "chapter" {
        let title = episode.title.split('|').next().unwrap_or_default().trim();
        description = format!("I’m working through {title} in {}.", series.title);
        if !concise && !episode.sections.is_empty() {
            description.push('\n');
            for section in episode.sections.iter().take(5) {
                description.push_str(&format!("\n• {section}"));
            }
        }
        if prompt.contains("example") && !prompt.contains("no examples") {
            description.push_str("\nI’ll try the examples as I go.");
        }
        if prompt.contains("exercise") && !prompt.contains("no exercises") {
            description.push_str("\nI’ll work through the exercises too.");
        }
    }
    project.content.description = description;
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plan() -> BookSeries {
        crate::plan_series(
            notes(
                "# Rust\n## Ownership\nBorrowing\n## Lifetimes\n## Traits\n## Generics",
                "rust.md",
            )
            .unwrap(),
            "rust.md".into(),
            String::new(),
        )
    }
    #[test]
    fn notes_have_no_preface_by_default() {
        let mut s = plan();
        arrange(&mut s, "two sections per video").unwrap();
        assert_eq!(s.episodes.len(), 2);
        assert_eq!(s.episodes[1].title, "Part 2: Traits and Generics");
    }
    #[test]
    fn one_video_per_chapter_is_not_a_single_video_request() {
        let mut s = plan();
        s.source_format = "PDF".into();
        arrange(
            &mut s,
            "One video for the preface, then one video per chapter",
        )
        .unwrap();
        assert_eq!(s.episodes.len(), 5);
        assert_eq!(s.episodes[0].kind, "intro");
        assert_eq!(s.episodes[4].title, "Chapter 4: Generics");
    }
    #[test]
    fn respects_count_and_preserves_coverage() {
        let mut s = plan();
        s.source_format = "PDF".into();
        arrange(&mut s, "Make three videos with an intro").unwrap();
        assert_eq!(s.episodes.len(), 3);
        assert_eq!(s.episodes[0].kind, "intro");
        assert_eq!(s.episodes[2].title, "Chapters 3–4: Traits and Generics");
        let mut s = plan();
        s.source_format = "PDF".into();
        arrange(&mut s, "skip the intro, two chapters per video").unwrap();
        assert_eq!(s.episodes.len(), 2);
        assert!(arrange(&mut plan(), "20 videos").is_err());
    }
}
