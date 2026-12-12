use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime};
use crate::scratchpad::{get_or_create_scratchpad, ScratchpadScope};
use crate::skills::{compose_system_prompt, load_skill, OutputLanguage, PromptLanguageContract};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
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
    pub onboarding_session_id: Option<Uuid>,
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

async fn map_scope_row(pool: &PgPool, row: &sqlx::postgres::PgRow) -> anyhow::Result<ExamScopeRecord> {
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
        onboarding_session_id,
    })
}

pub async fn create_exam_scope(
    pool: &PgPool,
    user_id: Uuid,
    input: CreateExamScopeInput,
) -> anyhow::Result<ExamScopeRecord> {
    let lang = if input.output_language == "en" { "en" } else { "ko" };
    let scope_id = Uuid::new_v4();

    let mut tx = pool.begin().await?;
    sqlx::query(
        r#"
        INSERT INTO exam_scopes (
            id, user_id, title, description, output_language, preserve_english_terms,
            onboarding_completed, generation_status
        )
        VALUES ($1, $2, $3, $4, $5, $6, FALSE, 'onboarding')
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

    let _ = get_or_create_scratchpad(pool, user_id, ScratchpadScope::ExamScope, Some(scope_id)).await?;

    get_exam_scope(pool, scope_id).await
}

pub async fn get_exam_scope(pool: &PgPool, scope_id: Uuid) -> anyhow::Result<ExamScopeRecord> {
    let row = sqlx::query(
        r#"
        SELECT id, user_id, title, description, output_language, preserve_english_terms,
               onboarding_completed, generation_status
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
               onboarding_completed, generation_status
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

async fn load_scope_source_context(pool: &PgPool, exam_scope_id: Uuid) -> anyhow::Result<String> {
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
        )
        SELECT DISTINCT ON (t.id, COALESCE(s.section_index, -1))
               t.title AS textbook_title,
               s.chapter_label,
               s.title AS section_title,
               s.content_markdown,
               COALESCE(s.start_page, st.src_start) AS start_page,
               COALESCE(s.end_page, st.src_end) AS end_page,
               st.note,
               s.section_index
        FROM selected_tree st
        JOIN textbooks t ON t.id = st.textbook_id
        LEFT JOIN textbook_sections s ON s.id = st.section_id
        ORDER BY t.id, COALESCE(s.section_index, -1) ASC
        "#,
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut summary = String::new();
    for row in rows {
        let book_title: String = row.try_get("textbook_title")?;
        let chapter_label: Option<String> = row.try_get("chapter_label")?;
        let section_title: Option<String> = row.try_get("section_title")?;
        let content_md: Option<String> = row.try_get("content_markdown")?;
        let s_page: Option<i32> = row.try_get("start_page")?;
        let e_page: Option<i32> = row.try_get("end_page")?;
        let note: String = row.try_get("note")?;

        summary.push_str(&format!(
            "### Textbook: {book_title}\n- Chapter/Section: {} — {}\n- Pages: {:?}..={:?}\n- User Note: {}\n",
            chapter_label.unwrap_or_else(|| "Selected Range".to_string()),
            section_title.unwrap_or_else(|| "Custom Pages".to_string()),
            s_page,
            e_page,
            note
        ));

        if let Some(md) = content_md {
            let excerpt: String = md.chars().take(2500).collect();
            summary.push_str(&format!("#### Source Excerpt\n{excerpt}\n\n"));
        }
    }

    Ok(summary)
}

pub async fn advance_onboarding_chat(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    exam_scope_id: Uuid,
    user_message: Option<String>,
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
    let user_pad = get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
    let exam_pad = get_or_create_scratchpad(
        pool,
        scope.user_id,
        ScratchpadScope::ExamScope,
        Some(exam_scope_id),
    )
    .await?;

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
        .run(AgentInvocation {
            system_prompt,
            input: AgentPromptInput {
                text: prompt_text,
                images: Vec::new(),
            },
            json_schema: None,
            mcp_server_url,
            model: None,
        })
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

pub async fn generate_study_materials(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    exam_scope_id: Uuid,
) -> anyhow::Result<ExamScopeRecord> {
    let scope = get_exam_scope(pool, exam_scope_id).await?;
    sqlx::query("UPDATE exam_scopes SET generation_status = 'generating', updated_at = NOW() WHERE id = $1")
        .bind(exam_scope_id)
        .execute(pool)
        .await?;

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

    let scope_problem_rows = sqlx::query(
        "SELECT id, prompt_markdown, difficulty, concept_tags FROM problems WHERE exam_scope_id = $1 ORDER BY display_order ASC",
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut problem_catalog = String::new();
    let mut all_problem_ids: Vec<Uuid> = Vec::new();
    for row in &scope_problem_rows {
        let pid: Uuid = row.try_get("id")?;
        let prompt_md: String = row.try_get("prompt_markdown")?;
        let diff: String = row.try_get("difficulty")?;
        let tags: Value = row.try_get("concept_tags")?;
        all_problem_ids.push(pid);
        problem_catalog.push_str(&format!(
            "- Problem ID: {pid} (difficulty: {diff}, tags: {tags}): {prompt_md}\n"
        ));
    }

    let source_ctx = load_scope_source_context(pool, exam_scope_id).await?;
    let user_pad = get_or_create_scratchpad(pool, scope.user_id, ScratchpadScope::User, None).await?;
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

    let prompt = format!(
        "Generate structured study units for Exam Scope `{}`.\n\n## Source Material\n{}\n\n## Available Scope Problems (Embed EVERY problem via `:::problem{{id=\"<UUID>\"}}` and select high-yield ones in `recommended_problem_ids`)\n{}",
        scope.title, source_ctx, problem_catalog
    );

    let completion = runtime
        .run(AgentInvocation {
            system_prompt,
            input: AgentPromptInput {
                text: prompt,
                images: Vec::new(),
            },
            json_schema: Some(scope_generation_schema()),
            mcp_server_url: None,
            model: None,
        })
        .await?;

    let payload: GeneratedScopeUnitsPayload = if let Some(val) = completion.structured_output {
        serde_json::from_value(val)?
    } else {
        let trimmed = completion.text.trim();
        let slice = if let (Some(s), Some(e)) = (trimmed.find('{'), trimmed.rfind('}')) {
            &trimmed[s..=e]
        } else {
            trimmed
        };
        serde_json::from_str(slice)?
    };

    let mut tx = pool.begin().await?;
    sqlx::query("DELETE FROM study_units WHERE exam_scope_id = $1")
        .bind(exam_scope_id)
        .execute(&mut *tx)
        .await?;

    let mut embedded_ids = HashSet::new();
    let mut created_units: Vec<(Uuid, String)> = Vec::new();

    let units_to_create = if payload.units.is_empty() {
        vec![GeneratedUnitItem {
            title: scope.title.clone(),
            content_markdown: format!("# {}\n", scope.title),
            recommended_problem_ids: Vec::new(),
        }]
    } else {
        payload.units
    };

    let total_units = units_to_create.len();
    for (idx, mut unit) in units_to_create.into_iter().enumerate() {
        let unit_id = Uuid::new_v4();
        let mut unit_problem_ids = Vec::new();

        for pid in &all_problem_ids {
            let pid_str = pid.to_string();
            if unit.content_markdown.contains(&pid_str) {
                embedded_ids.insert(*pid);
                unit_problem_ids.push(*pid);
            }
        }

        if idx + 1 == total_units {
            for pid in &all_problem_ids {
                if !embedded_ids.contains(pid) {
                    unit.content_markdown
                        .push_str(&format!("\n\n:::problem{{id=\"{pid}\"}}\n:::\n"));
                    unit_problem_ids.push(*pid);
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

        for pid in unit_problem_ids {
            sqlx::query("UPDATE problems SET study_unit_id = $2 WHERE id = $1")
                .bind(pid)
                .bind(unit_id)
                .execute(&mut *tx)
                .await?;
        }

        let rev_summary = if scope.output_language == "en" {
            "Initial study unit generation"
        } else {
            "초기 학습 노트 생성"
        };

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

        created_units.push((unit_id, unit.title));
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
        "UPDATE exam_scopes SET onboarding_completed = TRUE, generation_status = 'ready', updated_at = NOW() WHERE id = $1",
    )
    .bind(exam_scope_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    get_exam_scope(pool, exam_scope_id).await
}
