use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, ImageAttachment};
use crate::db::get_user_settings;
use crate::skills::{compose_extractor_system_prompt, load_skill};
use anyhow::Context;
use base64::Engine;
use futures::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::process::Command;
use tokio::sync::Semaphore;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextbookChunkInput {
    pub chunk_index: usize,
    pub start_page: Option<i32>,
    pub end_page: Option<i32>,
    pub raw_text: String,
    pub page_images: Vec<ImageAttachment>,
}

#[derive(Debug, Clone)]
enum PlannedChunk {
    InMemory(TextbookChunkInput),
    PdfRange {
        chunk_index: usize,
        start_page: i32,
        end_page: i32,
        pdf_path: PathBuf,
        work_dir: PathBuf,
    },
}

impl PlannedChunk {
    fn index(&self) -> usize {
        match self {
            Self::InMemory(c) => c.chunk_index,
            Self::PdfRange { chunk_index, .. } => *chunk_index,
        }
    }

    fn bounds(&self) -> (Option<i32>, Option<i32>) {
        match self {
            Self::InMemory(c) => (c.start_page, c.end_page),
            Self::PdfRange {
                start_page,
                end_page,
                ..
            } => (Some(*start_page), Some(*end_page)),
        }
    }

    async fn materialize(self) -> anyhow::Result<TextbookChunkInput> {
        match self {
            Self::InMemory(chunk) => Ok(chunk),
            Self::PdfRange {
                chunk_index,
                start_page,
                end_page,
                pdf_path,
                work_dir,
            } => {
                render_single_pdf_chunk(&pdf_path, &work_dir, chunk_index, start_page, end_page)
                    .await
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextbookRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub title: String,
    pub source_filename: String,
    pub source_format: String,
    pub file_path: String,
    pub extracted_markdown_path: Option<String>,
    pub extraction_status: String,
    pub total_chunks: i32,
    pub completed_chunks: i32,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextbookSectionRecord {
    pub id: Uuid,
    pub textbook_id: Uuid,
    pub parent_section_id: Option<Uuid>,
    pub section_index: i32,
    pub depth: i32,
    pub section_kind: String,
    pub chapter_label: String,
    pub title: String,
    pub start_page: Option<i32>,
    pub end_page: Option<i32>,
    pub raw_slice_pdf_path: Option<String>,
    pub content_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TextbookFigureRecord {
    pub id: Uuid,
    pub textbook_id: Uuid,
    pub section_id: Option<Uuid>,
    pub problem_id: Option<Uuid>,
    pub page_number: i32,
    pub figure_key: String,
    pub figure_label: String,
    pub caption_markdown: String,
    pub bbox_1000: [i32; 4],
    pub image_path: String,
    pub url_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedFigureItem {
    figure_key: String,
    page_number: i32,
    #[serde(default)]
    figure_label: String,
    #[serde(default)]
    caption_markdown: String,
    #[serde(default)]
    bbox_1000: Vec<i32>,
}

#[derive(Debug, Clone)]
struct CroppedFigureDraft {
    id: Uuid,
    global_key: String,
    figure_key: String,
    page_number: i32,
    figure_label: String,
    caption_markdown: String,
    bbox_1000: [i32; 4],
    image_path: String,
    url_path: String,
    markdown_embed: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedChunkPayload {
    #[serde(default)]
    figures: Vec<ExtractedFigureItem>,
    #[serde(default)]
    sections: Vec<ExtractedSectionItem>,
    #[serde(default)]
    problems: Vec<ExtractedProblemItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedSectionItem {
    #[serde(default)]
    section_kind: Option<String>,
    chapter_label: String,
    title: String,
    start_page: Option<i32>,
    end_page: Option<i32>,
    content_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedProblemItem {
    problem_type: String,
    #[serde(default = "default_difficulty")]
    difficulty: String,
    prompt_markdown: String,
    #[serde(default)]
    choices: Vec<String>,
    #[serde(default)]
    reference_solution_markdown: String,
    #[serde(default)]
    grading_rubric_markdown: String,
    #[serde(default)]
    concept_tags: Vec<String>,
}

fn default_difficulty() -> String {
    "medium".to_string()
}

fn map_textbook_row(row: &sqlx::postgres::PgRow) -> anyhow::Result<TextbookRecord> {
    Ok(TextbookRecord {
        id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        title: row.try_get("title")?,
        source_filename: row.try_get("source_filename")?,
        source_format: row.try_get("source_format")?,
        file_path: row.try_get("file_path")?,
        extracted_markdown_path: row.try_get("extracted_markdown_path")?,
        extraction_status: row.try_get("extraction_status")?,
        total_chunks: row.try_get("total_chunks")?,
        completed_chunks: row.try_get("completed_chunks")?,
        error_message: row.try_get("error_message")?,
    })
}

pub fn split_markdown_into_chunks(
    raw: &str,
    max_chars_per_chunk: usize,
) -> Vec<TextbookChunkInput> {
    let limit = max_chars_per_chunk.max(1);
    let mut blocks: Vec<String> = Vec::new();
    let mut current = String::new();

    for line in raw.lines() {
        let is_heading = line.starts_with("# ") || line.starts_with("## ");
        if is_heading && !current.trim().is_empty() {
            blocks.push(current.trim().to_string());
            current = String::new();
        }
        current.push_str(line);
        current.push('\n');
    }
    if !current.trim().is_empty() {
        blocks.push(current.trim().to_string());
    }

    if blocks.is_empty() {
        return vec![TextbookChunkInput {
            chunk_index: 0,
            start_page: Some(1),
            end_page: Some(1),
            raw_text: raw.to_string(),
            page_images: Vec::new(),
        }];
    }

    let mut merged: Vec<String> = Vec::new();
    let mut acc = String::new();

    for block in blocks {
        if acc.is_empty() {
            acc = block;
        } else if acc.len() + block.len() + 2 <= limit {
            acc.push_str("\n\n");
            acc.push_str(&block);
        } else {
            merged.push(acc);
            acc = block;
        }
    }
    if !acc.is_empty() {
        merged.push(acc);
    }

    merged
        .into_iter()
        .enumerate()
        .map(|(idx, text)| TextbookChunkInput {
            chunk_index: idx,
            start_page: Some((idx + 1) as i32),
            end_page: Some((idx + 1) as i32),
            raw_text: text,
            page_images: Vec::new(),
        })
        .collect()
}

async fn plan_pdf_chunks(
    pdf_path: &Path,
    work_dir: &Path,
    pages_per_chunk: i32,
) -> anyhow::Result<Vec<PlannedChunk>> {
    let info_out = Command::new("pdfinfo")
        .arg(pdf_path)
        .output()
        .await
        .context("failed to run pdfinfo")?;
    let info_str = String::from_utf8_lossy(&info_out.stdout);
    let total_pages = info_str
        .lines()
        .find_map(|line| {
            line.strip_prefix("Pages:")
                .and_then(|rest| rest.trim().parse::<i32>().ok())
        })
        .unwrap_or(1)
        .max(1);

    let step = pages_per_chunk.max(1);
    let mut planned = Vec::new();
    let mut start_page = 1;
    let mut chunk_index = 0usize;

    while start_page <= total_pages {
        let end_page = (start_page + step - 1).min(total_pages);
        planned.push(PlannedChunk::PdfRange {
            chunk_index,
            start_page,
            end_page,
            pdf_path: pdf_path.to_path_buf(),
            work_dir: work_dir.to_path_buf(),
        });
        start_page = end_page + 1;
        chunk_index += 1;
    }

    Ok(planned)
}

async fn render_single_pdf_chunk(
    pdf_path: &Path,
    work_dir: &Path,
    chunk_index: usize,
    start_page: i32,
    end_page: i32,
) -> anyhow::Result<TextbookChunkInput> {
    let text_out = Command::new("pdftotext")
        .args([
            "-f",
            &start_page.to_string(),
            "-l",
            &end_page.to_string(),
            &pdf_path.to_string_lossy(),
            "-",
        ])
        .output()
        .await
        .context("failed to run pdftotext")?;
    let raw_text = String::from_utf8_lossy(&text_out.stdout).to_string();

    let unique_token = Uuid::new_v4();
    let prefix_stem = format!("chunk_{chunk_index}_{unique_token}");
    let img_prefix = work_dir.join(&prefix_stem);
    let _ = Command::new("pdftoppm")
        .args([
            "-jpeg",
            "-jpegopt",
            "quality=80",
            "-r",
            "110",
            "-f",
            &start_page.to_string(),
            "-l",
            &end_page.to_string(),
            &pdf_path.to_string_lossy(),
            &img_prefix.to_string_lossy(),
        ])
        .output()
        .await;

    let mut page_images = Vec::new();
    if let Ok(mut entries) = tokio::fs::read_dir(work_dir).await {
        let prefix_match = format!("{prefix_stem}-");
        let mut matched_paths: Vec<PathBuf> = Vec::new();
        while let Ok(Some(entry)) = entries.next_entry().await {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with(&prefix_match)
                && (name.ends_with(".jpg") || name.ends_with(".jpeg"))
            {
                matched_paths.push(entry.path());
            }
        }
        matched_paths.sort();
        for img_path in matched_paths {
            if let Ok(bytes) = tokio::fs::read(&img_path).await {
                page_images.push(ImageAttachment {
                    media_type: "image/jpeg".to_string(),
                    base64_data: base64::engine::general_purpose::STANDARD.encode(&bytes),
                });
            }
            let _ = tokio::fs::remove_file(&img_path).await;
        }
    }

    Ok(TextbookChunkInput {
        chunk_index,
        start_page: Some(start_page),
        end_page: Some(end_page),
        raw_text,
        page_images,
    })
}

fn detect_source_format(filename: &str) -> &'static str {
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".pdf") {
        "pdf"
    } else if lower.ends_with(".md") || lower.ends_with(".markdown") {
        "markdown"
    } else {
        "text"
    }
}

pub async fn register_uploaded_textbook(
    pool: &PgPool,
    storage_dir: &Path,
    user_id: Uuid,
    title: &str,
    filename: &str,
    bytes: &[u8],
) -> anyhow::Result<TextbookRecord> {
    let temp_dir = storage_dir.join("uploads_tmp");
    tokio::fs::create_dir_all(&temp_dir).await?;
    let temp_file = temp_dir.join(format!("{}.part", Uuid::new_v4()));
    tokio::fs::write(&temp_file, bytes).await?;
    register_uploaded_textbook_from_temp_file(
        pool,
        storage_dir,
        user_id,
        title,
        filename,
        &temp_file,
    )
    .await
}

pub async fn register_uploaded_textbook_from_temp_file(
    pool: &PgPool,
    storage_dir: &Path,
    user_id: Uuid,
    title: &str,
    filename: &str,
    temp_file_path: &Path,
) -> anyhow::Result<TextbookRecord> {
    let textbook_id = Uuid::new_v4();
    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&book_dir).await?;

    let safe_name = Path::new(filename)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| "source.txt".to_string());
    let file_path = book_dir.join(&safe_name);
    if tokio::fs::rename(temp_file_path, &file_path).await.is_err() {
        tokio::fs::copy(temp_file_path, &file_path).await?;
        let _ = tokio::fs::remove_file(temp_file_path).await;
    }

    let source_format = detect_source_format(&safe_name);
    let clean_title = if title.trim().is_empty() {
        &safe_name
    } else {
        title.trim()
    };

    let row = sqlx::query(
        r#"
        INSERT INTO textbooks (
            id, user_id, title, source_filename, source_format, file_path, extraction_status
        )
        VALUES ($1, $2, $3, $4, $5, $6, 'pending')
        RETURNING id, user_id, title, source_filename, source_format, file_path,
                  extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        "#,
    )
    .bind(textbook_id)
    .bind(user_id)
    .bind(clean_title)
    .bind(&safe_name)
    .bind(source_format)
    .bind(file_path.to_string_lossy().to_string())
    .fetch_one(pool)
    .await?;

    map_textbook_row(&row)
}

fn extraction_json_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "figures": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "figure_key": { "type": "string" },
                        "page_number": { "type": "integer" },
                        "figure_label": { "type": "string" },
                        "caption_markdown": { "type": "string" },
                        "bbox_1000": {
                            "type": "array",
                            "items": { "type": "integer" },
                            "minItems": 4,
                            "maxItems": 4
                        }
                    },
                    "required": ["figure_key", "page_number", "figure_label", "caption_markdown", "bbox_1000"]
                }
            },
            "sections": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "section_kind": {
                            "type": "string",
                            "enum": ["content", "front_matter", "part", "appendix", "answer_key"]
                        },
                        "chapter_label": { "type": "string" },
                        "title": { "type": "string" },
                        "start_page": { "type": ["integer", "null"] },
                        "end_page": { "type": ["integer", "null"] },
                        "content_markdown": { "type": "string" }
                    },
                    "required": ["chapter_label", "title", "content_markdown"]
                }
            },
            "problems": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "problem_type": {
                            "type": "string",
                            "enum": ["multiple_choice", "short_answer", "descriptive", "derivation"]
                        },
                        "difficulty": {
                            "type": "string",
                            "enum": ["easy", "medium", "hard"]
                        },
                        "prompt_markdown": { "type": "string" },
                        "choices": { "type": "array", "items": { "type": "string" } },
                        "reference_solution_markdown": { "type": "string" },
                        "grading_rubric_markdown": { "type": "string" },
                        "concept_tags": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": ["problem_type", "prompt_markdown"]
                }
            }
        },
        "required": ["sections", "problems"]
    })
}

fn parse_chunk_payload(
    structured: Option<Value>,
    fallback_text: &str,
) -> anyhow::Result<ExtractedChunkPayload> {
    if let Some(val) = structured {
        if let Ok(parsed) = serde_json::from_value::<ExtractedChunkPayload>(val) {
            return Ok(parsed);
        }
    }
    let trimmed = fallback_text.trim();
    let json_slice = if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        &trimmed[start..=end]
    } else {
        trimmed
    };
    Ok(serde_json::from_str::<ExtractedChunkPayload>(json_slice)?)
}

fn normalize_problem_type(raw: &str) -> &'static str {
    match raw {
        "multiple_choice" => "multiple_choice",
        "short_answer" => "short_answer",
        "derivation" => "derivation",
        _ => "descriptive",
    }
}

fn normalize_difficulty(raw: &str) -> &'static str {
    match raw {
        "easy" => "easy",
        "hard" => "hard",
        _ => "medium",
    }
}

fn has_hangul(text: &str) -> bool {
    text.chars().any(|c| ('\u{AC00}'..='\u{D7A3}').contains(&c))
}

fn is_dotted_numeric(s: &str) -> bool {
    !s.is_empty()
        && s.split('.')
            .all(|seg| !seg.is_empty() && seg.chars().all(|c| c.is_ascii_digit()))
}

fn normalize_chapter_label(raw: &str) -> String {
    let t = raw.trim();
    if t.eq_ignore_ascii_case("__continuation__") || t.eq_ignore_ascii_case("continued") {
        return "__continuation__".to_string();
    }

    for prefix in [
        "Chapter ", "CHAPTER ", "chapter ", "Section ", "SECTION ", "section ",
    ] {
        if let Some(rest) = t.strip_prefix(prefix) {
            let candidate = rest.trim();
            if is_dotted_numeric(candidate) {
                return candidate.to_string();
            }
        }
    }

    if let Some(rest) = t.strip_prefix('제') {
        let stripped = rest
            .trim()
            .trim_end_matches('장')
            .trim_end_matches('절')
            .trim();
        if is_dotted_numeric(stripped) {
            return stripped.to_string();
        }
    }

    for suffix in ["장", "절"] {
        if let Some(rest) = t.strip_suffix(suffix) {
            let candidate = rest.trim();
            if is_dotted_numeric(candidate) {
                return candidate.to_string();
            }
        }
    }

    t.to_string()
}

fn classify_section_kind(
    explicit_kind: Option<&str>,
    raw_label: &str,
    raw_title: &str,
) -> &'static str {
    let lower_label = raw_label.trim().to_ascii_lowercase();
    let lower_title = raw_title.trim().to_ascii_lowercase();

    if lower_title.contains("퀴즈 및 연습문제 해답")
        || lower_title.contains("연습문제 해답")
        || lower_title.contains("answers to quick quizzes")
        || lower_title.contains("answers to quizzes and exercises")
        || lower_title.contains("answers to odd-numbered")
        || lower_label.contains("해답")
        || lower_label == "answers"
    {
        return "answer_key";
    }

    if lower_label == "front matter"
        || lower_label.contains("머리말")
        || lower_label == "차례"
        || lower_label == "목차"
        || lower_label == "preface"
        || lower_label == "contents"
        || lower_title.starts_with("차례:")
        || lower_title == "역자 머리말"
        || lower_title == "저자 머리말"
    {
        return "front_matter";
    }

    if (lower_label.starts_with("part ") && !lower_label.contains('.'))
        || (lower_label.starts_with("제") && lower_label.ends_with("부"))
    {
        return "part";
    }

    let is_letter_appendix = {
        let mut chars = raw_label.trim().chars();
        matches!(
            (chars.next(), chars.next(), chars.next()),
            (Some(a), Some('.'), Some(d)) if a.is_ascii_alphabetic() && d.is_ascii_digit()
        )
    };

    if is_letter_appendix
        || lower_label.starts_with("appendix")
        || lower_label.starts_with("부록")
        || lower_title.starts_with("appendix")
        || lower_title.starts_with("부록")
        || lower_label == "index"
        || lower_label == "찾아보기"
        || lower_title.contains("찾아보기")
        || lower_label == "colophon"
        || lower_label == "back cover"
        || lower_title == "back cover"
    {
        return "appendix";
    }

    match explicit_kind {
        Some("front_matter") => "front_matter",
        Some("part") => "part",
        Some("appendix") => "appendix",
        Some("answer_key") => "answer_key",
        _ => "content",
    }
}

fn clean_section_title(raw_title: &str) -> (String, bool) {
    let mut t = raw_title.trim().to_string();
    let lower = t.to_ascii_lowercase();
    let is_continuation = lower.contains("(continued")
        || lower.contains("continuation fragment")
        || lower.contains("conclusion of chapter introduction")
        || lower.contains("conclusion of a worked example")
        || t.contains("이전 쪽에서 계속")
        || t.contains("(계속)");

    for marker in [
        " (continued)",
        " (Continued)",
        ", continued",
        " (conclusion of chapter introduction)",
        ": conclusion of a worked example",
        " (이전 쪽에서 계속)",
        " (계속)",
    ] {
        if let Some(idx) = t.find(marker) {
            t.truncate(idx);
        }
    }

    if let Some(idx) = t.find(": End-of-Chapter Problem") {
        t.truncate(idx);
    }

    (t.trim().to_string(), is_continuation)
}

fn strip_trailing_toc_page_number(title: &str) -> String {
    let trimmed = title.trim();
    if let Some(open_paren) = trimmed.rfind(" (") {
        let inside = trimmed[open_paren + 2..].trim_end_matches(')');
        if !inside.is_empty() && inside.chars().all(|c| c.is_ascii_digit()) {
            return trimmed[..open_paren].trim().to_string();
        }
    }

    if let Some((left, right)) = trimmed.rsplit_once(' ') {
        if !right.is_empty() && right.chars().all(|c| c.is_ascii_digit()) && !left.trim().is_empty()
        {
            return left.trim().to_string();
        }
    }

    trimmed.to_string()
}

fn extract_toc_title_map(
    ordered_chunks: &[(usize, Option<i32>, Option<i32>, ExtractedChunkPayload)],
) -> HashMap<String, String> {
    let mut map = HashMap::new();

    for (_, _, _, payload) in ordered_chunks {
        for sec in &payload.sections {
            let kind =
                classify_section_kind(sec.section_kind.as_deref(), &sec.chapter_label, &sec.title);
            if kind != "front_matter" {
                continue;
            }
            for raw_line in sec.content_markdown.lines() {
                let line = raw_line
                    .trim()
                    .trim_start_matches('#')
                    .trim_start_matches('-')
                    .trim_start_matches('*')
                    .trim();
                if line.is_empty() {
                    continue;
                }

                for ch_prefix in ["Chapter ", "CHAPTER ", "제"] {
                    if let Some(rest) = line.strip_prefix(ch_prefix) {
                        let rest_trim = rest.trim();
                        let digits: String = rest_trim
                            .chars()
                            .take_while(|c| c.is_ascii_digit())
                            .collect();
                        if !digits.is_empty() {
                            let after_digits = rest_trim[digits.len()..]
                                .trim_start_matches('장')
                                .trim_start_matches(':')
                                .trim_start_matches('.')
                                .trim();
                            let clean = strip_trailing_toc_page_number(after_digits);
                            if !clean.is_empty() {
                                map.insert(digits, clean);
                            }
                        }
                    }
                }

                let first_token = line.split_whitespace().next().unwrap_or("");
                let normalized_tok = first_token.trim_end_matches('.');
                if normalized_tok.contains('.') && is_dotted_numeric(normalized_tok) {
                    let rest = line[first_token.len()..].trim();
                    let clean = strip_trailing_toc_page_number(rest);
                    if !clean.is_empty() {
                        map.insert(normalized_tok.to_string(), clean);
                    }
                }
            }
        }
    }

    map
}

fn choose_preferred_title(
    existing: &str,
    incoming: &str,
    toc_title: Option<&String>,
    prefer_hangul: bool,
) -> String {
    if let Some(toc) = toc_title {
        if !toc.trim().is_empty() {
            return toc.trim().to_string();
        }
    }
    if prefer_hangul {
        if !has_hangul(existing) && has_hangul(incoming) && !incoming.is_empty() {
            return incoming.to_string();
        }
        if has_hangul(existing) && !has_hangul(incoming) {
            return existing.to_string();
        }
    }
    if existing.is_empty() {
        incoming.to_string()
    } else {
        existing.to_string()
    }
}

fn compute_label_depth_and_parent(kind: &str, label: &str) -> (i32, Option<String>) {
    if kind != "content" {
        return (1, None);
    }
    if is_dotted_numeric(label) {
        let parts: Vec<&str> = label.split('.').collect();
        let depth = (parts.len() as i32).clamp(1, 3);
        let parent = if parts.len() >= 2 {
            Some(parts[..parts.len() - 1].join("."))
        } else {
            None
        };
        return (depth, parent);
    }
    (1, None)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PdfSliceSpec {
    pub label: String,
    #[serde(default)]
    pub title_hint: String,
    #[serde(default)]
    pub section_kind: Option<String>,
    pub start_page: i32,
    pub end_page: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SectionOutlinePatch {
    pub section_id: Uuid,
    pub chapter_label: Option<String>,
    pub title: Option<String>,
    pub depth: Option<i32>,
    pub section_kind: Option<String>,
    pub parent_section_id: Option<Uuid>,
}

#[derive(Debug, Clone)]
struct ConsolidatedSectionDraft {
    id: Uuid,
    section_kind: String,
    chapter_label: String,
    title: String,
    depth: i32,
    parent_label: Option<String>,
    start_page: Option<i32>,
    end_page: Option<i32>,
    raw_slice_pdf_path: Option<String>,
    content_markdown: String,
    problems: Vec<ExtractedProblemItem>,
}

fn consolidate_chunks(
    ordered_chunks: Vec<(usize, Option<i32>, Option<i32>, ExtractedChunkPayload)>,
) -> Vec<ConsolidatedSectionDraft> {
    let toc_map = extract_toc_title_map(&ordered_chunks);
    let prefer_hangul = toc_map.values().any(|v| has_hangul(v))
        || ordered_chunks.iter().any(|(_, _, _, p)| {
            p.sections
                .iter()
                .any(|s| has_hangul(&s.title) || has_hangul(&s.content_markdown))
        });

    let mut drafts: Vec<ConsolidatedSectionDraft> = Vec::new();

    for (chunk_idx, default_start, default_end, payload) in ordered_chunks {
        let raw_sections = if payload.sections.is_empty() {
            vec![ExtractedSectionItem {
                section_kind: Some("content".to_string()),
                chapter_label: format!("Part {}", chunk_idx + 1),
                title: format!("Section {}", chunk_idx + 1),
                start_page: default_start,
                end_page: default_end,
                content_markdown: String::new(),
            }]
        } else {
            payload.sections
        };

        let mut last_target_idx: Option<usize> = None;

        for sec in raw_sections {
            let kind =
                classify_section_kind(sec.section_kind.as_deref(), &sec.chapter_label, &sec.title);
            let norm_label = if kind == "answer_key" {
                let base = normalize_chapter_label(&sec.chapter_label);
                if is_dotted_numeric(&base) {
                    format!("Answers {base}")
                } else {
                    sec.chapter_label.trim().to_string()
                }
            } else {
                normalize_chapter_label(&sec.chapter_label)
            };

            let (cleaned_title, is_cont_title) = clean_section_title(&sec.title);
            let s_page = sec.start_page.or(default_start);
            let e_page = sec.end_page.or(default_end);

            if norm_label == "__continuation__" {
                if let Some(prev_idx) = drafts.iter().rposition(|d| d.section_kind == "content") {
                    let prev = &mut drafts[prev_idx];
                    if !sec.content_markdown.trim().is_empty() {
                        if !prev.content_markdown.is_empty() {
                            prev.content_markdown.push_str("\n\n");
                        }
                        prev.content_markdown.push_str(sec.content_markdown.trim());
                    }
                    if let Some(ep) = e_page {
                        prev.end_page = Some(prev.end_page.map_or(ep, |cur| cur.max(ep)));
                    }
                    last_target_idx = Some(prev_idx);
                    continue;
                }
            }

            let matching_idx = if kind == "content" && !norm_label.is_empty() {
                drafts.iter().rposition(|d| {
                    if d.section_kind != "content" || d.chapter_label != norm_label {
                        return false;
                    }
                    match (d.end_page, s_page) {
                        (Some(prev_end), Some(curr_start)) => (curr_start - prev_end).abs() <= 60,
                        _ => true,
                    }
                })
            } else if kind == "front_matter" || kind == "answer_key" {
                drafts.iter().rposition(|d| {
                    d.section_kind == kind && d.chapter_label == norm_label && is_cont_title
                })
            } else {
                None
            };

            if let Some(idx) = matching_idx {
                let existing = &mut drafts[idx];
                existing.title = choose_preferred_title(
                    &existing.title,
                    &cleaned_title,
                    toc_map.get(&norm_label),
                    prefer_hangul,
                );
                if let Some(sp) = s_page {
                    existing.start_page = Some(existing.start_page.map_or(sp, |cur| cur.min(sp)));
                }
                if let Some(ep) = e_page {
                    existing.end_page = Some(existing.end_page.map_or(ep, |cur| cur.max(ep)));
                }
                if !sec.content_markdown.trim().is_empty() {
                    if !existing.content_markdown.is_empty() {
                        existing.content_markdown.push_str("\n\n");
                    }
                    existing
                        .content_markdown
                        .push_str(sec.content_markdown.trim());
                }
                last_target_idx = Some(idx);
            } else {
                let resolved_title = choose_preferred_title(
                    &cleaned_title,
                    &cleaned_title,
                    if kind == "content" {
                        toc_map.get(&norm_label)
                    } else {
                        None
                    },
                    prefer_hangul,
                );
                let (depth, parent_label) = compute_label_depth_and_parent(kind, &norm_label);
                drafts.push(ConsolidatedSectionDraft {
                    id: Uuid::new_v4(),
                    section_kind: kind.to_string(),
                    chapter_label: norm_label,
                    title: if resolved_title.is_empty() {
                        sec.title.trim().to_string()
                    } else {
                        resolved_title
                    },
                    depth,
                    parent_label,
                    start_page: s_page,
                    end_page: e_page,
                    raw_slice_pdf_path: None,
                    content_markdown: sec.content_markdown.trim().to_string(),
                    problems: Vec::new(),
                });
                last_target_idx = Some(drafts.len() - 1);
            }
        }

        if !payload.problems.is_empty() {
            if let Some(t_idx) = last_target_idx.or_else(|| drafts.len().checked_sub(1)) {
                drafts[t_idx].problems.extend(payload.problems);
            }
        }
    }

    let existing_top_chapters: HashMap<String, usize> = drafts
        .iter()
        .enumerate()
        .filter(|(_, d)| {
            d.section_kind == "content" && d.depth == 1 && is_dotted_numeric(&d.chapter_label)
        })
        .map(|(i, d)| (d.chapter_label.clone(), i))
        .collect();

    let mut missing_chapters: Vec<(usize, ConsolidatedSectionDraft)> = Vec::new();
    let mut seen_missing = std::collections::HashSet::new();

    for (idx, d) in drafts.iter().enumerate() {
        if d.section_kind == "content" && d.depth >= 2 {
            if let Some(root_ch) = d.chapter_label.split('.').next() {
                if is_dotted_numeric(root_ch)
                    && !existing_top_chapters.contains_key(root_ch)
                    && seen_missing.insert(root_ch.to_string())
                {
                    let ch_title = toc_map
                        .get(root_ch)
                        .cloned()
                        .unwrap_or_else(|| format!("Chapter {root_ch}"));
                    missing_chapters.push((
                        idx,
                        ConsolidatedSectionDraft {
                            id: Uuid::new_v4(),
                            section_kind: "content".to_string(),
                            chapter_label: root_ch.to_string(),
                            title: ch_title,
                            depth: 1,
                            parent_label: None,
                            start_page: d.start_page,
                            end_page: d.end_page,
                            raw_slice_pdf_path: None,
                            content_markdown: String::new(),
                            problems: Vec::new(),
                        },
                    ));
                }
            }
        }
    }

    for (offset, (insert_at, ch_draft)) in missing_chapters.into_iter().enumerate() {
        drafts.insert(insert_at + offset, ch_draft);
    }

    let mut child_bounds: HashMap<String, (Option<i32>, Option<i32>)> = HashMap::new();
    for d in &drafts {
        if d.section_kind == "content" && d.depth >= 2 {
            if let Some(root_ch) = d.chapter_label.split('.').next() {
                let entry = child_bounds
                    .entry(root_ch.to_string())
                    .or_insert((None, None));
                if let Some(sp) = d.start_page {
                    entry.0 = Some(entry.0.map_or(sp, |cur| cur.min(sp)));
                }
                if let Some(ep) = d.end_page {
                    entry.1 = Some(entry.1.map_or(ep, |cur| cur.max(ep)));
                }
            }
        }
    }

    for d in &mut drafts {
        if d.section_kind == "content" && d.depth == 1 {
            if let Some((min_sp, max_ep)) = child_bounds.get(&d.chapter_label) {
                if let Some(sp) = min_sp {
                    d.start_page = Some(d.start_page.map_or(*sp, |cur| cur.min(*sp)));
                }
                if let Some(ep) = max_ep {
                    d.end_page = Some(d.end_page.map_or(*ep, |cur| cur.max(*ep)));
                }
            }
        }
    }

    drafts
}

fn format_page_image_index_map(start_page: Option<i32>, image_count: usize) -> String {
    let Some(sp) = start_page else {
        return String::new();
    };
    if image_count == 0 {
        return String::new();
    }
    let mut lines = Vec::with_capacity(image_count);
    for idx in 0..image_count {
        lines.push(format!(
            "- Image #{} corresponds to PDF Page {}",
            idx + 1,
            sp + idx as i32
        ));
    }
    format!("Attached Page Images:\n{}\n", lines.join("\n"))
}

fn sanitize_figure_slug(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            out.push(ch);
        } else if ch == '-' || ch == '.' || ch == ' ' {
            out.push('_');
        }
    }
    if out.is_empty() {
        "fig".to_string()
    } else {
        out
    }
}

fn format_figure_markdown_embed(label: &str, caption: &str, url_path: &str) -> String {
    let clean_label = label.trim();
    let raw_caption = caption.trim();
    let clean_caption = if !clean_label.is_empty() {
        raw_caption
            .strip_prefix(clean_label)
            .map(str::trim)
            .unwrap_or(raw_caption)
    } else {
        raw_caption
    };
    let alt = if clean_label.is_empty() {
        "Figure"
    } else {
        clean_label
    };
    if !clean_label.is_empty() && !clean_caption.is_empty() {
        format!("![{alt}]({url_path})\n\n> **{clean_label}** {clean_caption}")
    } else if !clean_caption.is_empty() {
        format!("![{alt}]({url_path})\n\n> {clean_caption}")
    } else if !clean_label.is_empty() {
        format!("![{alt}]({url_path})\n\n> **{clean_label}**")
    } else {
        format!("![{alt}]({url_path})")
    }
}

async fn pdf_page_size_points(pdf_path: &Path, page: i32) -> (f64, f64) {
    let output = Command::new("pdfinfo")
        .args([
            "-f",
            &page.to_string(),
            "-l",
            &page.to_string(),
            &pdf_path.to_string_lossy(),
        ])
        .output()
        .await;

    let Ok(out) = output else {
        return (612.0, 792.0);
    };
    let text = String::from_utf8_lossy(&out.stdout);
    let mut width_pts = 612.0f64;
    let mut height_pts = 792.0f64;
    let mut rot_deg = 0i32;

    for line in text.lines() {
        if let Some(idx) = line.find("size:") {
            let after = line[idx + 5..].trim();
            let parts: Vec<&str> = after.split_whitespace().collect();
            if parts.len() >= 3 && parts[1] == "x" {
                if let (Ok(w), Ok(h)) = (parts[0].parse::<f64>(), parts[2].parse::<f64>()) {
                    if w > 10.0 && h > 10.0 {
                        width_pts = w;
                        height_pts = h;
                    }
                }
            }
        } else if let Some(idx) = line.find("rot:") {
            if let Ok(r) = line[idx + 4..].trim().parse::<i32>() {
                rot_deg = r.rem_euclid(360);
            }
        }
    }

    if rot_deg == 90 || rot_deg == 270 {
        (height_pts, width_pts)
    } else {
        (width_pts, height_pts)
    }
}

async fn crop_and_prepare_figures_from_chunks(
    book: &TextbookRecord,
    book_dir: &Path,
    ordered_chunks: &mut [(usize, Option<i32>, Option<i32>, ExtractedChunkPayload)],
) -> anyhow::Result<Vec<CroppedFigureDraft>> {
    if book.source_format != "pdf" {
        return Ok(Vec::new());
    }
    let pdf_path = Path::new(&book.file_path);
    if !pdf_path.exists() {
        return Ok(Vec::new());
    }

    let figures_dir = book_dir.join("figures");
    let mut cropped = Vec::new();
    let crop_dpi = 180.0f64;

    for (chunk_idx, default_sp, default_ep, payload) in ordered_chunks.iter_mut() {
        if payload.figures.is_empty() {
            continue;
        }
        tokio::fs::create_dir_all(&figures_dir).await?;

        for (fig_ord, fig) in payload.figures.iter().enumerate() {
            if fig.bbox_1000.len() < 4 {
                continue;
            }
            let min_p = default_sp.unwrap_or(1).max(1);
            let max_p = default_ep.unwrap_or(i32::MAX).max(min_p);
            let page = fig.page_number.clamp(min_p, max_p);

            let raw_x0 = fig.bbox_1000[0].min(fig.bbox_1000[2]);
            let raw_y0 = fig.bbox_1000[1].min(fig.bbox_1000[3]);
            let raw_x1 = fig.bbox_1000[0].max(fig.bbox_1000[2]);
            let raw_y1 = fig.bbox_1000[1].max(fig.bbox_1000[3]);
            if raw_x1 - raw_x0 < 15 || raw_y1 - raw_y0 < 15 {
                continue;
            }

            let x0 = (raw_x0 - 10).clamp(0, 985);
            let y0 = (raw_y0 - 10).clamp(0, 985);
            let x1 = (raw_x1 + 10).clamp(x0 + 15, 1000);
            let y1 = (raw_y1 + 10).clamp(y0 + 15, 1000);

            let (pts_w, pts_h) = pdf_page_size_points(pdf_path, page).await;
            let full_px_w = (pts_w * crop_dpi / 72.0).round().max(64.0);
            let full_px_h = (pts_h * crop_dpi / 72.0).round().max(64.0);

            let px_x = ((x0 as f64 / 1000.0) * full_px_w).floor().max(0.0) as i32;
            let px_y = ((y0 as f64 / 1000.0) * full_px_h).floor().max(0.0) as i32;
            let px_w = (((x1 - x0) as f64 / 1000.0) * full_px_w).ceil().max(24.0) as i32;
            let px_h = (((y1 - y0) as f64 / 1000.0) * full_px_h).ceil().max(24.0) as i32;

            let safe_slug = sanitize_figure_slug(&fig.figure_key);
            let stem = format!("c{chunk_idx:03}_f{fig_ord:02}_p{page}_{safe_slug}");
            let global_key = format!("c{chunk_idx}_{safe_slug}_{fig_ord}");
            let out_prefix = figures_dir.join(&stem);
            let png_path = figures_dir.join(format!("{stem}.png"));

            if !png_path.exists() {
                let status = Command::new("pdftoppm")
                    .args([
                        "-png",
                        "-r",
                        "180",
                        "-singlefile",
                        "-f",
                        &page.to_string(),
                        "-l",
                        &page.to_string(),
                        "-x",
                        &px_x.to_string(),
                        "-y",
                        &px_y.to_string(),
                        "-W",
                        &px_w.to_string(),
                        "-H",
                        &px_h.to_string(),
                        &pdf_path.to_string_lossy(),
                        &out_prefix.to_string_lossy(),
                    ])
                    .output()
                    .await;
                if status.is_err() || !png_path.exists() {
                    continue;
                }
            }

            let raw_token = format!("{{{{figure:{}}}}}", fig.figure_key.trim());
            let global_token = format!("{{{{figure:{global_key}}}}}");
            for sec in &mut payload.sections {
                if sec.content_markdown.contains(&raw_token) {
                    sec.content_markdown = sec.content_markdown.replace(&raw_token, &global_token);
                }
            }
            for prob in &mut payload.problems {
                if prob.prompt_markdown.contains(&raw_token) {
                    prob.prompt_markdown = prob.prompt_markdown.replace(&raw_token, &global_token);
                }
            }

            let url_path = format!("/api/storage/textbooks/{}/figures/{stem}.png", book.id);
            let markdown_embed =
                format_figure_markdown_embed(&fig.figure_label, &fig.caption_markdown, &url_path);

            cropped.push(CroppedFigureDraft {
                id: Uuid::new_v4(),
                global_key,
                figure_key: fig.figure_key.trim().to_string(),
                page_number: page,
                figure_label: fig.figure_label.trim().to_string(),
                caption_markdown: fig.caption_markdown.trim().to_string(),
                bbox_1000: [x0, y0, x1, y1],
                image_path: png_path.to_string_lossy().to_string(),
                url_path,
                markdown_embed,
            });
        }
    }

    Ok(cropped)
}

pub async fn list_textbook_figures(
    pool: &PgPool,
    textbook_id: Uuid,
) -> anyhow::Result<Vec<TextbookFigureRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, textbook_id, section_id, problem_id, page_number,
               figure_key, figure_label, caption_markdown, bbox_json, image_path, url_path
        FROM textbook_figures
        WHERE textbook_id = $1
        ORDER BY page_number ASC, created_at ASC
        "#,
    )
    .bind(textbook_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let bbox_val: Value = row.try_get("bbox_json")?;
        let vec_box: Vec<i32> = serde_json::from_value(bbox_val).unwrap_or_default();
        let bbox_1000 = if vec_box.len() >= 4 {
            [vec_box[0], vec_box[1], vec_box[2], vec_box[3]]
        } else {
            [0, 0, 1000, 1000]
        };
        out.push(TextbookFigureRecord {
            id: row.try_get("id")?,
            textbook_id: row.try_get("textbook_id")?,
            section_id: row.try_get("section_id")?,
            problem_id: row.try_get("problem_id")?,
            page_number: row.try_get("page_number")?,
            figure_key: row.try_get("figure_key")?,
            figure_label: row.try_get("figure_label")?,
            caption_markdown: row.try_get("caption_markdown")?,
            bbox_1000,
            image_path: row.try_get("image_path")?,
            url_path: row.try_get("url_path")?,
        });
    }

    Ok(out)
}

fn strip_unresolved_figure_tokens(input: &str) -> String {
    let mut out = input.to_string();
    while let Some(start) = out.find("{{figure:") {
        let rest = &out[start + "{{figure:".len()..];
        if let Some(rel_end) = rest.find("}}") {
            if !rest[..rel_end].contains('\n') {
                let end = start + "{{figure:".len() + rel_end + 2;
                out.replace_range(start..end, "");
                continue;
            }
        }
        break;
    }
    while out.contains("\n\n\n") {
        out = out.replace("\n\n\n", "\n\n");
    }
    out.trim().to_string()
}

async fn persist_consolidated_sections_and_problems(
    pool: &PgPool,
    book: &TextbookRecord,
    book_dir: &Path,
    mut drafts: Vec<ConsolidatedSectionDraft>,
    cropped_figures: Vec<CroppedFigureDraft>,
) -> anyhow::Result<TextbookRecord> {
    let mut label_to_id: HashMap<String, Uuid> = HashMap::new();
    for d in &drafts {
        if d.section_kind == "content" && !d.chapter_label.is_empty() {
            label_to_id.entry(d.chapter_label.clone()).or_insert(d.id);
        }
    }

    let mut figure_owners: HashMap<Uuid, (Option<Uuid>, Option<Uuid>)> = HashMap::new();
    let mut placed_figure_ids = std::collections::HashSet::new();

    for d in &mut drafts {
        for fig in &cropped_figures {
            let global_token = format!("{{{{figure:{}}}}}", fig.global_key);
            let raw_token = format!("{{{{figure:{}}}}}", fig.figure_key);
            if d.content_markdown.contains(&global_token) {
                d.content_markdown = d
                    .content_markdown
                    .replace(&global_token, &fig.markdown_embed);
                placed_figure_ids.insert(fig.id);
                figure_owners.insert(fig.id, (Some(d.id), None));
            } else if !fig.figure_key.is_empty() && d.content_markdown.contains(&raw_token) {
                d.content_markdown = d.content_markdown.replace(&raw_token, &fig.markdown_embed);
                placed_figure_ids.insert(fig.id);
                figure_owners.insert(fig.id, (Some(d.id), None));
            }
        }
    }

    for fig in &cropped_figures {
        if placed_figure_ids.contains(&fig.id) {
            continue;
        }
        let global_token = format!("{{{{figure:{}}}}}", fig.global_key);
        let raw_token = format!("{{{{figure:{}}}}}", fig.figure_key);
        let used_in_problem = drafts.iter().any(|d| {
            d.problems.iter().any(|p| {
                p.prompt_markdown.contains(&global_token)
                    || (!fig.figure_key.is_empty() && p.prompt_markdown.contains(&raw_token))
            })
        });
        if used_in_problem {
            continue;
        }
        if let Some(target_sec) = drafts.iter_mut().rev().find(|d| {
            d.section_kind == "content"
                && d.start_page.is_some_and(|sp| sp <= fig.page_number)
                && d.end_page.is_some_and(|ep| ep >= fig.page_number)
        }) {
            if !target_sec.content_markdown.is_empty() {
                target_sec.content_markdown.push_str("\n\n");
            }
            target_sec.content_markdown.push_str(&fig.markdown_embed);
            placed_figure_ids.insert(fig.id);
            figure_owners.insert(fig.id, (Some(target_sec.id), None));
        }
    }

    for d in &mut drafts {
        if d.content_markdown.contains("{{figure:") {
            d.content_markdown = strip_unresolved_figure_tokens(&d.content_markdown);
        }
    }

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM textbook_figures WHERE textbook_id = $1")
        .bind(book.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM textbook_sections WHERE textbook_id = $1")
        .bind(book.id)
        .execute(&mut *tx)
        .await?;
    sqlx::query(
        "DELETE FROM problems WHERE textbook_id = $1 AND origin = 'textbook_extracted' AND exam_scope_id IS NULL",
    )
    .bind(book.id)
    .execute(&mut *tx)
    .await?;

    let mut combined_markdown = format!("# {}\n\n", book.title);
    let mut problem_order = 0i32;

    for (section_idx, d) in drafts.iter().enumerate() {
        let parent_id = d.parent_label.as_ref().and_then(|pl| {
            label_to_id.get(pl).copied().or_else(|| {
                pl.split('.')
                    .next()
                    .and_then(|root| label_to_id.get(root).copied())
            })
        });

        sqlx::query(
            r#"
            INSERT INTO textbook_sections (
                id, textbook_id, parent_section_id, section_index, depth, section_kind,
                chapter_label, title, start_page, end_page, raw_slice_pdf_path, content_markdown
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            "#,
        )
        .bind(d.id)
        .bind(book.id)
        .bind(parent_id)
        .bind(section_idx as i32)
        .bind(d.depth)
        .bind(&d.section_kind)
        .bind(&d.chapter_label)
        .bind(&d.title)
        .bind(d.start_page)
        .bind(d.end_page)
        .bind(&d.raw_slice_pdf_path)
        .bind(&d.content_markdown)
        .execute(&mut *tx)
        .await?;

        let heading_hashes = "#".repeat((d.depth as usize + 1).clamp(2, 4));
        combined_markdown.push_str(&format!(
            "{heading_hashes} {} — {}\n\n{}\n\n",
            d.chapter_label, d.title, d.content_markdown
        ));

        for prob in &d.problems {
            let prob_id = Uuid::new_v4();
            let mut prompt_md = prob.prompt_markdown.clone();
            for fig in &cropped_figures {
                let global_token = format!("{{{{figure:{}}}}}", fig.global_key);
                let raw_token = format!("{{{{figure:{}}}}}", fig.figure_key);
                if prompt_md.contains(&global_token) {
                    prompt_md = prompt_md.replace(&global_token, &fig.markdown_embed);
                    figure_owners.insert(fig.id, (Some(d.id), Some(prob_id)));
                } else if !fig.figure_key.is_empty() && prompt_md.contains(&raw_token) {
                    prompt_md = prompt_md.replace(&raw_token, &fig.markdown_embed);
                    figure_owners.insert(fig.id, (Some(d.id), Some(prob_id)));
                }
            }
            if prompt_md.contains("{{figure:") {
                prompt_md = strip_unresolved_figure_tokens(&prompt_md);
            }

            sqlx::query(
                r#"
                INSERT INTO problems (
                    id, user_id, origin, textbook_id, textbook_section_id,
                    display_order, problem_type, difficulty, prompt_markdown,
                    choices_json, reference_solution_markdown, grading_rubric_markdown,
                    concept_tags, is_recommended, in_problem_bank
                )
                VALUES ($1, $2, 'textbook_extracted', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, FALSE, TRUE)
                "#,
            )
            .bind(prob_id)
            .bind(book.user_id)
            .bind(book.id)
            .bind(d.id)
            .bind(problem_order)
            .bind(normalize_problem_type(&prob.problem_type))
            .bind(normalize_difficulty(&prob.difficulty))
            .bind(&prompt_md)
            .bind(serde_json::to_value(&prob.choices)?)
            .bind(&prob.reference_solution_markdown)
            .bind(&prob.grading_rubric_markdown)
            .bind(serde_json::to_value(&prob.concept_tags)?)
            .execute(&mut *tx)
            .await?;

            problem_order += 1;
        }
    }

    for fig in &cropped_figures {
        let (sec_id, prob_id) = figure_owners.get(&fig.id).copied().unwrap_or((None, None));
        sqlx::query(
            r#"
            INSERT INTO textbook_figures (
                id, textbook_id, section_id, problem_id, page_number,
                figure_key, figure_label, caption_markdown, bbox_json, image_path, url_path
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            "#,
        )
        .bind(fig.id)
        .bind(book.id)
        .bind(sec_id)
        .bind(prob_id)
        .bind(fig.page_number)
        .bind(&fig.figure_key)
        .bind(&fig.figure_label)
        .bind(&fig.caption_markdown)
        .bind(serde_json::to_value(fig.bbox_1000)?)
        .bind(&fig.image_path)
        .bind(&fig.url_path)
        .execute(&mut *tx)
        .await?;
    }

    tokio::fs::create_dir_all(book_dir).await?;
    let extracted_md_path = book_dir.join("extracted.md");
    tokio::fs::write(&extracted_md_path, &combined_markdown).await?;

    let updated_row = sqlx::query(
        r#"
        UPDATE textbooks
        SET extraction_status = 'completed',
            completed_chunks = GREATEST(completed_chunks, total_chunks),
            extracted_markdown_path = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, user_id, title, source_filename, source_format, file_path,
                  extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        "#,
    )
    .bind(book.id)
    .bind(extracted_md_path.to_string_lossy().to_string())
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    map_textbook_row(&updated_row)
}

const FALLBACK_PAGES_PER_CHUNK: i32 = 12;

pub async fn extract_textbook_parallel(
    pool: &PgPool,
    storage_dir: &Path,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    textbook_id: Uuid,
    max_concurrency: usize,
) -> anyhow::Result<TextbookRecord> {
    let row = sqlx::query(
        r#"
        SELECT id, user_id, title, source_filename, source_format, file_path,
               extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        FROM textbooks
        WHERE id = $1
        "#,
    )
    .bind(textbook_id)
    .fetch_one(pool)
    .await?;
    let book = map_textbook_row(&row)?;

    let user_settings = get_user_settings(pool, book.user_id).await.ok();
    let model_override = user_settings
        .as_ref()
        .map(|s| s.subagent_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned);

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&book_dir).await?;

    let planned_chunks: Vec<PlannedChunk> = if book.source_format == "pdf" {
        plan_pdf_chunks(
            Path::new(&book.file_path),
            &book_dir,
            FALLBACK_PAGES_PER_CHUNK,
        )
        .await?
    } else {
        let raw = tokio::fs::read_to_string(&book.file_path).await?;
        split_markdown_into_chunks(&raw, 120)
            .into_iter()
            .map(PlannedChunk::InMemory)
            .collect()
    };

    let total_chunks = planned_chunks.len() as i32;
    if book.total_chunks > 0 && book.total_chunks != total_chunks {
        sqlx::query("DELETE FROM textbook_chunk_results WHERE textbook_id = $1")
            .bind(textbook_id)
            .execute(pool)
            .await?;
    }

    let checkpoint_rows = sqlx::query(
        "SELECT chunk_index, start_page, end_page, payload_json FROM textbook_chunk_results WHERE textbook_id = $1",
    )
    .bind(textbook_id)
    .fetch_all(pool)
    .await?;

    let mut completed_map: HashMap<usize, (Option<i32>, Option<i32>, ExtractedChunkPayload)> =
        HashMap::with_capacity(checkpoint_rows.len());
    for crow in checkpoint_rows {
        let cidx: i32 = crow.try_get("chunk_index")?;
        let sp: Option<i32> = crow.try_get("start_page")?;
        let ep: Option<i32> = crow.try_get("end_page")?;
        let pjson: Value = crow.try_get("payload_json")?;
        if let Ok(parsed) = serde_json::from_value::<ExtractedChunkPayload>(pjson) {
            completed_map.insert(cidx as usize, (sp, ep, parsed));
        }
    }

    sqlx::query(
        r#"
        UPDATE textbooks
        SET extraction_status = 'processing',
            total_chunks = $2,
            completed_chunks = $3,
            error_message = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(textbook_id)
    .bind(total_chunks)
    .bind(completed_map.len() as i32)
    .execute(pool)
    .await?;

    let extractor_skill = load_skill(skills_dir, "textbook-extractor")?;
    let system_prompt = compose_extractor_system_prompt(&[extractor_skill]);
    let schema = extraction_json_schema();
    let semaphore = Arc::new(Semaphore::new(max_concurrency.max(1)));

    let mut tasks = Vec::new();
    for planned in planned_chunks {
        let cidx = planned.index();
        if completed_map.contains_key(&cidx) {
            continue;
        }
        let (start_p, end_p) = planned.bounds();
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();
        let model_choice = model_override.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;
            let chunk = planned.materialize().await?;
            let img_map =
                format_page_image_index_map(chunk.start_page, chunk.page_images.len());
            let prompt_header = format!(
                "Extract word-for-word VERBATIM sections, figure+caption bounding boxes (`figures`), and verbatim practice problems from textbook chunk #{} (pages {:?}..={:?}).\n{}Keep the exact printed wording and language of the pages verbatim.\n\n---\n{}",
                chunk.chunk_index + 1,
                chunk.start_page,
                chunk.end_page,
                img_map,
                chunk.raw_text
            );
            let completion = rt
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: prompt_header,
                        images: chunk.page_images,
                    },
                    json_schema: Some(sch),
                    mcp_server_url: None,
                    model: model_choice,
                    effort: None,
                    autocompact_tokens: None,
                })
                .await?;

            let parsed = parse_chunk_payload(completion.structured_output, &completion.text)?;
            let serialized_payload = serde_json::to_value(&parsed)?;

            sqlx::query(
                r#"
                INSERT INTO textbook_chunk_results (textbook_id, chunk_index, start_page, end_page, payload_json)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (textbook_id, chunk_index)
                DO UPDATE SET payload_json = EXCLUDED.payload_json, created_at = NOW()
                "#,
            )
            .bind(textbook_id)
            .bind(cidx as i32)
            .bind(start_p)
            .bind(end_p)
            .bind(serialized_payload)
            .execute(&db)
            .await?;

            sqlx::query(
                r#"
                UPDATE textbooks
                SET completed_chunks = (SELECT COUNT(*)::INTEGER FROM textbook_chunk_results WHERE textbook_id = $1),
                    updated_at = NOW()
                WHERE id = $1
                "#,
            )
            .bind(textbook_id)
            .execute(&db)
            .await?;

            Ok::<(usize, Option<i32>, Option<i32>, ExtractedChunkPayload), anyhow::Error>((
                cidx, start_p, end_p, parsed,
            ))
        }));
    }

    let task_results = join_all(tasks).await;
    let mut first_error: Option<anyhow::Error> = None;

    for join_res in task_results {
        match join_res {
            Ok(Ok((cidx, sp, ep, payload))) => {
                completed_map.insert(cidx, (sp, ep, payload));
            }
            Ok(Err(err)) => {
                if first_error.is_none() {
                    first_error = Some(err);
                }
            }
            Err(join_err) => {
                if first_error.is_none() {
                    first_error = Some(join_err.into());
                }
            }
        }
    }

    if let Some(err) = first_error {
        let msg = err.to_string();
        let _ = sqlx::query(
            "UPDATE textbooks SET extraction_status = 'failed', error_message = $2, updated_at = NOW() WHERE id = $1",
        )
        .bind(textbook_id)
        .bind(&msg)
        .execute(pool)
        .await;
        return Err(err);
    }

    let mut ordered: Vec<(usize, Option<i32>, Option<i32>, ExtractedChunkPayload)> = completed_map
        .into_iter()
        .map(|(idx, (sp, ep, p))| (idx, sp, ep, p))
        .collect();
    ordered.sort_by_key(|(idx, _, _, _)| *idx);

    let cropped = crop_and_prepare_figures_from_chunks(&book, &book_dir, &mut ordered).await?;
    let mut drafts = consolidate_chunks(ordered);
    if book.source_format == "pdf" {
        let slices_dir = book_dir.join("slices");
        let _ = tokio::fs::create_dir_all(&slices_dir).await;
        for d in &mut drafts {
            if let (Some(sp), Some(ep)) = (d.start_page, d.end_page) {
                let slice_pdf_path = slices_dir.join(format!("sec_{}_p{sp}_{ep}.pdf", d.id));
                let _ =
                    slice_raw_pdf_range(Path::new(&book.file_path), &slice_pdf_path, sp, ep).await;
                if slice_pdf_path.exists() {
                    d.raw_slice_pdf_path = Some(slice_pdf_path.to_string_lossy().to_string());
                }
            }
        }
    }
    persist_consolidated_sections_and_problems(pool, &book, &book_dir, drafts, cropped).await
}

pub async fn resume_incomplete_textbooks(
    pool: &PgPool,
    storage_dir: &Path,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
) -> anyhow::Result<()> {
    let rows = sqlx::query(
        "SELECT id, user_id FROM textbooks WHERE extraction_status IN ('pending', 'processing') ORDER BY created_at ASC",
    )
    .fetch_all(pool)
    .await?;

    for row in rows {
        let book_id: Uuid = row.try_get("id")?;
        let user_id: Uuid = row.try_get("user_id")?;
        let concurrency = get_user_settings(pool, user_id)
            .await
            .map(|s| s.extraction_concurrency as usize)
            .unwrap_or(6);

        let bg_pool = pool.clone();
        let bg_storage = storage_dir.to_path_buf();
        let bg_skills = skills_dir.to_path_buf();
        let bg_runtime = runtime.clone();

        tokio::spawn(async move {
            if let Err(err) = extract_textbook_parallel(
                &bg_pool,
                &bg_storage,
                &bg_skills,
                bg_runtime,
                book_id,
                concurrency,
            )
            .await
            {
                tracing::error!("textbook extraction failed for {}: {}", book_id, err);
            }
        });
    }

    Ok(())
}

pub async fn delete_textbook(
    pool: &PgPool,
    storage_dir: &Path,
    user_id: Uuid,
    textbook_id: Uuid,
) -> anyhow::Result<()> {
    sqlx::query("DELETE FROM textbooks WHERE id = $1 AND user_id = $2")
        .bind(textbook_id)
        .bind(user_id)
        .execute(pool)
        .await?;

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    let _ = tokio::fs::remove_dir_all(book_dir).await;

    Ok(())
}

pub async fn list_textbooks(pool: &PgPool, user_id: Uuid) -> anyhow::Result<Vec<TextbookRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, user_id, title, source_filename, source_format, file_path,
               extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        FROM textbooks
        WHERE user_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    rows.iter().map(map_textbook_row).collect()
}

pub async fn list_textbook_sections(
    pool: &PgPool,
    textbook_id: Uuid,
) -> anyhow::Result<Vec<TextbookSectionRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, textbook_id, parent_section_id, section_index, depth, section_kind,
               chapter_label, title, start_page, end_page, raw_slice_pdf_path, content_markdown
        FROM textbook_sections
        WHERE textbook_id = $1
        ORDER BY section_index ASC
        "#,
    )
    .bind(textbook_id)
    .fetch_all(pool)
    .await?;

    let mut items = Vec::with_capacity(rows.len());
    for row in rows {
        items.push(TextbookSectionRecord {
            id: row.try_get("id")?,
            textbook_id: row.try_get("textbook_id")?,
            parent_section_id: row.try_get("parent_section_id")?,
            section_index: row.try_get("section_index")?,
            depth: row.try_get("depth")?,
            section_kind: row.try_get("section_kind")?,
            chapter_label: row.try_get("chapter_label")?,
            title: row.try_get("title")?,
            start_page: row.try_get("start_page")?,
            end_page: row.try_get("end_page")?,
            raw_slice_pdf_path: row.try_get("raw_slice_pdf_path")?,
            content_markdown: row.try_get("content_markdown")?,
        });
    }
    Ok(items)
}

pub async fn slice_raw_pdf_range(
    pdf_path: &Path,
    out_slice_path: &Path,
    start_page: i32,
    end_page: i32,
) -> anyhow::Result<()> {
    if let Some(parent) = out_slice_path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    let tmp_dir = out_slice_path
        .parent()
        .unwrap_or_else(|| Path::new("/tmp"))
        .join(format!("pdfsep_{}", Uuid::new_v4()));
    tokio::fs::create_dir_all(&tmp_dir).await?;

    let pattern = tmp_dir.join("page_%05d.pdf");
    let sep_out = Command::new("pdfseparate")
        .args([
            "-f",
            &start_page.max(1).to_string(),
            "-l",
            &end_page.max(start_page).to_string(),
            &pdf_path.to_string_lossy(),
            &pattern.to_string_lossy(),
        ])
        .output()
        .await
        .context("failed to run pdfseparate")?;

    if !sep_out.status.success() {
        let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
        anyhow::bail!(
            "pdfseparate failed: {}",
            String::from_utf8_lossy(&sep_out.stderr)
        );
    }

    let mut page_files: Vec<PathBuf> = Vec::new();
    let mut entries = tokio::fs::read_dir(&tmp_dir).await?;
    while let Some(entry) = entries.next_entry().await? {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("page_") && name.ends_with(".pdf") {
            page_files.push(entry.path());
        }
    }
    page_files.sort();

    if page_files.is_empty() {
        let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
        anyhow::bail!("pdfseparate produced 0 page files");
    }

    if page_files.len() == 1 {
        tokio::fs::copy(&page_files[0], out_slice_path).await?;
    } else {
        let mut unite = Command::new("pdfunite");
        for pf in &page_files {
            unite.arg(pf);
        }
        unite.arg(out_slice_path);
        let unite_out = unite.output().await.context("failed to run pdfunite")?;
        if !unite_out.status.success() {
            let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
            anyhow::bail!(
                "pdfunite failed: {}",
                String::from_utf8_lossy(&unite_out.stderr)
            );
        }
    }

    let _ = tokio::fs::remove_dir_all(&tmp_dir).await;
    Ok(())
}

pub async fn inspect_raw_pdf_pages_data(
    pool: &PgPool,
    storage_dir: &Path,
    textbook_id: Uuid,
    start_page: i32,
    end_page: i32,
    include_images: bool,
) -> anyhow::Result<(Value, Vec<ImageAttachment>)> {
    let row = sqlx::query("SELECT title, source_format, file_path FROM textbooks WHERE id = $1")
        .bind(textbook_id)
        .fetch_one(pool)
        .await?;
    let title: String = row.try_get("title")?;
    let source_format: String = row.try_get("source_format")?;
    let file_path: String = row.try_get("file_path")?;

    if source_format != "pdf" {
        let raw = tokio::fs::read_to_string(&file_path).await?;
        let lines: Vec<&str> = raw.lines().collect();
        let total_lines = lines.len() as i32;
        let s_idx = (start_page.max(1) - 1) as usize;
        let e_idx = (end_page.max(start_page) as usize).min(lines.len());
        let excerpt = if s_idx < lines.len() {
            lines[s_idx..e_idx].join("\n")
        } else {
            String::new()
        };
        return Ok((
            json!({
                "textbook_id": textbook_id,
                "title": title,
                "source_format": source_format,
                "total_pages": total_lines,
                "inspected_range": [start_page, end_page],
                "raw_text": excerpt,
            }),
            Vec::new(),
        ));
    }

    let pdf_path = Path::new(&file_path);
    let info_out = Command::new("pdfinfo").arg(pdf_path).output().await?;
    let info_str = String::from_utf8_lossy(&info_out.stdout);
    let total_pages = info_str
        .lines()
        .find_map(|l| {
            l.strip_prefix("Pages:")
                .and_then(|r| r.trim().parse::<i32>().ok())
        })
        .unwrap_or(1)
        .max(1);

    let clamped_start = start_page.clamp(1, total_pages);
    let clamped_end = end_page.clamp(clamped_start, (clamped_start + 11).min(total_pages));

    let work_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&work_dir).await?;

    if include_images {
        let rendered =
            render_single_pdf_chunk(pdf_path, &work_dir, 9999, clamped_start, clamped_end).await?;
        Ok((
            json!({
                "textbook_id": textbook_id,
                "title": title,
                "source_format": "pdf",
                "raw_pdf_path": file_path,
                "total_pages": total_pages,
                "inspected_range": [clamped_start, clamped_end],
                "raw_text": rendered.raw_text,
                "returned_image_count": rendered.page_images.len(),
            }),
            rendered.page_images,
        ))
    } else {
        let text_out = Command::new("pdftotext")
            .args([
                "-f",
                &clamped_start.to_string(),
                "-l",
                &clamped_end.to_string(),
                &pdf_path.to_string_lossy(),
                "-",
            ])
            .output()
            .await?;
        let raw_text = String::from_utf8_lossy(&text_out.stdout).to_string();
        Ok((
            json!({
                "textbook_id": textbook_id,
                "title": title,
                "source_format": "pdf",
                "raw_pdf_path": file_path,
                "total_pages": total_pages,
                "inspected_range": [clamped_start, clamped_end],
                "raw_text": raw_text,
                "returned_image_count": 0,
            }),
            Vec::new(),
        ))
    }
}

pub async fn dispatch_pdf_slices_subagents(
    pool: &PgPool,
    storage_dir: &Path,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    textbook_id: Uuid,
    slices: Vec<PdfSliceSpec>,
) -> anyhow::Result<Value> {
    if slices.is_empty() {
        anyhow::bail!("slices must not be empty");
    }

    let row = sqlx::query(
        r#"
        SELECT id, user_id, title, source_filename, source_format, file_path,
               extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        FROM textbooks
        WHERE id = $1
        "#,
    )
    .bind(textbook_id)
    .fetch_one(pool)
    .await?;
    let book = map_textbook_row(&row)?;

    let user_settings = get_user_settings(pool, book.user_id).await.ok();
    let concurrency = user_settings
        .as_ref()
        .map(|s| s.extraction_concurrency as usize)
        .unwrap_or(6)
        .max(1);
    let subagent_model = user_settings
        .as_ref()
        .map(|s| s.subagent_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned)
        .or_else(|| Some("sonnet".to_string()));
    let autocompact = user_settings
        .as_ref()
        .map(|s| s.context_window_tokens as u32);

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    let slices_dir = book_dir.join("slices");
    tokio::fs::create_dir_all(&slices_dir).await?;

    sqlx::query("DELETE FROM textbook_chunk_results WHERE textbook_id = $1")
        .bind(textbook_id)
        .execute(pool)
        .await?;

    let total_slices = slices.len() as i32;
    sqlx::query(
        r#"
        UPDATE textbooks
        SET extraction_status = 'processing',
            total_chunks = $2,
            completed_chunks = 0,
            error_message = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(textbook_id)
    .bind(total_slices)
    .execute(pool)
    .await?;

    let extractor_skill = load_skill(skills_dir, "textbook-extractor")?;
    let system_prompt = compose_extractor_system_prompt(&[extractor_skill]);
    let schema = extraction_json_schema();
    let semaphore = Arc::new(Semaphore::new(concurrency));

    let mut slice_paths_by_idx: HashMap<usize, String> = HashMap::new();
    let mut tasks = Vec::with_capacity(slices.len());

    for (idx, spec) in slices.into_iter().enumerate() {
        let sp = spec.start_page.max(1);
        let ep = spec.end_page.max(sp);
        let slice_pdf_path = slices_dir.join(format!("slice_{idx:03}_p{sp}_{ep}.pdf"));
        if book.source_format == "pdf" {
            let _ = slice_raw_pdf_range(Path::new(&book.file_path), &slice_pdf_path, sp, ep).await;
            if slice_pdf_path.exists() {
                slice_paths_by_idx.insert(idx, slice_pdf_path.to_string_lossy().to_string());
            }
        }

        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();
        let pdf_path = PathBuf::from(&book.file_path);
        let wdir = book_dir.clone();
        let sub_model = subagent_model.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;
            let chunk = render_single_pdf_chunk(&pdf_path, &wdir, idx, sp, ep).await?;
            let img_map =
                format_page_image_index_map(chunk.start_page, chunk.page_images.len());
            let hint_line = format!(
                "Orchestrator Slice Hint — Expected Label: `{}`, Title Hint: `{}`, Kind: `{:?}`, Pages: {:?}..={:?}",
                spec.label, spec.title_hint, spec.section_kind, chunk.start_page, chunk.end_page
            );
            let prompt_header = format!(
                "Extract word-for-word VERBATIM sections, figure+caption bounding boxes (`figures`), and verbatim practice problems from textbook chunk #{} (pages {:?}..={:?}).\n{}\n{}Keep the exact printed wording and language of the pages verbatim.\n\n---\n{}",
                idx + 1,
                chunk.start_page,
                chunk.end_page,
                hint_line,
                img_map,
                chunk.raw_text
            );

            let completion = rt
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: prompt_header,
                        images: chunk.page_images,
                    },
                    json_schema: Some(sch),
                    mcp_server_url: None,
                    model: sub_model,
                    effort: None,
                    autocompact_tokens: autocompact,
                })
                .await?;

            let parsed = parse_chunk_payload(completion.structured_output, &completion.text)?;
            let serialized = serde_json::to_value(&parsed)?;

            sqlx::query(
                r#"
                INSERT INTO textbook_chunk_results (textbook_id, chunk_index, start_page, end_page, payload_json)
                VALUES ($1, $2, $3, $4, $5)
                ON CONFLICT (textbook_id, chunk_index)
                DO UPDATE SET payload_json = EXCLUDED.payload_json, created_at = NOW()
                "#,
            )
            .bind(textbook_id)
            .bind(idx as i32)
            .bind(Some(sp))
            .bind(Some(ep))
            .bind(serialized)
            .execute(&db)
            .await?;

            sqlx::query(
                r#"
                UPDATE textbooks
                SET completed_chunks = (SELECT COUNT(*)::INTEGER FROM textbook_chunk_results WHERE textbook_id = $1),
                    updated_at = NOW()
                WHERE id = $1
                "#,
            )
            .bind(textbook_id)
            .execute(&db)
            .await?;

            Ok::<(usize, Option<i32>, Option<i32>, ExtractedChunkPayload), anyhow::Error>((
                idx,
                Some(sp),
                Some(ep),
                parsed,
            ))
        }));
    }

    let joined = join_all(tasks).await;
    let mut ordered = Vec::with_capacity(joined.len());
    let mut slice_ranges: Vec<(i32, i32, String)> = Vec::new();
    for res in joined {
        let (idx, sp, ep, payload) = res??;
        if let (Some(s), Some(e), Some(p)) = (sp, ep, slice_paths_by_idx.get(&idx)) {
            slice_ranges.push((s, e, p.clone()));
        }
        ordered.push((idx, sp, ep, payload));
    }
    ordered.sort_by_key(|(idx, _, _, _)| *idx);

    let cropped = crop_and_prepare_figures_from_chunks(&book, &book_dir, &mut ordered).await?;
    let mut drafts = consolidate_chunks(ordered);
    for d in &mut drafts {
        if let (Some(sp), Some(ep)) = (d.start_page, d.end_page) {
            if let Some((_, _, path)) = slice_ranges.iter().find(|(s, e, _)| *s <= ep && *e >= sp) {
                d.raw_slice_pdf_path = Some(path.clone());
            }
        }
    }

    let _ =
        persist_consolidated_sections_and_problems(pool, &book, &book_dir, drafts, cropped).await?;
    let sections = list_textbook_sections(pool, textbook_id).await?;
    let figure_count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM textbook_figures WHERE textbook_id = $1")
            .bind(textbook_id)
            .fetch_one(pool)
            .await?;
    let problem_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM problems WHERE textbook_id = $1 AND origin = 'textbook_extracted'",
    )
    .bind(textbook_id)
    .fetch_one(pool)
    .await?;

    let summary_sections: Vec<Value> = sections
        .iter()
        .map(|s| {
            json!({
                "id": s.id,
                "parent_section_id": s.parent_section_id,
                "depth": s.depth,
                "section_kind": s.section_kind,
                "chapter_label": s.chapter_label,
                "title": s.title,
                "start_page": s.start_page,
                "end_page": s.end_page,
                "raw_slice_pdf_path": s.raw_slice_pdf_path,
                "markdown_chars": s.content_markdown.len(),
            })
        })
        .collect();

    Ok(json!({
        "textbook_id": textbook_id,
        "extracted_problem_count": problem_count,
        "cropped_figure_count": figure_count,
        "sections": summary_sections,
    }))
}

pub async fn patch_textbook_outline_data(
    pool: &PgPool,
    storage_dir: &Path,
    textbook_id: Uuid,
    updates: Vec<SectionOutlinePatch>,
) -> anyhow::Result<Value> {
    for patch in &updates {
        if let Some(label) = &patch.chapter_label {
            sqlx::query("UPDATE textbook_sections SET chapter_label = $2 WHERE id = $1 AND textbook_id = $3")
                .bind(patch.section_id)
                .bind(label.trim())
                .bind(textbook_id)
                .execute(pool)
                .await?;
        }
        if let Some(title) = &patch.title {
            sqlx::query(
                "UPDATE textbook_sections SET title = $2 WHERE id = $1 AND textbook_id = $3",
            )
            .bind(patch.section_id)
            .bind(title.trim())
            .bind(textbook_id)
            .execute(pool)
            .await?;
        }
        if let Some(depth) = patch.depth {
            sqlx::query(
                "UPDATE textbook_sections SET depth = $2 WHERE id = $1 AND textbook_id = $3",
            )
            .bind(patch.section_id)
            .bind(depth.clamp(1, 3))
            .bind(textbook_id)
            .execute(pool)
            .await?;
        }
        if let Some(kind) = &patch.section_kind {
            sqlx::query(
                "UPDATE textbook_sections SET section_kind = $2 WHERE id = $1 AND textbook_id = $3",
            )
            .bind(patch.section_id)
            .bind(kind.trim())
            .bind(textbook_id)
            .execute(pool)
            .await?;
        }
        if patch.parent_section_id.is_some() {
            sqlx::query("UPDATE textbook_sections SET parent_section_id = $2 WHERE id = $1 AND textbook_id = $3")
                .bind(patch.section_id)
                .bind(patch.parent_section_id)
                .bind(textbook_id)
                .execute(pool)
                .await?;
        }
    }

    let book_title: String = sqlx::query_scalar("SELECT title FROM textbooks WHERE id = $1")
        .bind(textbook_id)
        .fetch_one(pool)
        .await?;
    let sections = list_textbook_sections(pool, textbook_id).await?;
    let mut combined = format!("# {book_title}\n\n");
    for s in &sections {
        let hashes = "#".repeat((s.depth as usize + 1).clamp(2, 4));
        combined.push_str(&format!(
            "{hashes} {} — {}\n\n{}\n\n",
            s.chapter_label, s.title, s.content_markdown
        ));
    }

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&book_dir).await?;
    let md_path = book_dir.join("extracted.md");
    tokio::fs::write(&md_path, &combined).await?;

    sqlx::query(
        "UPDATE textbooks SET extraction_status = 'completed', extracted_markdown_path = $2, updated_at = NOW() WHERE id = $1",
    )
    .bind(textbook_id)
    .bind(md_path.to_string_lossy().to_string())
    .execute(pool)
    .await?;

    Ok(json!({
        "textbook_id": textbook_id,
        "patched_count": updates.len(),
        "total_sections": sections.len(),
        "status": "completed",
    }))
}

pub async fn orchestrate_textbook_extraction(
    pool: &PgPool,
    storage_dir: &Path,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    textbook_id: Uuid,
) -> anyhow::Result<TextbookRecord> {
    let row = sqlx::query(
        r#"
        SELECT id, user_id, title, source_filename, source_format, file_path,
               extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        FROM textbooks
        WHERE id = $1
        "#,
    )
    .bind(textbook_id)
    .fetch_one(pool)
    .await?;
    let book = map_textbook_row(&row)?;

    let user_settings = get_user_settings(pool, book.user_id).await.ok();
    let concurrency = user_settings
        .as_ref()
        .map(|s| s.extraction_concurrency as usize)
        .unwrap_or(6)
        .max(1);

    if book.source_format != "pdf" {
        return extract_textbook_parallel(
            pool,
            storage_dir,
            skills_dir,
            runtime,
            textbook_id,
            concurrency,
        )
        .await;
    }

    let main_model = user_settings
        .as_ref()
        .map(|s| s.main_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned)
        .or_else(|| Some("opus".to_string()));
    let autocompact = user_settings
        .as_ref()
        .map(|s| s.context_window_tokens as u32)
        .or(Some(800_000));

    let orch_skill = load_skill(skills_dir, "textbook-orchestrator")?;
    let system_prompt = compose_extractor_system_prompt(&[orch_skill]);

    let prompt = format!(
        "Orchestrate extraction for uploaded PDF textbook.\nTextbook ID: {}\nTitle: {}\nSource Filename: {}\n\nStep 1: Call `inspect_raw_pdf_pages` on the opening pages to read the Table of Contents and total page count.\nStep 2: Plan logical chapter/section slices and call `dispatch_pdf_extraction_subagents`.\nStep 3: Review the consolidated outline and call `review_and_patch_textbook_outline` to finalize.",
        book.id, book.title, book.source_filename
    );

    sqlx::query(
        "UPDATE textbooks SET extraction_status = 'processing', error_message = NULL, updated_at = NOW() WHERE id = $1",
    )
    .bind(textbook_id)
    .execute(pool)
    .await?;

    let run_res = runtime
        .run(AgentInvocation {
            system_prompt,
            input: AgentPromptInput {
                text: prompt,
                images: Vec::new(),
            },
            json_schema: None,
            mcp_server_url,
            model: main_model,
            effort: None,
            autocompact_tokens: autocompact,
        })
        .await;

    if let Err(err) = run_res {
        let msg = err.to_string();
        let _ = sqlx::query(
            "UPDATE textbooks SET extraction_status = 'failed', error_message = $2, updated_at = NOW() WHERE id = $1",
        )
        .bind(textbook_id)
        .bind(&msg)
        .execute(pool)
        .await;
        return Err(err);
    }

    let existing_sections: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM textbook_sections WHERE textbook_id = $1")
            .bind(textbook_id)
            .fetch_one(pool)
            .await?;

    if existing_sections == 0 {
        return extract_textbook_parallel(
            pool,
            storage_dir,
            skills_dir,
            runtime,
            textbook_id,
            concurrency,
        )
        .await;
    }

    let updated_row = sqlx::query(
        r#"
        UPDATE textbooks
        SET extraction_status = 'completed',
            completed_chunks = GREATEST(completed_chunks, total_chunks),
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, user_id, title, source_filename, source_format, file_path,
                  extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        "#,
    )
    .bind(textbook_id)
    .fetch_one(pool)
    .await?;

    map_textbook_row(&updated_row)
}
