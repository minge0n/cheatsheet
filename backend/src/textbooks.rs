use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, ImageAttachment};
use crate::db::get_user_settings;
use crate::skills::{compose_system_prompt, load_skill, OutputLanguage, PromptLanguageContract};
use anyhow::Context;
use base64::Engine;
use futures::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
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
            } => render_single_pdf_chunk(&pdf_path, &work_dir, chunk_index, start_page, end_page).await,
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
    pub section_index: i32,
    pub chapter_label: String,
    pub title: String,
    pub start_page: Option<i32>,
    pub end_page: Option<i32>,
    pub content_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedChunkPayload {
    #[serde(default)]
    sections: Vec<ExtractedSectionItem>,
    #[serde(default)]
    problems: Vec<ExtractedProblemItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ExtractedSectionItem {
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

pub fn split_markdown_into_chunks(raw: &str, max_chars_per_chunk: usize) -> Vec<TextbookChunkInput> {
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
            if name.starts_with(&prefix_match) && (name.ends_with(".jpg") || name.ends_with(".jpeg")) {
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
    register_uploaded_textbook_from_temp_file(pool, storage_dir, user_id, title, filename, &temp_file)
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
            "sections": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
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
    let pages_per_chunk = user_settings
        .as_ref()
        .map(|s| s.pages_per_chunk)
        .unwrap_or(8);
    let model_override = user_settings
        .as_ref()
        .map(|s| s.extraction_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned);

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&book_dir).await?;

    let planned_chunks: Vec<PlannedChunk> = if book.source_format == "pdf" {
        plan_pdf_chunks(Path::new(&book.file_path), &book_dir, pages_per_chunk).await?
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
    let system_prompt = compose_system_prompt(
        "You are a precise academic textbook extraction agent. Preserve the source textbook's exact language for section titles, prose, and problem statements while normalizing all mathematical expressions into clean LaTeX.",
        &[extractor_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::En,
            preserve_english_terms: true,
        },
        None,
        None,
    );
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
            let prompt_header = format!(
                "Extract structured sections and unsolved practice problems from textbook chunk #{} (pages {:?}..={:?}).\n\n---\n{}",
                chunk.chunk_index + 1,
                chunk.start_page,
                chunk.end_page,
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
            .bind(cidx as i32)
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

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM textbook_sections WHERE textbook_id = $1")
        .bind(textbook_id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("DELETE FROM problems WHERE textbook_id = $1 AND origin = 'textbook_extracted'")
        .bind(textbook_id)
        .execute(&mut *tx)
        .await?;

    let mut combined_markdown = format!("# {}\n\n", book.title);
    let mut section_counter = 0i32;
    let mut problem_order = 0i32;

    for (chunk_idx, default_start, default_end, payload) in ordered {
        let mut last_section_id = None;
        let sections_to_insert = if payload.sections.is_empty() {
            vec![ExtractedSectionItem {
                chapter_label: format!("Part {}", chunk_idx + 1),
                title: format!("Section {}", chunk_idx + 1),
                start_page: default_start,
                end_page: default_end,
                content_markdown: String::new(),
            }]
        } else {
            payload.sections
        };

        for sec in sections_to_insert {
            let sec_id = Uuid::new_v4();
            let s_page = sec.start_page.or(default_start);
            let e_page = sec.end_page.or(default_end);

            sqlx::query(
                r#"
                INSERT INTO textbook_sections (
                    id, textbook_id, section_index, chapter_label, title, start_page, end_page, content_markdown
                )
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                "#,
            )
            .bind(sec_id)
            .bind(textbook_id)
            .bind(section_counter)
            .bind(&sec.chapter_label)
            .bind(&sec.title)
            .bind(s_page)
            .bind(e_page)
            .bind(&sec.content_markdown)
            .execute(&mut *tx)
            .await?;

            combined_markdown.push_str(&format!(
                "## {} — {}\n\n{}\n\n",
                sec.chapter_label, sec.title, sec.content_markdown
            ));

            last_section_id = Some(sec_id);
            section_counter += 1;
        }

        for prob in payload.problems {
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
            .bind(Uuid::new_v4())
            .bind(book.user_id)
            .bind(textbook_id)
            .bind(last_section_id)
            .bind(problem_order)
            .bind(normalize_problem_type(&prob.problem_type))
            .bind(normalize_difficulty(&prob.difficulty))
            .bind(&prob.prompt_markdown)
            .bind(serde_json::to_value(&prob.choices)?)
            .bind(&prob.reference_solution_markdown)
            .bind(&prob.grading_rubric_markdown)
            .bind(serde_json::to_value(&prob.concept_tags)?)
            .execute(&mut *tx)
            .await?;

            problem_order += 1;
        }
    }

    let extracted_md_path = book_dir.join("extracted.md");
    tokio::fs::write(&extracted_md_path, &combined_markdown).await?;

    let updated_row = sqlx::query(
        r#"
        UPDATE textbooks
        SET extraction_status = 'completed',
            completed_chunks = total_chunks,
            extracted_markdown_path = $2,
            updated_at = NOW()
        WHERE id = $1
        RETURNING id, user_id, title, source_filename, source_format, file_path,
                  extracted_markdown_path, extraction_status, total_chunks, completed_chunks, error_message
        "#,
    )
    .bind(textbook_id)
    .bind(extracted_md_path.to_string_lossy().to_string())
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    map_textbook_row(&updated_row)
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
        SELECT id, textbook_id, section_index, chapter_label, title, start_page, end_page, content_markdown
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
            section_index: row.try_get("section_index")?,
            chapter_label: row.try_get("chapter_label")?,
            title: row.try_get("title")?,
            start_page: row.try_get("start_page")?,
            end_page: row.try_get("end_page")?,
            content_markdown: row.try_get("content_markdown")?,
        });
    }
    Ok(items)
}
