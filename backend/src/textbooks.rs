use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, ImageAttachment};
use crate::skills::{compose_system_prompt, load_skill, OutputLanguage, PromptLanguageContract};
use anyhow::Context;
use base64::Engine;
use futures::future::try_join_all;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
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

#[derive(Debug, Clone, Deserialize)]
struct ExtractedChunkPayload {
    #[serde(default)]
    sections: Vec<ExtractedSectionItem>,
    #[serde(default)]
    problems: Vec<ExtractedProblemItem>,
}

#[derive(Debug, Clone, Deserialize)]
struct ExtractedSectionItem {
    chapter_label: String,
    title: String,
    start_page: Option<i32>,
    end_page: Option<i32>,
    content_markdown: String,
}

#[derive(Debug, Clone, Deserialize)]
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

async fn extract_pdf_into_chunks(
    pdf_path: &Path,
    work_dir: &Path,
    pages_per_chunk: i32,
) -> anyhow::Result<Vec<TextbookChunkInput>> {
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
    let mut chunks = Vec::new();
    let mut start_page = 1;
    let mut chunk_index = 0usize;

    while start_page <= total_pages {
        let end_page = (start_page + step - 1).min(total_pages);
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

        let img_prefix = work_dir.join(format!("chunk_{chunk_index}"));
        let _ = Command::new("pdftoppm")
            .args([
                "-png",
                "-r",
                "125",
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
            let prefix_name = format!("chunk_{chunk_index}-");
            let mut matched_paths: Vec<PathBuf> = Vec::new();
            while let Ok(Some(entry)) = entries.next_entry().await {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with(&prefix_name) && name.ends_with(".png") {
                    matched_paths.push(entry.path());
                }
            }
            matched_paths.sort();
            for img_path in matched_paths {
                if let Ok(bytes) = tokio::fs::read(&img_path).await {
                    page_images.push(ImageAttachment {
                        media_type: "image/png".to_string(),
                        base64_data: base64::engine::general_purpose::STANDARD.encode(&bytes),
                    });
                }
                let _ = tokio::fs::remove_file(&img_path).await;
            }
        }

        chunks.push(TextbookChunkInput {
            chunk_index,
            start_page: Some(start_page),
            end_page: Some(end_page),
            raw_text,
            page_images,
        });

        start_page = end_page + 1;
        chunk_index += 1;
    }

    Ok(chunks)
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

fn parse_chunk_payload(structured: Option<Value>, fallback_text: &str) -> anyhow::Result<ExtractedChunkPayload> {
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

    let book_dir = storage_dir.join("textbooks").join(textbook_id.to_string());
    tokio::fs::create_dir_all(&book_dir).await?;

    let chunks = if book.source_format == "pdf" {
        extract_pdf_into_chunks(Path::new(&book.file_path), &book_dir, 4).await?
    } else {
        let raw = tokio::fs::read_to_string(&book.file_path).await?;
        split_markdown_into_chunks(&raw, 120)
    };

    let total_chunks = chunks.len() as i32;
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
    .bind(total_chunks)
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

    let mut tasks = Vec::with_capacity(chunks.len());
    for chunk in chunks {
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;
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
                    model: None,
                })
                .await?;

            let parsed = parse_chunk_payload(completion.structured_output, &completion.text)?;

            sqlx::query(
                "UPDATE textbooks SET completed_chunks = completed_chunks + 1, updated_at = NOW() WHERE id = $1",
            )
            .bind(textbook_id)
            .execute(&db)
            .await?;

            Ok::<(usize, Option<i32>, Option<i32>, ExtractedChunkPayload), anyhow::Error>((
                chunk.chunk_index,
                chunk.start_page,
                chunk.end_page,
                parsed,
            ))
        }));
    }

    let joined = match try_join_all(tasks).await {
        Ok(results) => {
            let mut unwrapped = Vec::with_capacity(results.len());
            for item in results {
                match item {
                    Ok(ok_chunk) => unwrapped.push(ok_chunk),
                    Err(err) => {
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
                }
            }
            unwrapped
        }
        Err(join_err) => {
            let msg = join_err.to_string();
            let _ = sqlx::query(
                "UPDATE textbooks SET extraction_status = 'failed', error_message = $2, updated_at = NOW() WHERE id = $1",
            )
            .bind(textbook_id)
            .bind(&msg)
            .execute(pool)
            .await;
            return Err(join_err.into());
        }
    };

    let mut ordered = joined;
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
