use epub_parser::Epub;
use regex::Regex;
use std::io::{Cursor, Read, Write};
use std::process::{Command, Stdio};
use zip::ZipArchive;

const MAX_ZIP_ENTRIES: usize = 4_000;
const MAX_UNCOMPRESSED_BYTES: u64 = 100 * 1024 * 1024;

pub struct ParsedBook {
    pub title: String,
    pub author: String,
    pub source_format: &'static str,
    pub intro_excerpt: String,
    pub chapters: Vec<DetectedChapter>,
}

pub struct DetectedChapter {
    pub number: u32,
    pub title: String,
    pub context_excerpt: String,
}

pub fn parse_book(bytes: &[u8], filename: &str, extension: &str) -> Result<ParsedBook, String> {
    let (title, author, pages, toc, source_format) = match extension {
        "pdf" => {
            if !bytes.starts_with(b"%PDF-") {
                return Err("This file does not have a valid PDF header.".into());
            }
            let pages = extract_pdf_pages(bytes)?;
            (String::new(), String::new(), pages, Vec::new(), "PDF")
        }
        "epub" => {
            validate_epub_archive(bytes)?;
            let epub = Epub::parse_from_buffer(bytes).map_err(|_| {
                "Could not read this EPUB. Check that the file is a valid, unprotected EPUB."
                    .to_owned()
            })?;
            let toc = flatten_toc(&epub.toc);
            let pages = epub
                .pages
                .into_iter()
                .map(|page| page.content)
                .collect::<Vec<_>>();
            (
                epub.metadata.title.unwrap_or_default(),
                epub.metadata.author.unwrap_or_default(),
                pages,
                toc,
                "EPUB",
            )
        }
        _ => return Err("Upload a PDF or EPUB book.".into()),
    };

    let title = nonempty(title)
        .or_else(|| title_from_front_matter(&pages))
        .unwrap_or_else(|| title_from_filename(filename));
    let text = pages.join("\n\n");
    if text.trim().len() < 80 {
        return Err("This book has too little extractable text. Scanned PDFs need OCR before Streamcraft can detect chapters.".into());
    }

    let toc = if source_format == "PDF" && toc.is_empty() {
        detect_pdf_toc(&pages)
    } else {
        toc
    };
    let chapters = detect_chapters(&pages, &toc);
    if chapters.is_empty() {
        return Err("The book text was read, but no chapter headings were detected. Try a text-based PDF/EPUB with a table of contents.".into());
    }
    let intro_excerpt = excerpt(&text, 0, 900);

    Ok(ParsedBook {
        title,
        author: nonempty(author).unwrap_or_default(),
        source_format,
        intro_excerpt,
        chapters,
    })
}

fn extract_pdf_pages(bytes: &[u8]) -> Result<Vec<String>, String> {
    if let Some(pages) = extract_pdf_pages_with_poppler(bytes)? {
        return Ok(pages);
    }

    std::panic::catch_unwind(|| pdf_extract::extract_text_from_mem_by_pages(bytes))
        .map_err(|_| {
            "This PDF uses a font or encoding Streamcraft could not read. Try exporting it as a text-based PDF and upload it again.".to_owned()
        })?
        .map(|pages| pages.into_iter().collect())
        .map_err(|_| {
            "Could not read text from this PDF. It may be damaged or password protected.".to_owned()
        })
}

fn extract_pdf_pages_with_poppler(bytes: &[u8]) -> Result<Option<Vec<String>>, String> {
    let mut child = match Command::new("pdftotext")
        .args(["-enc", "UTF-8", "-layout", "-", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => {
            return Err(
                "Could not start PDF text extraction. Try uploading the PDF again.".to_owned(),
            );
        }
    };

    let mut stdin = child.stdin.take().ok_or_else(|| {
        "Could not read text from this PDF. It may be damaged or password protected.".to_owned()
    })?;
    let input = bytes.to_vec();
    let writer = std::thread::Builder::new()
        .name("streamcraft-pdf-input".into())
        .spawn(move || stdin.write_all(&input))
        .map_err(|_| "Could not process this PDF. Try uploading it again.".to_owned())?;
    let output = child.wait_with_output().map_err(|_| {
        "Could not read text from this PDF. It may be damaged or password protected.".to_owned()
    });
    let input_result = writer
        .join()
        .map_err(|_| "Could not process this PDF. Try uploading it again.".to_owned())?;
    let output = output?;

    if !output.status.success() || input_result.is_err() {
        return Err(
            "Could not read text from this PDF. It may be damaged or password protected."
                .to_owned(),
        );
    }

    let text = String::from_utf8_lossy(&output.stdout);
    Ok(Some(text.split('\u{c}').map(str::to_owned).collect()))
}

fn validate_epub_archive(bytes: &[u8]) -> Result<(), String> {
    if !bytes.starts_with(b"PK\x03\x04") {
        return Err("This file does not have a valid EPUB/ZIP header.".into());
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes))
        .map_err(|_| "This EPUB archive is damaged or invalid.".to_owned())?;
    if archive.len() > MAX_ZIP_ENTRIES {
        return Err("This EPUB contains too many archive entries to process safely.".into());
    }
    let expanded_size = (0..archive.len())
        .try_fold(0_u64, |total, index| {
            archive
                .by_index(index)
                .map(|file| total.saturating_add(file.size()))
                .map_err(|_| ())
        })
        .map_err(|_| "This EPUB archive could not be inspected.".to_owned())?;
    if expanded_size > MAX_UNCOMPRESSED_BYTES {
        return Err("This EPUB expands beyond the 100 MB processing limit.".into());
    }
    let mut mimetype = String::new();
    let mut mimetype_file = archive
        .by_name("mimetype")
        .map_err(|_| "This ZIP file is missing the EPUB mimetype entry.".to_owned())?;
    mimetype_file
        .read_to_string(&mut mimetype)
        .map_err(|_| "This EPUB mimetype entry could not be read.".to_owned())?;
    if mimetype.trim() != "application/epub+zip" {
        return Err("This ZIP file is not marked as an EPUB book.".into());
    }
    Ok(())
}

fn flatten_toc(entries: &[epub_parser::TocEntry]) -> Vec<String> {
    fn visit(entries: &[epub_parser::TocEntry], output: &mut Vec<String>) {
        for entry in entries {
            let label = entry.label.trim();
            if !label.is_empty() {
                output.push(label.to_owned());
            }
            visit(&entry.children, output);
        }
    }
    let mut output = Vec::new();
    visit(entries, &mut output);
    output
}

fn detect_chapters(pages: &[String], toc: &[String]) -> Vec<DetectedChapter> {
    let chapter_heading = Regex::new(
        r"(?i)^\s*(?:chapter|chap\.)\s+([0-9]{1,2}|[ivxlcdm]+)\s*[:.\-—]?\s*(.{3,120}?)\s*$",
    )
    .expect("static chapter heading regex");
    let chapter_number_only =
        Regex::new(r"(?i)^\s*(?:chapter|chap\.)\s+([0-9]{1,2}|[ivxlcdm]+)\s*$")
            .expect("static chapter number regex");
    let numbered_heading = Regex::new(r"^\s*([0-9]{1,2})[.)]\s+(.{3,120}?)\s*$")
        .expect("static numbered heading regex");
    let body_numbered_heading =
        Regex::new(r"^\s*([0-9]{1,2})[.)]\s+([A-Z][A-Z0-9 &'’(),:/—-]{2,120})\s*$")
            .expect("static uppercase chapter heading regex");
    let mut candidates: Vec<(u32, String, Option<usize>)> = Vec::new();

    for label in toc {
        if let Some((number, title)) = parse_heading(label, &chapter_heading, &numbered_heading) {
            candidates.push((number, title, None));
        }
    }
    for (page_index, page) in pages.iter().enumerate() {
        let lines = page
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>();
        for (line_index, line) in lines
            .iter()
            .enumerate()
            .filter(|(_, line)| !line.is_empty())
        {
            if let Some((number, title)) =
                parse_heading(line, &chapter_heading, &body_numbered_heading)
            {
                candidates.push((number, title, Some(page_index)));
            } else if let Some(captures) = chapter_number_only.captures(line) {
                let number = parse_number(captures.get(1).expect("capture exists").as_str());
                let title = lines
                    .iter()
                    .skip(line_index + 1)
                    .map(|next| next.trim())
                    .find(|next| !next.is_empty() && next.chars().count() <= 120);
                if let (Some(number), Some(title)) = (number, title) {
                    candidates.push((number, title.to_owned(), Some(page_index)));
                }
            }
        }
    }

    // Use the first useful heading for each chapter number. TOC entries normally
    // appear before body headings, which also gives concise chapter labels.
    let mut by_number = std::collections::BTreeMap::new();
    for (number, title, page) in candidates {
        if number == 0 || title.len() < 3 || is_front_matter(&title) {
            continue;
        }
        let entry = by_number.entry(number).or_insert((title, None));
        if entry.1.is_none() && page.is_some() {
            entry.1 = page;
        }
    }

    by_number
        .into_iter()
        .take(80)
        .map(|(number, (title, page_index))| {
            let needle = title
                .split_whitespace()
                .take(5)
                .collect::<Vec<_>>()
                .join(" ");
            let context_excerpt = if let Some(index) = page_index {
                let page = pages.get(index).map(String::as_str).unwrap_or("");
                let start = find_case_insensitive(page, &needle).unwrap_or(0);
                excerpt(page, start, 900)
            } else {
                title.clone()
            };
            DetectedChapter {
                number,
                title,
                context_excerpt,
            }
        })
        .collect()
}

fn detect_pdf_toc(pages: &[String]) -> Vec<String> {
    let contents_page = pages.iter().take(40).position(|page| {
        page.lines().any(|line| {
            matches!(
                line.trim().to_ascii_lowercase().as_str(),
                "contents" | "table of contents"
            )
        })
    });
    let Some(contents_page) = contents_page else {
        return Vec::new();
    };

    let chapter_number = Regex::new(r"(?i)^\s*(?:chapter\s+)?([0-9]{1,2})[.)]?\s*$")
        .expect("static table of contents chapter number regex");
    let page_number = Regex::new(r"(?i)^(?:[0-9]{1,3}|[ivxlcdm]{1,8})$")
        .expect("static table of contents page number regex");
    let inline_entry =
        Regex::new(r"(?i)^\s*([0-9]{1,2})[.)]?\s+(.{3,120}?)\s{2,}([0-9]{1,3}|[ivxlcdm]{1,8})\s*$")
            .expect("static inline table of contents regex");

    let mut entries = Vec::new();
    let mut saw_entries = false;
    let mut empty_pages = 0;
    for page in pages.iter().skip(contents_page).take(32) {
        let lines = page.lines().map(str::trim).collect::<Vec<_>>();
        let mut page_entries = Vec::new();

        for (index, line) in lines.iter().enumerate() {
            if let Some(captures) = inline_entry.captures(line) {
                let number = captures
                    .get(1)
                    .and_then(|value| value.as_str().parse().ok());
                let title = captures.get(2).map(|value| value.as_str().trim());
                if let (Some(number), Some(title)) = (number, title) {
                    if number > 0 && usable_toc_title(title) {
                        page_entries.push((number, title.to_owned()));
                    }
                }
            }

            let Some(number) = chapter_number
                .captures(line)
                .and_then(|captures| captures.get(1))
                .and_then(|value| value.as_str().parse::<u32>().ok())
            else {
                continue;
            };
            let Some(title) = lines.get(index + 1).copied() else {
                continue;
            };
            let Some(next_line) = lines.get(index + 2).copied() else {
                continue;
            };
            if number > 0 && page_number.is_match(next_line) && usable_toc_title(title) {
                page_entries.push((number, title.to_owned()));
            }
        }

        if page_entries.is_empty() {
            if saw_entries {
                empty_pages += 1;
                if empty_pages >= 2 {
                    break;
                }
            }
            continue;
        }
        saw_entries = true;
        empty_pages = 0;
        entries.extend(page_entries);
    }

    let mut by_number = std::collections::BTreeMap::new();
    for (number, title) in entries {
        by_number.entry(number).or_insert(title);
    }
    by_number
        .into_iter()
        .map(|(number, title)| format!("{number}. {title}"))
        .collect()
}

fn usable_toc_title(title: &str) -> bool {
    let title = title.trim();
    (3..=120).contains(&title.chars().count())
        && !title.chars().all(|character| {
            character.is_ascii_digit() || character.is_whitespace() || character == '.'
        })
        && !is_front_matter(title)
}

fn find_case_insensitive(text: &str, needle: &str) -> Option<usize> {
    if needle.is_empty() || needle.len() > text.len() {
        return None;
    }
    text.as_bytes()
        .windows(needle.len())
        .position(|window| window.eq_ignore_ascii_case(needle.as_bytes()))
}

fn parse_heading(
    line: &str,
    chapter_heading: &Regex,
    numbered_heading: &Regex,
) -> Option<(u32, String)> {
    if let Some(captures) = chapter_heading.captures(line) {
        let number = parse_number(captures.get(1)?.as_str())?;
        let title = captures
            .get(2)?
            .as_str()
            .trim()
            .trim_matches(['.', ':', '—', '-'])
            .to_owned();
        let title = strip_trailing_page_number(title);
        let title = if title.is_empty() {
            format!("Chapter {number}")
        } else {
            title
        };
        return Some((number, title));
    }
    if let Some(captures) = numbered_heading.captures(line) {
        let title = strip_trailing_page_number(captures.get(2)?.as_str().trim().to_owned());
        return Some((captures.get(1)?.as_str().parse().ok()?, title));
    }
    None
}

fn strip_trailing_page_number(title: String) -> String {
    let mut words = title.split_whitespace().collect::<Vec<_>>();
    if words.len() > 1
        && words
            .last()
            .is_some_and(|word| word.chars().all(|character| character.is_ascii_digit()))
    {
        words.pop();
    }
    words.join(" ")
}

fn parse_number(value: &str) -> Option<u32> {
    if let Ok(number) = value.parse() {
        return Some(number);
    }
    match value.to_ascii_uppercase().as_str() {
        "I" => Some(1),
        "II" => Some(2),
        "III" => Some(3),
        "IV" => Some(4),
        "V" => Some(5),
        "VI" => Some(6),
        "VII" => Some(7),
        "VIII" => Some(8),
        "IX" => Some(9),
        "X" => Some(10),
        "XI" => Some(11),
        "XII" => Some(12),
        _ => None,
    }
}

fn is_front_matter(title: &str) -> bool {
    let normalized = title.to_ascii_lowercase();
    [
        "contents",
        "table of contents",
        "preface",
        "foreword",
        "acknowledgments",
        "index",
        "appendix",
    ]
    .iter()
    .any(|word| normalized.contains(word))
}

fn excerpt(text: &str, start: usize, max_chars: usize) -> String {
    let start = start.min(text.len());
    let start = (start..)
        .find(|index| text.is_char_boundary(*index))
        .unwrap_or(start);
    let end = (start..text.len())
        .filter(|index| text.is_char_boundary(*index))
        .nth(max_chars)
        .unwrap_or(text.len());
    let clean = text[start..end]
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    clean.trim().to_owned()
}

fn nonempty(value: String) -> Option<String> {
    let value = value.trim().to_owned();
    (!value.is_empty()).then_some(value)
}

fn title_from_filename(filename: &str) -> String {
    let stem = filename.rsplit(['/', '\\']).next().unwrap_or(filename);
    let stem = stem.rsplit_once('.').map(|(name, _)| name).unwrap_or(stem);
    let title = stem.replace(['_', '-'], " ").trim().to_owned();
    if title.is_empty() {
        "Untitled book".into()
    } else {
        title
    }
}

fn title_from_front_matter(pages: &[String]) -> Option<String> {
    pages.iter().take(5).find_map(|page| {
        page.lines().map(str::trim).find_map(|line| {
            let candidate = line.split_whitespace().collect::<Vec<_>>().join(" ");
            let lower = candidate.to_ascii_lowercase();
            let word_count = candidate.split_whitespace().count();
            let looks_like_front_matter = [
                "copyright",
                "isbn",
                "edition",
                "covers both",
                "publisher",
                "www.",
                "http",
                "all rights reserved",
                "published by",
                "printed in",
                "library of congress",
                "steve kochan",
            ]
            .iter()
            .any(|phrase| lower.contains(phrase));
            if (6..=100).contains(&candidate.chars().count())
                && word_count <= 12
                && !looks_like_front_matter
                && !candidate
                    .chars()
                    .all(|character| character.is_ascii_digit() || character.is_whitespace())
            {
                Some(candidate)
            } else {
                None
            }
        })
    })
}
