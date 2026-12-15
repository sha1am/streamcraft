// Keep online lookups independent of the uploaded file, prompt and artwork.
// Only a validated ISBN or bibliographic title and author leave Streamcraft.
use crate::models::BookSeries;
use regex::Regex;
use reqwest::{blocking::Client, redirect::Policy};
use serde::Deserialize;
use std::{
    collections::HashMap,
    io::Read,
    sync::{LazyLock, Mutex},
    time::{Duration, Instant},
};

fn valid_isbn(s: &str) -> bool {
    let sum = |chars: &str, weights: &[u32]| {
        chars
            .chars()
            .zip(weights)
            .map(|(c, w)| c.to_digit(10).unwrap_or(10) * w)
            .sum::<u32>()
    };
    match s.len() {
        13 if s.starts_with("978") || s.starts_with("979") => {
            s.bytes().all(|c| c.is_ascii_digit())
                && sum(s, &[1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1]) % 10 == 0
        }
        10 => {
            s.bytes().take(9).all(|c| c.is_ascii_digit())
                && s.ends_with(|c: char| c.is_ascii_digit() || c == 'X')
                && sum(s, &[10, 9, 8, 7, 6, 5, 4, 3, 2, 1]) % 11 == 0
        }
        _ => false,
    }
}

pub fn isbn(text: &str) -> Option<String> {
    static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(?:^|[^0-9])((?:97[89][- ]?)?(?:[0-9][- ]?){9}[0-9x])(?:[^0-9]|$)")
            .unwrap()
    });
    NUMBER
        .captures_iter(text)
        .map(|m| m[1].replace(['-', ' '], "").to_ascii_uppercase())
        .find(|number| valid_isbn(number))
}

#[derive(Deserialize)]
struct Edition {
    covers: Vec<i64>,
}

fn edition_cover(metadata: &[u8]) -> Option<u64> {
    let edition: Edition = serde_json::from_slice(metadata).ok()?;
    edition
        .covers
        .into_iter()
        .find(|id| *id > 0)
        .map(|id| id as u64)
}

#[derive(Deserialize)]
struct Results {
    docs: Vec<Book>,
}
#[derive(Deserialize)]
struct Book {
    title: String,
    subtitle: Option<String>,
    #[serde(default)]
    author_name: Vec<String>,
    cover_i: Option<u64>,
}

fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || matches!(c, '+' | '#'))
        .flat_map(char::to_lowercase)
        .collect()
}

fn match_cover(results: Results, title: &str, author: &str) -> Option<u64> {
    let title = normalize(title);
    let author = normalize(author);
    let mut matches = results.docs.into_iter().filter(|doc| {
        let name = normalize(&doc.title);
        (name == title || name + &normalize(doc.subtitle.as_deref().unwrap_or_default()) == title)
            && (author.is_empty() || doc.author_name.iter().any(|s| normalize(s) == author))
    });
    let first = matches.next()?;
    // Ambiguous works are a poor substitute for the user's own cover.
    if matches.next().is_some() {
        return None;
    }
    first.cover_i.filter(|id| *id > 0)
}

fn read(response: reqwest::blocking::Response, max: u64) -> Option<Vec<u8>> {
    if !response.status().is_success() || response.content_length().is_some_and(|len| len > max) {
        return None;
    }
    let mut bytes = Vec::new();
    response.take(max + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() <= max as usize).then_some(bytes)
}

#[derive(Clone, Hash, PartialEq, Eq)]
enum Lookup {
    Isbn(String),
    Work(String, String),
}

impl Lookup {
    fn for_book(book: &BookSeries) -> Option<Self> {
        if !matches!(book.source_format.as_str(), "PDF" | "EPUB") {
            return None;
        }
        if let Some(number) = book
            .isbn
            .clone()
            .filter(|n| valid_isbn(n))
            .or_else(|| isbn(&book.source_filename))
        {
            return Some(Self::Isbn(number));
        }
        let title = book.title.trim();
        if title.is_empty()
            || title == "Untitled book"
            || title.len() > 480
            || book.author.len() > 480
        {
            return None;
        }
        Some(Self::Work(title.into(), book.author.trim().into()))
    }

    fn fetch(&self) -> Option<Vec<u8>> {
        let client = Client::builder()
            .user_agent("Streamcraft/1.0 (+https://github.com/sha1am/streamcraft)")
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(7))
            .https_only(true)
            .redirect(Policy::custom(|attempt| {
                let host = attempt.url().host_str().unwrap_or_default();
                if attempt.previous().len() < 5
                    && (matches!(
                        host,
                        "covers.openlibrary.org" | "openlibrary.org" | "archive.org"
                    ) || host.ends_with(".archive.org"))
                {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .build()
            .ok()?;
        let key = match self {
            Self::Isbn(n) => {
                // The covers ISBN shortcut can point to an outdated back scan.
                // Resolve the edition record's current front cover instead.
                let response = client
                    .get(format!("https://openlibrary.org/isbn/{n}.json"))
                    .timeout(Duration::from_secs(5))
                    .send()
                    .ok()?;
                edition_cover(&read(response, 256 * 1024)?)?
            }
            Self::Work(title, author) => {
                let query = format!("{title} {author}");
                let response = client
                    .get("https://openlibrary.org/search.json")
                    .query(&[
                        ("q", query.trim()),
                        ("fields", "title,subtitle,author_name,cover_i"),
                        ("limit", "8"),
                    ])
                    .timeout(Duration::from_secs(4))
                    .send()
                    .ok()?;
                let results = serde_json::from_slice(&read(response, 128 * 1024)?).ok()?;
                match_cover(results, title, author)?
            }
        };
        let image = client
            .get(format!(
                "https://covers.openlibrary.org/b/id/{key}-L.jpg?default=false"
            ))
            .send()
            .ok()?;
        let bytes = read(image, 3 * 1024 * 1024)?;
        (bytes.len() > 2048 && bytes.starts_with(b"\xff\xd8\xff") && bytes.ends_with(b"\xff\xd9"))
            .then_some(bytes)
    }
}

struct Cached {
    until: Instant,
    bytes: Option<Vec<u8>>,
}
static CACHE: LazyLock<Mutex<HashMap<Lookup, Cached>>> = LazyLock::new(Default::default);

pub fn online(book: &BookSeries) -> Option<Vec<u8>> {
    let key = Lookup::for_book(book)?;
    if let Some(hit) = CACHE.lock().ok()?.get(&key)
        && hit.until > Instant::now()
    {
        return hit.bytes.clone();
    }
    // No lock held during network I/O. Cache misses briefly for other chapters.
    let bytes = key.fetch();
    let mut cache = CACHE.lock().ok()?;
    cache.retain(|_, item| item.until > Instant::now());
    if cache.len() >= 16
        && let Some(oldest) = cache
            .iter()
            .min_by_key(|(_, v)| v.until)
            .map(|(k, _)| k.clone())
    {
        cache.remove(&oldest);
    }
    let ttl = if bytes.is_some() { 86400 } else { 300 };
    cache.insert(
        key,
        Cached {
            until: Instant::now() + Duration::from_secs(ttl),
            bytes: bytes.clone(),
        },
    );
    bytes
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn uses_the_edition_front_cover_and_ignores_placeholders() {
        assert_eq!(
            edition_cover(br#"{"covers":[15200460,9888903]}"#),
            Some(15200460)
        );
        assert_eq!(edition_cover(br#"{"covers":[-1,0]}"#), None);
        assert_eq!(edition_cover(br#"{}"#), None);
    }
    #[test]
    fn detects_checksummed_isbns_in_metadata_or_legacy_filenames() {
        assert_eq!(
            isbn("c-programming-9780393979503-2007049425_compress.pdf").as_deref(),
            Some("9780393979503")
        );
        assert_eq!(
            isbn("ISBN-13: 978-0-393-97950-3").as_deref(),
            Some("9780393979503")
        );
        assert_eq!(
            isbn("urn:isbn:0-8044-2957-x").as_deref(),
            Some("080442957X")
        );
        assert_eq!(isbn("ISBN 9780393979504"), None);
    }
    #[test]
    fn requires_a_unique_title_and_matching_author() {
        let found = || {
            serde_json::from_str(r#"{"docs":[
            {"title":"C programming","subtitle":"A modern approach","author_name":["K. N. King"],"cover_i":42},
            {"title":"C Programming: A Modern Approach","author_name":["Other"],"cover_i":43}
        ]}"#).unwrap()
        };
        let title = "C Programming: A Modern Approach";
        assert_eq!(match_cover(found(), title, "KN King"), Some(42));
        assert_eq!(match_cover(found(), title, ""), None);
        assert_eq!(match_cover(found(), title, "Someone else"), None);
        assert_eq!(match_cover(found(), "C++ Basics", "KN King"), None);
    }
}
