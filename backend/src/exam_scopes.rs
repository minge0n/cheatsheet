use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime};
use crate::db::get_user_settings;
use crate::scratchpad::{ScratchpadScope, get_or_create_scratchpad};
use crate::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill};
use futures::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::Arc;
use tokio::sync::{Mutex, Semaphore};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamScopeSourceInput {
    pub textbook_id: Uuid,
    pub section_id: Option<Uuid>,
    pub start_page: Option<i32>,
    pub end_page: Option<i32>,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreateExamScopeInput {
    pub title: String,
    pub description: String,
    pub output_language: String,
    pub preserve_english_terms: bool,
    pub sources: Vec<ExamScopeSourceInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ExamScopeRecord {
    pub id: Uuid,
    pub user_id: Uuid,
    pub title: String,
    pub description: String,
    pub output_language: String,
    pub preserve_english_terms: bool,
    pub onboarding_completed: bool,
    pub generation_status: String,
    pub total_units: i32,
    pub completed_units: i32,
    pub generation_error: Option<String>,
    pub onboarding_session_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlannedStudyUnitSpec {
    pub unit_index: i32,
    pub title: String,
    #[serde(default)]
    pub section_ids: Vec<Uuid>,
    #[serde(default)]
    pub problem_ids: Vec<Uuid>,
    #[serde(default)]
    pub authoring_brief: String,
}

#[derive(Debug, Deserialize)]
struct SingleSubagentUnitPayload {
    title: String,
    content_markdown: String,
    #[serde(default)]
    recommended_problem_ids: Vec<RecommendedProblemItem>,
}

#[derive(Debug, Deserialize)]
struct GeneratedScopeUnitsPayload {
    units: Vec<GeneratedUnitItem>,
}

#[derive(Debug, Deserialize)]
struct GeneratedUnitItem {
    title: String,
    content_markdown: String,
    #[serde(default)]
    recommended_problem_ids: Vec<RecommendedProblemItem>,
}

#[derive(Debug, Deserialize)]
struct RecommendedProblemItem {
    problem_id: String,
    reason: String,
}

#[derive(Debug, Clone)]
struct ProblemToLocalize {
    id: Uuid,
    prompt_markdown: String,
    choices: Vec<String>,
    reference_solution_markdown: String,
    grading_rubric_markdown: String,
}

#[derive(Debug, Deserialize)]
struct LocalizedProblemsPayload {
    localized_problems: Vec<LocalizedProblemItem>,
}

#[derive(Debug, Deserialize)]
struct LocalizedProblemItem {
    id: String,
    prompt_markdown: String,
    #[serde(default)]
    choices: Vec<String>,
    reference_solution_markdown: String,
    grading_rubric_markdown: String,
}

#[derive(Debug, Clone)]
struct SelectedSectionRow {
    textbook_id: Uuid,
    textbook_title: String,
    section_id: Option<Uuid>,
    root_group_key: String,
    group_title: String,
    depth: i32,
    section_index: i32,
    chapter_label: Option<String>,
    section_title: Option<String>,
    content_markdown: Option<String>,
    start_page: Option<i32>,
    end_page: Option<i32>,
    note: String,
}

#[derive(Debug, Clone)]
struct ScopeProblemSummary {
    id: Uuid,
    textbook_id: Option<Uuid>,
    textbook_section_id: Option<Uuid>,
    prompt_markdown: String,
    difficulty: String,
    concept_tags: Value,
}

#[derive(Debug, Clone)]
struct UnitBlueprint {
    blueprint_index: usize,
    fallback_title: String,
    source_context: String,
    problems: Vec<ScopeProblemSummary>,
}

async fn map_scope_row(
    pool: &PgPool,
    row: &sqlx::postgres::PgRow,
) -> anyhow::Result<ExamScopeRecord> {
    let scope_id: Uuid = row.try_get("id")?;
    let onboarding_session_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM chat_sessions WHERE exam_scope_id = $1 AND session_kind = 'onboarding' ORDER BY created_at ASC LIMIT 1",
    )
    .bind(scope_id)
    .fetch_optional(pool)
    .await?;

    Ok(ExamScopeRecord {
        id: scope_id,
        user_id: row.try_get("user_id")?,
        title: row.try_get("title")?,
        description: row.try_get("description")?,
        output_language: row.try_get("output_language")?,
        preserve_english_terms: row.try_get("preserve_english_terms")?,
        onboarding_completed: row.try_get("onboarding_completed")?,
        generation_status: row.try_get("generation_status")?,
        total_units: row.try_get("total_units").unwrap_or(0),
        completed_units: row.try_get("completed_units").unwrap_or(0),
        generation_error: row.try_get("generation_error").ok().flatten(),
        onboarding_session_id,
    })
}

pub async fn create_exam_scope(
    pool: &PgPool,
    user_id: Uuid,
    input: CreateExamScopeInput,
) -> anyhow::Result<ExamScopeRecord> {
    let lang = if input.output_language == "en" {
        "en"
    } else {
        "ko"
    };
    let scope_id = Uuid::new_v4();

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO exam_scopes (
            id, user_id, title, description, output_language, preserve_english_terms,
            onboarding_completed, generation_status, total_units, completed_units, generation_error
        )
        VALUES ($1, $2, $3, $4, $5, $6, FALSE, 'onboarding', 0, 0, NULL)
        "#,
    )
    .bind(scope_id)
    .bind(user_id)
    .bind(input.title.trim())
    .bind(input.description.trim())
    .bind(lang)
    .bind(input.preserve_english_terms)
    .execute(&mut *tx)
    .await?;

    for src in &input.sources {
        sqlx::query(
            r#"
            INSERT INTO exam_scope_sources (
                id, exam_scope_id, textbook_id, section_id, start_page, end_page, note
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(scope_id)
        .bind(src.textbook_id)
        .bind(src.section_id)
        .bind(src.start_page)
        .bind(src.end_page)
        .bind(src.note.trim())
        .execute(&mut *tx)
        .await?;
    }

    let onboarding_title = if lang == "en" {
        "Level Check & Scope Onboarding"
    } else {
        "수준 진단 및 시험범위 온보딩"
    };

    sqlx::query(
        r#"
        INSERT INTO chat_sessions (id, user_id, exam_scope_id, session_kind, title)
        VALUES ($1, $2, $3, 'onboarding', $4)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(user_id)
    .bind(scope_id)
    .bind(onboarding_title)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let _ =
        get_or_create_scratchpad(pool, user_id, ScratchpadScope::ExamScope, Some(scope_id)).await?;

    get_exam_scope(pool, scope_id).await
}

pub async fn get_exam_scope(pool: &PgPool, scope_id: Uuid) -> anyhow::Result<ExamScopeRecord> {
    let row = sqlx::query(
        r#"
        SELECT id, user_id, title, description, output_language, preserve_english_terms,
               onboarding_completed, generation_status, total_units, completed_units, generation_error
        FROM exam_scopes
        WHERE id = $1
        "#,
    )
    .bind(scope_id)
    .fetch_one(pool)
    .await?;

    map_scope_row(pool, &row).await
}

pub async fn list_exam_scopes(
    pool: &PgPool,
    user_id: Uuid,
) -> anyhow::Result<Vec<ExamScopeRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, user_id, title, description, output_language, preserve_english_terms,
               onboarding_completed, generation_status, total_units, completed_units, generation_error
        FROM exam_scopes
        WHERE user_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(user_id)
    .fetch_all(pool)
    .await?;

    let mut items = Vec::with_capacity(rows.len());
    for row in &rows {
        items.push(map_scope_row(pool, row).await?);
    }
    Ok(items)
}

async fn fetch_selected_section_rows(
    pool: &PgPool,
    exam_scope_id: Uuid,
) -> anyhow::Result<Vec<SelectedSectionRow>> {
    let rows = sqlx::query(
        r#"
        WITH RECURSIVE selected_tree AS (
            SELECT src.textbook_id,
                   s.id AS section_id,
                   src.start_page AS src_start,
                   src.end_page AS src_end,
                   src.note,
                   src.created_at
            FROM exam_scope_sources src
            LEFT JOIN textbook_sections s
              ON (src.section_id IS NOT NULL AND s.id = src.section_id)
              OR (src.section_id IS NULL AND s.textbook_id = src.textbook_id AND s.section_kind = 'content')
            WHERE src.exam_scope_id = $1

            UNION

            SELECT st.textbook_id,
                   child.id AS section_id,
                   st.src_start,
                   st.src_end,
                   st.note,
                   st.created_at
            FROM textbook_sections child
            JOIN selected_tree st ON child.parent_section_id = st.section_id
        ),
        ancestors AS (
            SELECT s.id AS leaf_id,
                   s.id AS root_id,
                   s.parent_section_id,
                   s.chapter_label AS root_label,
                   s.title AS root_title
            FROM textbook_sections s
            WHERE s.id IN (SELECT section_id FROM selected_tree WHERE section_id IS NOT NULL)

            UNION ALL

            SELECT a.leaf_id,
                   p.id AS root_id,
                   p.parent_section_id,
                   p.chapter_label AS root_label,
                   p.title AS root_title
            FROM ancestors a
            JOIN textbook_sections p ON p.id = a.parent_section_id
        ),
        roots AS (
            SELECT leaf_id, root_id, root_label, root_title
            FROM ancestors
            WHERE parent_section_id IS NULL
        )
        SELECT DISTINCT ON (t.id, COALESCE(s.section_index, -1))
               t.id AS textbook_id,
               t.title AS textbook_title,
               s.id AS section_id,
               COALESCE(r.root_id::TEXT, t.id::TEXT) AS root_group_key,
               CASE
                   WHEN r.root_label IS NOT NULL AND r.root_label <> ''
                   THEN r.root_label || ' · ' || r.root_title
                   ELSE COALESCE(r.root_title, t.title)
               END AS group_title,
               COALESCE(s.depth, 1) AS depth,
               COALESCE(s.section_index, 0) AS section_index,
               s.chapter_label,
               s.title AS section_title,
               s.content_markdown,
               COALESCE(s.start_page, st.src_start) AS start_page,
               COALESCE(s.end_page, st.src_end) AS end_page,
               st.note
        FROM selected_tree st
        JOIN textbooks t ON t.id = st.textbook_id
        LEFT JOIN textbook_sections s ON s.id = st.section_id
        LEFT JOIN roots r ON r.leaf_id = s.id
        ORDER BY t.id, COALESCE(s.section_index, -1) ASC
        "#,
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(SelectedSectionRow {
            textbook_id: row.try_get("textbook_id")?,
            textbook_title: row.try_get("textbook_title")?,
            section_id: row.try_get("section_id")?,
            root_group_key: row.try_get("root_group_key")?,
            group_title: row.try_get("group_title")?,
            depth: row.try_get("depth")?,
            section_index: row.try_get("section_index")?,
            chapter_label: row.try_get("chapter_label")?,
            section_title: row.try_get("section_title")?,
            content_markdown: row.try_get("content_markdown")?,
            start_page: row.try_get("start_page")?,
            end_page: row.try_get("end_page")?,
            note: row.try_get("note")?,
        });
    }
    Ok(out)
}

fn format_section_rows_context(
    rows: &[SelectedSectionRow],
    max_chars_per_section: usize,
) -> String {
    let mut summary = String::new();
    for row in rows {
        summary.push_str(&format!(
            "### Textbook: {}\n- Chapter/Section: {} — {}\n- Pages: {:?}..={:?}\n- User Note: {}\n",
            row.textbook_title,
            row.chapter_label
                .clone()
                .unwrap_or_else(|| "Selected Range".to_string()),
            row.section_title
                .clone()
                .unwrap_or_else(|| "Custom Pages".to_string()),
            row.start_page,
            row.end_page,
            row.note
        ));

        if let Some(md) = &row.content_markdown {
            if !md.trim().is_empty() {
                let excerpt: String = md.chars().take(max_chars_per_section).collect();
                summary.push_str(&format!("#### Source Excerpt\n{excerpt}\n\n"));
            }
        }
    }
    summary
}

async fn load_scope_source_context(pool: &PgPool, exam_scope_id: Uuid) -> anyhow::Result<String> {
    let rows = fetch_selected_section_rows(pool, exam_scope_id).await?;
    let mut outline = String::new();
    let per_sec_budget = if rows.len() > 10 { 700 } else { 2200 };
    outline.push_str(&format_section_rows_context(&rows, per_sec_budget));
    let capped: String = outline.chars().take(36_000).collect();
    Ok(capped)
}

pub async fn advance_onboarding_chat(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    exam_scope_id: Uuid,
    user_message: Option<String>,
) -> anyhow::Result<String> {
    advance_onboarding_chat_streaming(
        pool,
        skills_dir,
        runtime,
        mcp_server_url,
        exam_scope_id,
        user_message,
        None,
    )
    .await
}

pub async fn advance_onboarding_chat_streaming(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    exam_scope_id: Uuid,
    user_message: Option<String>,
    event_tx: Option<tokio::sync::mpsc::Sender<crate::agent_runtime::AgentStreamEvent>>,
) -> anyhow::Result<String> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    let session_id = scope
        .onboarding_session_id
        .ok_or_else(|| anyhow::anyhow!("missing onboarding session"))?;

    if let Some(msg) = &user_message {
        if !msg.trim().is_empty() {
            sqlx::query(
                r#"
                INSERT INTO chat_messages (id, chat_session_id, role, content_markdown)
                VALUES ($1, $2, 'user', $3)
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(session_id)
            .bind(msg.trim())
            .execute(pool)
            .await?;
        }
    }

    let history_rows = sqlx::query(
        "SELECT role, content_markdown FROM chat_messages WHERE chat_session_id = $1 ORDER BY created_at ASC",
    )
    .bind(session_id)
    .fetch_all(pool)
    .await?;

    let mut transcript = String::new();
    for row in &history_rows {
        let role: String = row.try_get("role")?;
        let content: String = row.try_get("content_markdown")?;
        transcript.push_str(&format!("[{role}]: {content}\n\n"));
    }

    let source_ctx = load_scope_source_context(pool, exam_scope_id).await?;
    let user_pad =
        get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
    let main_model = user_settings
        .as_ref()
        .map(|s| s.main_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned);
    let autocompact = user_settings
        .as_ref()
        .map(|s| s.context_window_tokens as u32);

    let diag_skill = load_skill(skills_dir, "level-diagnostician")?;
    let system_prompt = compose_system_prompt(
        "You are conducting the pre-study onboarding and prerequisite diagnostic session for an exam scope.",
        &[diag_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::from_db(&scope.output_language),
            preserve_english_terms: scope.preserve_english_terms,
        },
        Some(&user_pad.content_markdown),
        Some(&exam_pad.content_markdown),
    );

    let prompt_text = if transcript.is_empty() {
        format!(
            "Exam Scope Title: {}\nExam Scope ID: {}\nDescription: {}\n\nSelected Textbook Sources:\n{}\n\nBegin Turn 1 of the onboarding diagnostic interview now.",
            scope.title, scope.id, scope.description, source_ctx
        )
    } else {
        format!(
            "Exam Scope Title: {}\nExam Scope ID: {}\nSelected Textbook Sources:\n{}\n\nConversation So Far:\n{}\nRespond to the learner's latest reply, verify their diagnostic answers, and update the `exam_scope` scratchpad if you have verified their prerequisite baseline.",
            scope.title, scope.id, source_ctx, transcript
        )
    };

    let completion = runtime
        .run_streaming(
            AgentInvocation {
                system_prompt,
                input: AgentPromptInput {
                    text: prompt_text,
                    images: Vec::new(),
                },
                json_schema: None,
                mcp_server_url,
                model: main_model,
                effort: None,
                autocompact_tokens: autocompact,
            },
            event_tx,
        )
        .await?;

    sqlx::query(
        r#"
        INSERT INTO chat_messages (id, chat_session_id, role, content_markdown)
        VALUES ($1, $2, 'assistant', $3)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(session_id)
    .bind(&completion.text)
    .execute(pool)
    .await?;

    Ok(completion.text)
}

fn scope_generation_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "units": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "title": { "type": "string" },
                        "content_markdown": { "type": "string" },
                        "recommended_problem_ids": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "problem_id": { "type": "string" },
                                    "reason": { "type": "string" }
                                },
                                "required": ["problem_id", "reason"]
                            }
                        }
                    },
                    "required": ["title", "content_markdown", "recommended_problem_ids"]
                }
            }
        },
        "required": ["units"]
    })
}

fn build_unit_blueprints(
    scope_title: &str,
    section_rows: &[SelectedSectionRow],
    all_problems: &[ScopeProblemSummary],
) -> Vec<UnitBlueprint> {
    if section_rows.is_empty() {
        return vec![UnitBlueprint {
            blueprint_index: 0,
            fallback_title: scope_title.to_string(),
            source_context: String::new(),
            problems: all_problems.to_vec(),
        }];
    }

    let mut group_order: Vec<String> = Vec::new();
    let mut grouped_rows: HashMap<String, Vec<SelectedSectionRow>> = HashMap::new();
    for row in section_rows {
        if !grouped_rows.contains_key(&row.root_group_key) {
            group_order.push(row.root_group_key.clone());
        }
        grouped_rows
            .entry(row.root_group_key.clone())
            .or_default()
            .push(row.clone());
    }

    let has_hierarchical_children = section_rows.iter().any(|r| r.depth >= 2);
    let total_md_chars: usize = section_rows
        .iter()
        .map(|r| r.content_markdown.as_deref().map_or(0, str::len))
        .sum();

    let should_split_by_chapter = group_order.len() >= 3
        || (group_order.len() >= 2 && (has_hierarchical_children || total_md_chars > 4_000));

    if !should_split_by_chapter {
        return vec![UnitBlueprint {
            blueprint_index: 0,
            fallback_title: scope_title.to_string(),
            source_context: format_section_rows_context(section_rows, 3500),
            problems: all_problems.to_vec(),
        }];
    }

    let mut section_to_blueprint: HashMap<Uuid, usize> = HashMap::new();
    let mut textbook_to_first_blueprint: HashMap<Uuid, usize> = HashMap::new();
    let mut blueprints: Vec<UnitBlueprint> = Vec::with_capacity(group_order.len());

    for (b_idx, key) in group_order.iter().enumerate() {
        let mut rows = grouped_rows.remove(key).unwrap_or_default();
        rows.sort_by_key(|r| r.section_index);
        for r in &rows {
            if let Some(sid) = r.section_id {
                section_to_blueprint.insert(sid, b_idx);
            }
            textbook_to_first_blueprint
                .entry(r.textbook_id)
                .or_insert(b_idx);
        }
        let fallback_title = rows
            .first()
            .map(|r| r.group_title.clone())
            .unwrap_or_else(|| format!("{scope_title} ({})", b_idx + 1));
        let per_sec_budget = if rows.len() > 8 { 2200 } else { 4000 };
        let ctx: String = format_section_rows_context(&rows, per_sec_budget)
            .chars()
            .take(32_000)
            .collect();

        blueprints.push(UnitBlueprint {
            blueprint_index: b_idx,
            fallback_title,
            source_context: ctx,
            problems: Vec::new(),
        });
    }

    let last_idx = blueprints.len().saturating_sub(1);
    for prob in all_problems {
        let target_idx = prob
            .textbook_section_id
            .and_then(|sid| section_to_blueprint.get(&sid).copied())
            .or_else(|| {
                prob.textbook_id
                    .and_then(|tid| textbook_to_first_blueprint.get(&tid).copied())
            })
            .unwrap_or(last_idx);
        blueprints[target_idx].problems.push(prob.clone());
    }

    blueprints
}

async fn generate_study_materials_inner(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    exam_scope_id: Uuid,
) -> anyhow::Result<ExamScopeRecord> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
    let concurrency = user_settings
        .as_ref()
        .map(|s| s.extraction_concurrency as usize)
        .unwrap_or(6)
        .max(1);
    let model_override = user_settings
        .as_ref()
        .map(|s| s.subagent_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned);

    let candidate_problems = sqlx::query(
        r#"
        WITH RECURSIVE selected_sections AS (
            SELECT src.textbook_id, src.section_id
            FROM exam_scope_sources src
            WHERE src.exam_scope_id = $1

            UNION

            SELECT ss.textbook_id, child.id AS section_id
            FROM textbook_sections child
            JOIN selected_sections ss ON child.parent_section_id = ss.section_id
        )
        SELECT DISTINCT p.id, p.textbook_id, p.textbook_section_id, p.display_order,
               p.problem_type, p.difficulty, p.prompt_markdown, p.choices_json,
               p.reference_solution_markdown, p.grading_rubric_markdown, p.concept_tags
        FROM problems p
        JOIN selected_sections ss ON ss.textbook_id = p.textbook_id
        WHERE p.origin = 'textbook_extracted'
          AND p.exam_scope_id IS NULL
          AND (ss.section_id IS NULL OR p.textbook_section_id = ss.section_id)
        ORDER BY p.display_order ASC
        "#,
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let existing_scope_problems: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM problems WHERE exam_scope_id = $1")
            .bind(exam_scope_id)
            .fetch_one(pool)
            .await?;

    if existing_scope_problems == 0 {
        for (idx, row) in candidate_problems.iter().enumerate() {
            let orig_id: Uuid = row.try_get("id")?;
            sqlx::query(
                r#"
                INSERT INTO problems (
                    id, user_id, origin, textbook_id, textbook_section_id, exam_scope_id,
                    parent_problem_id, display_order, problem_type, difficulty,
                    prompt_markdown, choices_json, reference_solution_markdown,
                    grading_rubric_markdown, concept_tags, is_recommended, in_problem_bank
                )
                VALUES ($1, $2, 'textbook_extracted', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, FALSE, FALSE)
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(scope.user_id)
            .bind(row.try_get::<Option<Uuid>, _>("textbook_id")?)
            .bind(row.try_get::<Option<Uuid>, _>("textbook_section_id")?)
            .bind(exam_scope_id)
            .bind(orig_id)
            .bind(idx as i32)
            .bind(row.try_get::<String, _>("problem_type")?)
            .bind(row.try_get::<String, _>("difficulty")?)
            .bind(row.try_get::<String, _>("prompt_markdown")?)
            .bind(row.try_get::<Value, _>("choices_json")?)
            .bind(row.try_get::<String, _>("reference_solution_markdown")?)
            .bind(row.try_get::<String, _>("grading_rubric_markdown")?)
            .bind(row.try_get::<Value, _>("concept_tags")?)
            .execute(pool)
            .await?;
        }
    }

    let _ = ensure_scope_problems_localized(pool, runtime.clone(), exam_scope_id).await?;

    let scope_problem_rows = sqlx::query(
        "SELECT id, textbook_id, textbook_section_id, prompt_markdown, difficulty, concept_tags FROM problems WHERE exam_scope_id = $1 ORDER BY display_order ASC",
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut all_problems: Vec<ScopeProblemSummary> = Vec::with_capacity(scope_problem_rows.len());
    for row in &scope_problem_rows {
        all_problems.push(ScopeProblemSummary {
            id: row.try_get("id")?,
            textbook_id: row.try_get("textbook_id")?,
            textbook_section_id: row.try_get("textbook_section_id")?,
            prompt_markdown: row.try_get("prompt_markdown")?,
            difficulty: row.try_get("difficulty")?,
            concept_tags: row.try_get("concept_tags")?,
        });
    }

    let section_rows = fetch_selected_section_rows(pool, exam_scope_id).await?;
    let blueprints = build_unit_blueprints(&scope.title, &section_rows, &all_problems);
    let total_blueprints = blueprints.len() as i32;

    sqlx::query(
        r#"
        UPDATE exam_scopes
        SET generation_status = 'generating',
            total_units = $2,
            completed_units = 0,
            generation_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(exam_scope_id)
    .bind(total_blueprints)
    .execute(pool)
    .await?;

    let user_pad =
        get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

    let author_skill = load_skill(skills_dir, "study-note-author")?;
    let ui_skill = load_skill(skills_dir, "open-intelligent-ui")?;
    let system_prompt = compose_system_prompt(
        "You are an expert academic study-unit architect creating exam preparation notes, interactive visualizations, and core problem recommendations.",
        &[author_skill, ui_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::from_db(&scope.output_language),
            preserve_english_terms: scope.preserve_english_terms,
        },
        Some(&user_pad.content_markdown),
        Some(&exam_pad.content_markdown),
    );
    let schema = scope_generation_schema();
    let semaphore = Arc::new(Semaphore::new(concurrency));
    let single_unit_rule = if total_blueprints > 1 {
        "Return exactly 1 cohesive unit object in `units` covering this chapter thoroughly."
    } else {
        "Organize into concise study unit(s) in `units`."
    };

    let mut tasks = Vec::with_capacity(blueprints.len());
    for bp in blueprints {
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();
        let scope_title = scope.title.clone();
        let model_choice = model_override.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;
            let mut problem_catalog = String::new();
            for p in &bp.problems {
                let snippet: String = p.prompt_markdown.chars().take(280).collect();
                problem_catalog.push_str(&format!(
                    "- Problem ID: {} (difficulty: {}, tags: {}): {}\n",
                    p.id, p.difficulty, p.concept_tags, snippet
                ));
            }

            let prompt = format!(
                "Generate study unit material for Exam Scope `{scope_title}` — Target Unit: `{}`.\n{single_unit_rule}\n\n## Source Material\n{}\n\n## Unit Problems (Embed core problems inline via `:::problem{{id=\"<UUID>\"}}` and pick high-yield ones in `recommended_problem_ids`; any remaining problems are automatically attached below the notes)\n{}",
                bp.fallback_title, bp.source_context, problem_catalog
            );

            let completion = rt
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: prompt,
                        images: Vec::new(),
                    },
                    json_schema: Some(sch),
                    mcp_server_url: None,
                    model: model_choice,
                    effort: None,
                    autocompact_tokens: None,
                })
                .await?;

            let payload: GeneratedScopeUnitsPayload =
                if let Some(val) = completion.structured_output {
                    serde_json::from_value(val)?
                } else {
                    let trimmed = completion.text.trim();
                    let slice = if let (Some(s), Some(e)) = (trimmed.find('{'), trimmed.rfind('}'))
                    {
                        &trimmed[s..=e]
                    } else {
                        trimmed
                    };
                    serde_json::from_str(slice)?
                };

            sqlx::query(
                "UPDATE exam_scopes SET completed_units = completed_units + 1, updated_at = NOW() WHERE id = $1",
            )
            .bind(exam_scope_id)
            .execute(&db)
            .await?;

            Ok::<(usize, String, Vec<ScopeProblemSummary>, Vec<GeneratedUnitItem>), anyhow::Error>((
                bp.blueprint_index,
                bp.fallback_title,
                bp.problems,
                payload.units,
            ))
        }));
    }

    let joined = join_all(tasks).await;
    let mut ordered_results = Vec::with_capacity(joined.len());
    for item in joined {
        let unwrapped = item??;
        ordered_results.push(unwrapped);
    }
    ordered_results.sort_by_key(|(idx, _, _, _)| *idx);

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM study_units WHERE exam_scope_id = $1")
        .bind(exam_scope_id)
        .execute(&mut *tx)
        .await?;

    let mut global_unit_idx = 0i32;
    let rev_summary = if scope.output_language == "en" {
        "Initial study unit generation"
    } else {
        "초기 학습 노트 생성"
    };

    for (_, fallback_title, bp_problems, raw_units) in ordered_results {
        let units_to_create = if raw_units.is_empty() {
            vec![GeneratedUnitItem {
                title: fallback_title.clone(),
                content_markdown: format!("# {fallback_title}\n"),
                recommended_problem_ids: Vec::new(),
            }]
        } else {
            raw_units
        };

        let mut embedded_in_bp = HashSet::new();
        let group_len = units_to_create.len();

        for (local_idx, unit) in units_to_create.into_iter().enumerate() {
            let unit_id = Uuid::new_v4();
            let mut unit_problem_ids = Vec::new();

            for prob in &bp_problems {
                let pid_str = prob.id.to_string();
                if unit.content_markdown.contains(&pid_str) {
                    embedded_in_bp.insert(prob.id);
                    unit_problem_ids.push(prob.id);
                }
            }

            if local_idx + 1 == group_len {
                for prob in &bp_problems {
                    if !embedded_in_bp.contains(&prob.id) {
                        unit_problem_ids.push(prob.id);
                    }
                }
            }

            let final_markdown = if group_len == 1 && bp_problems.len() <= 8 {
                let mut md = unit.content_markdown;
                for prob in &bp_problems {
                    if !embedded_in_bp.contains(&prob.id) {
                        md.push_str(&format!("\n\n:::problem{{id=\"{}\"}}\n:::\n", prob.id));
                    }
                }
                md
            } else {
                unit.content_markdown
            };

            sqlx::query(
                r#"
                INSERT INTO study_units (id, exam_scope_id, unit_index, title, active_revision_number)
                VALUES ($1, $2, $3, $4, 1)
                "#,
            )
            .bind(unit_id)
            .bind(exam_scope_id)
            .bind(global_unit_idx)
            .bind(&unit.title)
            .execute(&mut *tx)
            .await?;

            for pid in unit_problem_ids {
                sqlx::query("UPDATE problems SET study_unit_id = $2 WHERE id = $1")
                    .bind(pid)
                    .bind(unit_id)
                    .execute(&mut *tx)
                    .await?;
            }

            sqlx::query(
                r#"
                INSERT INTO study_unit_revisions (id, study_unit_id, revision_number, change_summary, content_markdown)
                VALUES ($1, $2, 1, $3, $4)
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(unit_id)
            .bind(rev_summary)
            .bind(&final_markdown)
            .execute(&mut *tx)
            .await?;

            for rec in unit.recommended_problem_ids {
                if let Ok(rec_id) = Uuid::parse_str(rec.problem_id.trim()) {
                    sqlx::query(
                        "UPDATE problems SET is_recommended = TRUE, recommendation_reason = $2 WHERE id = $1 AND exam_scope_id = $3",
                    )
                    .bind(rec_id)
                    .bind(&rec.reason)
                    .bind(exam_scope_id)
                    .execute(&mut *tx)
                    .await?;
                }
            }

            global_unit_idx += 1;
        }
    }

    let existing_study_sessions: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM chat_sessions WHERE exam_scope_id = $1 AND session_kind = 'study'",
    )
    .bind(exam_scope_id)
    .fetch_one(&mut *tx)
    .await?;

    if existing_study_sessions == 0 {
        let default_chat_title = if scope.output_language == "en" {
            "AI Tutor Session 1"
        } else {
            "AI 튜터 세션 1"
        };
        sqlx::query(
            "INSERT INTO chat_sessions (id, user_id, exam_scope_id, session_kind, title) VALUES ($1, $2, $3, 'study', $4)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.user_id)
        .bind(exam_scope_id)
        .bind(default_chat_title)
        .execute(&mut *tx)
        .await?;
    }

    sqlx::query(
        r#"
        UPDATE exam_scopes
        SET onboarding_completed = TRUE,
            generation_status = 'ready',
            completed_units = total_units,
            generation_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(exam_scope_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    get_exam_scope(pool, exam_scope_id).await
}

pub async fn generate_study_materials(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    exam_scope_id: Uuid,
) -> anyhow::Result<ExamScopeRecord> {
    match generate_study_materials_inner(pool, skills_dir, runtime, exam_scope_id).await {
        Ok(record) => Ok(record),
        Err(err) => {
            let msg = err.to_string();
            let _ = sqlx::query(
                "UPDATE exam_scopes SET generation_status = 'failed', generation_error = $2, updated_at = NOW() WHERE id = $1",
            )
            .bind(exam_scope_id)
            .bind(&msg)
            .execute(pool)
            .await;
            Err(err)
        }
    }
}

async fn ensure_scope_problems_cloned(
    pool: &PgPool,
    user_id: Uuid,
    exam_scope_id: Uuid,
) -> anyhow::Result<()> {
    let existing_scope_problems: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM problems WHERE exam_scope_id = $1")
            .bind(exam_scope_id)
            .fetch_one(pool)
            .await?;

    if existing_scope_problems > 0 {
        return Ok(());
    }

    let candidate_problems = sqlx::query(
        r#"
        WITH RECURSIVE selected_sections AS (
            SELECT src.textbook_id, src.section_id
            FROM exam_scope_sources src
            WHERE src.exam_scope_id = $1

            UNION

            SELECT ss.textbook_id, child.id AS section_id
            FROM textbook_sections child
            JOIN selected_sections ss ON child.parent_section_id = ss.section_id
        )
        SELECT DISTINCT p.id, p.textbook_id, p.textbook_section_id, p.display_order,
               p.problem_type, p.difficulty, p.prompt_markdown, p.choices_json,
               p.reference_solution_markdown, p.grading_rubric_markdown, p.concept_tags
        FROM problems p
        JOIN selected_sections ss ON ss.textbook_id = p.textbook_id
        WHERE p.origin = 'textbook_extracted'
          AND p.exam_scope_id IS NULL
          AND (ss.section_id IS NULL OR p.textbook_section_id = ss.section_id)
        ORDER BY p.display_order ASC
        "#,
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    for (idx, row) in candidate_problems.iter().enumerate() {
        let orig_id: Uuid = row.try_get("id")?;
        sqlx::query(
            r#"
            INSERT INTO problems (
                id, user_id, origin, textbook_id, textbook_section_id, exam_scope_id,
                parent_problem_id, display_order, problem_type, difficulty,
                prompt_markdown, choices_json, reference_solution_markdown,
                grading_rubric_markdown, concept_tags, is_recommended, in_problem_bank
            )
            VALUES ($1, $2, 'textbook_extracted', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, FALSE, FALSE)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(user_id)
        .bind(row.try_get::<Option<Uuid>, _>("textbook_id")?)
        .bind(row.try_get::<Option<Uuid>, _>("textbook_section_id")?)
        .bind(exam_scope_id)
        .bind(orig_id)
        .bind(idx as i32)
        .bind(row.try_get::<String, _>("problem_type")?)
        .bind(row.try_get::<String, _>("difficulty")?)
        .bind(row.try_get::<String, _>("prompt_markdown")?)
        .bind(row.try_get::<Value, _>("choices_json")?)
        .bind(row.try_get::<String, _>("reference_solution_markdown")?)
        .bind(row.try_get::<String, _>("grading_rubric_markdown")?)
        .bind(row.try_get::<Value, _>("concept_tags")?)
        .execute(pool)
        .await?;
    }

    Ok(())
}

fn contains_hangul(text: &str) -> bool {
    text.chars()
        .any(|c| ('\u{AC00}'..='\u{D7A3}').contains(&c) || ('\u{3131}'..='\u{318E}').contains(&c))
}

fn strip_math_and_code_prose(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut in_inline_math = false;
    let mut in_display_math = false;
    let mut in_code = false;

    while let Some(ch) = chars.next() {
        if ch == '`' && !in_inline_math && !in_display_math {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        if ch == '$' {
            if chars.peek() == Some(&'$') {
                let _ = chars.next();
                in_display_math = !in_display_math;
                continue;
            }
            if !in_display_math {
                in_inline_math = !in_inline_math;
                continue;
            }
        }
        if in_inline_math || in_display_math {
            continue;
        }
        if ch == '\\' {
            while let Some(&next_ch) = chars.peek() {
                if next_ch.is_ascii_alphabetic() {
                    let _ = chars.next();
                } else {
                    break;
                }
            }
            continue;
        }
        out.push(ch);
    }

    out
}

fn text_needs_localization(text: &str, target: OutputLanguage) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    match target {
        OutputLanguage::Ko => {
            if contains_hangul(trimmed) {
                return false;
            }
            let prose = strip_math_and_code_prose(trimmed);
            let latin_letters = prose.chars().filter(|c| c.is_ascii_alphabetic()).count();
            latin_letters >= 10
        }
        OutputLanguage::En => contains_hangul(trimmed),
    }
}

fn problem_needs_localization(prob: &ProblemToLocalize, target: OutputLanguage) -> bool {
    text_needs_localization(&prob.prompt_markdown, target)
        || text_needs_localization(&prob.reference_solution_markdown, target)
        || prob
            .choices
            .iter()
            .any(|choice| text_needs_localization(choice, target))
}

fn problem_localization_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "localized_problems": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string" },
                        "prompt_markdown": { "type": "string" },
                        "choices": { "type": "array", "items": { "type": "string" } },
                        "reference_solution_markdown": { "type": "string" },
                        "grading_rubric_markdown": { "type": "string" }
                    },
                    "required": [
                        "id",
                        "prompt_markdown",
                        "choices",
                        "reference_solution_markdown",
                        "grading_rubric_markdown"
                    ]
                }
            }
        },
        "required": ["localized_problems"]
    })
}

pub async fn ensure_scope_problems_localized(
    pool: &PgPool,
    runtime: Arc<dyn AgentRuntime>,
    exam_scope_id: Uuid,
) -> anyhow::Result<usize> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    ensure_scope_problems_cloned(pool, scope.user_id, exam_scope_id).await?;
    let target_lang = OutputLanguage::from_db(&scope.output_language);

    let rows = sqlx::query(
        r#"
        SELECT id, prompt_markdown, choices_json, reference_solution_markdown, grading_rubric_markdown
        FROM problems
        WHERE exam_scope_id = $1
        ORDER BY display_order ASC
        "#,
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut to_localize = Vec::new();
    for row in rows {
        let choices_val: Value = row.try_get("choices_json")?;
        let prob = ProblemToLocalize {
            id: row.try_get("id")?,
            prompt_markdown: row.try_get("prompt_markdown")?,
            choices: serde_json::from_value(choices_val).unwrap_or_default(),
            reference_solution_markdown: row.try_get("reference_solution_markdown")?,
            grading_rubric_markdown: row.try_get("grading_rubric_markdown")?,
        };
        if problem_needs_localization(&prob, target_lang) {
            to_localize.push(prob);
        }
    }

    if to_localize.is_empty() {
        return Ok(0);
    }

    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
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
        .map(|s| s.context_window_tokens as u32)
        .or(Some(800_000));

    let system_prompt = compose_system_prompt(
        "You are an academic exam problem localization subagent. Translate every problem statement, choice option, reference solution, and grading rubric into the target output language while preserving 100% of mathematical expressions, LaTeX notation, problem numbers, numerical values, SI units, and exact UUID identifiers.",
        &[],
        &PromptLanguageContract {
            output_language: target_lang,
            preserve_english_terms: scope.preserve_english_terms,
        },
        None,
        None,
    );
    let schema = problem_localization_schema();
    let semaphore = Arc::new(Semaphore::new(concurrency));

    let batches: Vec<Vec<ProblemToLocalize>> =
        to_localize.chunks(10).map(|chunk| chunk.to_vec()).collect();
    let mut tasks = Vec::with_capacity(batches.len());

    for batch in batches {
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();
        let model_choice = subagent_model.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;
            let mut prompt = String::from(
                "Localize every problem below into the target output language specified in your system prompt.\n- Keep each `id` byte-for-byte identical.\n- Preserve every `$...$` and `$$...$$` formula, number, variable symbol, and choice count (`[]` when empty).\n- Translate English headers such as `**Problem 30-1**` into natural Korean (`**문제 30-1**`) when target language is Korean (`ko`), or vice versa for English (`en`).\n\n",
            );

            for item in &batch {
                let choices_str = serde_json::to_string(&item.choices).unwrap_or_else(|_| "[]".to_string());
                prompt.push_str(&format!(
                    "### Problem ID: {}\nPrompt:\n{}\n\nChoices JSON:\n{}\n\nReference Solution:\n{}\n\nGrading Rubric:\n{}\n\n---\n\n",
                    item.id,
                    item.prompt_markdown,
                    choices_str,
                    item.reference_solution_markdown,
                    item.grading_rubric_markdown
                ));
            }

            let completion = match rt
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: prompt,
                        images: Vec::new(),
                    },
                    json_schema: Some(sch),
                    mcp_server_url: None,
                    model: model_choice,
                    effort: None,
                    autocompact_tokens: autocompact,
                })
                .await
            {
                Ok(c) => c,
                Err(err) => {
                    tracing::warn!("problem localization batch skipped due to runtime error: {}", err);
                    return Ok::<usize, anyhow::Error>(0);
                }
            };

            let parsed_opt: Option<LocalizedProblemsPayload> =
                if let Some(val) = completion.structured_output {
                    serde_json::from_value(val).ok()
                } else {
                    let trimmed = completion.text.trim();
                    let slice = if let (Some(s), Some(e)) = (trimmed.find('{'), trimmed.rfind('}')) {
                        &trimmed[s..=e]
                    } else {
                        trimmed
                    };
                    serde_json::from_str(slice).ok()
                };

            let Some(payload) = parsed_opt else {
                return Ok(0);
            };

            let mut updated_count = 0usize;
            for loc in payload.localized_problems {
                let Ok(pid) = Uuid::parse_str(loc.id.trim()) else {
                    continue;
                };
                if loc.prompt_markdown.trim().is_empty() {
                    continue;
                }
                let res = sqlx::query(
                    r#"
                    UPDATE problems
                    SET prompt_markdown = $3,
                        choices_json = $4,
                        reference_solution_markdown = $5,
                        grading_rubric_markdown = $6
                    WHERE id = $1 AND exam_scope_id = $2
                    "#,
                )
                .bind(pid)
                .bind(exam_scope_id)
                .bind(loc.prompt_markdown.trim())
                .bind(serde_json::to_value(&loc.choices)?)
                .bind(loc.reference_solution_markdown.trim())
                .bind(loc.grading_rubric_markdown.trim())
                .execute(&db)
                .await?;
                if res.rows_affected() > 0 {
                    updated_count += 1;
                }
            }

            Ok(updated_count)
        }));
    }

    let mut total_localized = 0usize;
    for res in join_all(tasks).await {
        total_localized += res??;
    }

    Ok(total_localized)
}

pub async fn inspect_scope_syllabus_data(
    pool: &PgPool,
    exam_scope_id: Uuid,
) -> anyhow::Result<Value> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    ensure_scope_problems_cloned(pool, scope.user_id, exam_scope_id).await?;

    let section_rows = fetch_selected_section_rows(pool, exam_scope_id).await?;
    let mut sections_json = Vec::with_capacity(section_rows.len());
    for r in &section_rows {
        let md_len = r.content_markdown.as_deref().map_or(0, str::len);
        let preview: String = r
            .content_markdown
            .as_deref()
            .unwrap_or("")
            .chars()
            .take(400)
            .collect();
        sections_json.push(json!({
            "id": r.section_id,
            "textbook_id": r.textbook_id,
            "textbook_title": r.textbook_title,
            "depth": r.depth,
            "chapter_label": r.chapter_label,
            "title": r.section_title,
            "start_page": r.start_page,
            "end_page": r.end_page,
            "markdown_chars": md_len,
            "preview": preview,
            "user_note": r.note,
        }));
    }

    let prob_rows = sqlx::query(
        "SELECT id, textbook_section_id, difficulty, concept_tags, prompt_markdown FROM problems WHERE exam_scope_id = $1 ORDER BY display_order ASC",
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut problems_json = Vec::with_capacity(prob_rows.len());
    for pr in prob_rows {
        let pid: Uuid = pr.try_get("id")?;
        let sec_id: Option<Uuid> = pr.try_get("textbook_section_id")?;
        let diff: String = pr.try_get("difficulty")?;
        let tags: Value = pr.try_get("concept_tags")?;
        let prompt_md: String = pr.try_get("prompt_markdown")?;
        let snippet: String = prompt_md.chars().take(240).collect();
        problems_json.push(json!({
            "id": pid,
            "textbook_section_id": sec_id,
            "difficulty": diff,
            "concept_tags": tags,
            "prompt_preview": snippet,
        }));
    }

    let user_pad =
        get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

    Ok(json!({
        "exam_scope": scope,
        "sections": sections_json,
        "problems": problems_json,
        "user_scratchpad": user_pad.content_markdown,
        "exam_scope_scratchpad": exam_pad.content_markdown,
    }))
}

fn single_unit_subagent_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "title": { "type": "string" },
            "content_markdown": { "type": "string" },
            "recommended_problem_ids": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "problem_id": { "type": "string" },
                        "reason": { "type": "string" }
                    },
                    "required": ["problem_id", "reason"]
                }
            }
        },
        "required": ["title", "content_markdown", "recommended_problem_ids"]
    })
}

pub async fn dispatch_unit_plans_subagents(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    exam_scope_id: Uuid,
    mut unit_plans: Vec<PlannedStudyUnitSpec>,
) -> anyhow::Result<Value> {
    if unit_plans.is_empty() {
        anyhow::bail!("unit_plans cannot be empty");
    }
    unit_plans.sort_by_key(|p| p.unit_index);

    let scope = get_exam_scope(pool, exam_scope_id).await?;
    ensure_scope_problems_cloned(pool, scope.user_id, exam_scope_id).await?;

    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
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
        .map(|s| s.context_window_tokens as u32)
        .or(Some(800_000));

    let total_units = unit_plans.len() as i32;
    sqlx::query(
        r#"
        UPDATE exam_scopes
        SET generation_status = 'generating',
            total_units = $2,
            completed_units = 0,
            generation_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(exam_scope_id)
    .bind(total_units)
    .execute(pool)
    .await?;

    let user_pad =
        get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

    let author_skill = load_skill(skills_dir, "study-note-author")?;
    let ui_skill = load_skill(skills_dir, "open-intelligent-ui")?;
    let system_prompt = compose_system_prompt(
        "You are a focused study-unit authoring subagent turning dense textbook material into an intuition-first, interactive exam study guide powered by 3 to 6 inline `:::interactive-ui` OpenIntelligentUI widgets (including rotatable 3D `createScene3D` scenes and interactive animated simulators), supplementary 2D schematics, step-by-step equation anatomy, and inline problem placements.",
        &[author_skill, ui_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::from_db(&scope.output_language),
            preserve_english_terms: scope.preserve_english_terms,
        },
        Some(&user_pad.content_markdown),
        Some(&exam_pad.content_markdown),
    );
    let schema = single_unit_subagent_schema();
    let semaphore = Arc::new(Semaphore::new(concurrency));

    let mut tasks = Vec::with_capacity(unit_plans.len());
    for (idx, plan) in unit_plans.into_iter().enumerate() {
        let sem = semaphore.clone();
        let rt = runtime.clone();
        let sys = system_prompt.clone();
        let sch = schema.clone();
        let db = pool.clone();
        let sub_model = subagent_model.clone();
        let scope_title = scope.title.clone();

        tasks.push(tokio::spawn(async move {
            let _permit = sem.acquire_owned().await?;

            let mut full_sections_md = String::new();
            if !plan.section_ids.is_empty() {
                let sec_rows = sqlx::query(
                    r#"
                    SELECT chapter_label, title, start_page, end_page, content_markdown
                    FROM textbook_sections
                    WHERE id = ANY($1)
                    ORDER BY section_index ASC
                    "#,
                )
                .bind(&plan.section_ids)
                .fetch_all(&db)
                .await?;

                for sr in sec_rows {
                    let lbl: String = sr.try_get("chapter_label")?;
                    let ttl: String = sr.try_get("title")?;
                    let sp: Option<i32> = sr.try_get("start_page")?;
                    let ep: Option<i32> = sr.try_get("end_page")?;
                    let md: String = sr.try_get("content_markdown")?;
                    full_sections_md.push_str(&format!(
                        "### Section {lbl} — {ttl} (pages {sp:?}..={ep:?})\n{md}\n\n"
                    ));
                }
            }

            let mut problems_catalog = String::new();
            if !plan.problem_ids.is_empty() {
                let p_rows = sqlx::query(
                    "SELECT id, difficulty, concept_tags, prompt_markdown FROM problems WHERE id = ANY($1) ORDER BY display_order ASC",
                )
                .bind(&plan.problem_ids)
                .fetch_all(&db)
                .await?;
                for pr in p_rows {
                    let pid: Uuid = pr.try_get("id")?;
                    let diff: String = pr.try_get("difficulty")?;
                    let tags: Value = pr.try_get("concept_tags")?;
                    let pmd: String = pr.try_get("prompt_markdown")?;
                    problems_catalog.push_str(&format!(
                        "- Problem ID: {pid} (difficulty: {diff}, tags: {tags}): {pmd}\n"
                    ));
                }
            }

            let prompt = format!(
                "Exam Scope: `{scope_title}`\nPlanned Unit Title: {}\nOrchestrator Authoring Brief: {}\n\n## Full Source Textbook Sections\n{}\n\n## Assigned Unit Problems (Embed core problems inline via `:::problem{{id=\"<UUID>\"}}` and select high-yield ones in `recommended_problem_ids`)\n{}",
                plan.title,
                plan.authoring_brief,
                if full_sections_md.is_empty() {
                    "(Prerequisite bridge or synthesis unit without direct section excerpt — author from domain fundamentals and scratchpad context)"
                } else {
                    &full_sections_md
                },
                if problems_catalog.is_empty() {
                    "(No problems assigned to this unit)"
                } else {
                    &problems_catalog
                }
            );

            let completion = rt
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: prompt,
                        images: Vec::new(),
                    },
                    json_schema: Some(sch),
                    mcp_server_url: None,
                    model: sub_model,
                    effort: None,
                    autocompact_tokens: autocompact,
                })
                .await?;

            let parsed: SingleSubagentUnitPayload =
                if let Some(val) = completion.structured_output {
                    if val.get("units").is_some() {
                        let wrapped: GeneratedScopeUnitsPayload = serde_json::from_value(val)?;
                        let first = wrapped.units.into_iter().next().unwrap_or(GeneratedUnitItem {
                            title: plan.title.clone(),
                            content_markdown: format!("# {}\n", plan.title),
                            recommended_problem_ids: Vec::new(),
                        });
                        SingleSubagentUnitPayload {
                            title: first.title,
                            content_markdown: first.content_markdown,
                            recommended_problem_ids: first.recommended_problem_ids,
                        }
                    } else {
                        serde_json::from_value(val)?
                    }
                } else {
                    let trimmed = completion.text.trim();
                    let slice = if let (Some(s), Some(e)) = (trimmed.find('{'), trimmed.rfind('}'))
                    {
                        &trimmed[s..=e]
                    } else {
                        trimmed
                    };
                    serde_json::from_str(slice)?
                };

            sqlx::query(
                "UPDATE exam_scopes SET completed_units = completed_units + 1, updated_at = NOW() WHERE id = $1",
            )
            .bind(exam_scope_id)
            .execute(&db)
            .await?;

            Ok::<(usize, Vec<Uuid>, SingleSubagentUnitPayload), anyhow::Error>((
                idx,
                plan.problem_ids,
                parsed,
            ))
        }));
    }

    let joined = join_all(tasks).await;
    let mut ordered = Vec::with_capacity(joined.len());
    for res in joined {
        ordered.push(res??);
    }
    ordered.sort_by_key(|(idx, _, _)| *idx);

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM study_units WHERE exam_scope_id = $1")
        .bind(exam_scope_id)
        .execute(&mut *tx)
        .await?;

    let rev_summary = if scope.output_language == "en" {
        "Initial subagent unit generation"
    } else {
        "서브에이전트 초기 학습 노트 생성"
    };
    let mut digest = Vec::with_capacity(ordered.len());

    for (idx, assigned_probs, mut unit) in ordered {
        let unit_id = Uuid::new_v4();

        if assigned_probs.len() <= 8 {
            for pid in &assigned_probs {
                if !unit.content_markdown.contains(&pid.to_string()) {
                    unit.content_markdown
                        .push_str(&format!("\n\n:::problem{{id=\"{pid}\"}}\n:::\n"));
                }
            }
        }

        sqlx::query(
            r#"
            INSERT INTO study_units (id, exam_scope_id, unit_index, title, active_revision_number)
            VALUES ($1, $2, $3, $4, 1)
            "#,
        )
        .bind(unit_id)
        .bind(exam_scope_id)
        .bind(idx as i32)
        .bind(&unit.title)
        .execute(&mut *tx)
        .await?;

        for pid in &assigned_probs {
            sqlx::query(
                "UPDATE problems SET study_unit_id = $2 WHERE id = $1 AND exam_scope_id = $3",
            )
            .bind(*pid)
            .bind(unit_id)
            .bind(exam_scope_id)
            .execute(&mut *tx)
            .await?;
        }

        sqlx::query(
            r#"
            INSERT INTO study_unit_revisions (id, study_unit_id, revision_number, change_summary, content_markdown)
            VALUES ($1, $2, 1, $3, $4)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(unit_id)
        .bind(rev_summary)
        .bind(&unit.content_markdown)
        .execute(&mut *tx)
        .await?;

        let rec_count = unit.recommended_problem_ids.len();
        for rec in unit.recommended_problem_ids {
            if let Ok(rec_id) = Uuid::parse_str(rec.problem_id.trim()) {
                sqlx::query(
                    "UPDATE problems SET is_recommended = TRUE, recommendation_reason = $2 WHERE id = $1 AND exam_scope_id = $3",
                )
                .bind(rec_id)
                .bind(&rec.reason)
                .bind(exam_scope_id)
                .execute(&mut *tx)
                .await?;
            }
        }

        digest.push(json!({
            "study_unit_id": unit_id,
            "unit_index": idx,
            "title": unit.title,
            "markdown_chars": unit.content_markdown.len(),
            "svg_diagram_count": unit.content_markdown.matches("```svg").count(),
            "interactive_widget_count": unit.content_markdown.matches(":::interactive-ui").count(),
            "assigned_problem_count": assigned_probs.len(),
            "recommended_problem_count": rec_count,
        }));
    }

    tx.commit().await?;

    Ok(json!({
        "exam_scope_id": exam_scope_id,
        "generated_units": digest,
    }))
}

pub async fn finalize_scope_generation_data(
    pool: &PgPool,
    exam_scope_id: Uuid,
    roadmap_summary_markdown: &str,
) -> anyhow::Result<ExamScopeRecord> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;

    let last_unit_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM study_units WHERE exam_scope_id = $1 ORDER BY unit_index DESC LIMIT 1",
    )
    .bind(exam_scope_id)
    .fetch_optional(pool)
    .await?;

    if let Some(uid) = last_unit_id {
        sqlx::query(
            "UPDATE problems SET study_unit_id = $2 WHERE exam_scope_id = $1 AND study_unit_id IS NULL",
        )
        .bind(exam_scope_id)
        .bind(uid)
        .execute(pool)
        .await?;
    }

    if !roadmap_summary_markdown.trim().is_empty() {
        let _ = crate::scratchpad::patch_scratchpad_section(
            pool,
            scope.user_id,
            ScratchpadScope::ExamScope,
            Some(exam_scope_id),
            "Study Roadmap",
            roadmap_summary_markdown.trim(),
        )
        .await;
    }

    let existing_study_sessions: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM chat_sessions WHERE exam_scope_id = $1 AND session_kind = 'study'",
    )
    .bind(exam_scope_id)
    .fetch_one(pool)
    .await?;

    if existing_study_sessions == 0 {
        let default_chat_title = if scope.output_language == "en" {
            "AI Tutor Session 1"
        } else {
            "AI 튜터 세션 1"
        };
        sqlx::query(
            "INSERT INTO chat_sessions (id, user_id, exam_scope_id, session_kind, title) VALUES ($1, $2, $3, 'study', $4)",
        )
        .bind(Uuid::new_v4())
        .bind(scope.user_id)
        .bind(exam_scope_id)
        .bind(default_chat_title)
        .execute(pool)
        .await?;
    }

    sqlx::query(
        r#"
        UPDATE exam_scopes
        SET onboarding_completed = TRUE,
            generation_status = 'ready',
            completed_units = GREATEST(completed_units, total_units),
            generation_error = NULL,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(exam_scope_id)
    .execute(pool)
    .await?;

    get_exam_scope(pool, exam_scope_id).await
}

pub async fn orchestrate_study_materials_generation(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    exam_scope_id: Uuid,
) -> anyhow::Result<ExamScopeRecord> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    ensure_scope_problems_cloned(pool, scope.user_id, exam_scope_id).await?;
    let _ = ensure_scope_problems_localized(pool, runtime.clone(), exam_scope_id).await?;
    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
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

    let user_pad =
        get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

    let orch_skill = load_skill(skills_dir, "curriculum-orchestrator")?;
    let system_prompt = compose_system_prompt(
        "You are the lead Opus Curriculum Orchestrator designing and verifying exam study materials via parallel Sonnet unit-authoring subagents.",
        &[orch_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::from_db(&scope.output_language),
            preserve_english_terms: scope.preserve_english_terms,
        },
        Some(&user_pad.content_markdown),
        Some(&exam_pad.content_markdown),
    );

    let prompt = format!(
        "Orchestrate study material generation for Exam Scope.\nExam Scope ID: {}\nTitle: {}\nDescription: {}\n\nStep 1: Call `inspect_exam_scope_syllabus`.\nStep 2: Plan tailored units and call `dispatch_study_unit_subagents`.\nStep 3: Review the generated units digest and call `finalize_exam_scope_generation`.",
        scope.id, scope.title, scope.description
    );

    let res = runtime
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

    if let Err(err) = res {
        let msg = err.to_string();
        let _ = sqlx::query(
            "UPDATE exam_scopes SET generation_status = 'failed', generation_error = $2, updated_at = NOW() WHERE id = $1",
        )
        .bind(exam_scope_id)
        .bind(&msg)
        .execute(pool)
        .await;
        return Err(err);
    }

    let units_created: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM study_units WHERE exam_scope_id = $1")
            .bind(exam_scope_id)
            .fetch_one(pool)
            .await?;

    if units_created == 0 {
        return generate_study_materials(pool, skills_dir, runtime, exam_scope_id).await;
    }

    let latest = get_exam_scope(pool, exam_scope_id).await?;
    if latest.generation_status != "ready" {
        return finalize_scope_generation_data(pool, exam_scope_id, "").await;
    }

    Ok(latest)
}

pub fn spawn_background_scope_generation(
    pool: PgPool,
    skills_dir: std::path::PathBuf,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    active_jobs: Arc<Mutex<HashSet<Uuid>>>,
    scope_id: Uuid,
) {
    tokio::spawn(async move {
        {
            let mut guard = active_jobs.lock().await;
            if !guard.insert(scope_id) {
                return;
            }
        }

        if let Err(err) = orchestrate_study_materials_generation(
            &pool,
            &skills_dir,
            runtime,
            mcp_server_url,
            scope_id,
        )
        .await
        {
            tracing::error!("exam scope generation failed for {}: {}", scope_id, err);
        }

        let mut guard = active_jobs.lock().await;
        guard.remove(&scope_id);
    });
}

pub async fn resume_incomplete_exam_scopes(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    active_jobs: Arc<Mutex<HashSet<Uuid>>>,
) -> anyhow::Result<()> {
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT id FROM exam_scopes WHERE generation_status = 'generating' ORDER BY updated_at ASC",
    )
    .fetch_all(pool)
    .await?;

    for scope_id in ids {
        spawn_background_scope_generation(
            pool.clone(),
            skills_dir.to_path_buf(),
            runtime.clone(),
            mcp_server_url.clone(),
            active_jobs.clone(),
            scope_id,
        );
    }

    Ok(())
}
