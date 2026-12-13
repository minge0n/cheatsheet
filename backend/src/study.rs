use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, AgentStreamEvent};
use crate::db::get_user_settings;
use crate::exam_scopes::get_exam_scope;
use crate::scratchpad::{ScratchpadScope, get_or_create_scratchpad};
use crate::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgPool, Row};
use std::path::Path;
use std::sync::Arc;
use tokio::sync::mpsc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudyUnitRevisionView {
    pub revision_number: i32,
    pub change_summary: String,
    pub content_markdown: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StudyUnitView {
    pub id: Uuid,
    pub exam_scope_id: Uuid,
    pub unit_index: i32,
    pub title: String,
    pub active_revision_number: i32,
    pub content_markdown: String,
    pub revisions: Vec<StudyUnitRevisionView>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SelectionContext {
    pub quoted_markdown: String,
    pub study_unit_id: Option<Uuid>,
    pub problem_id: Option<Uuid>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatSessionRecord {
    pub id: Uuid,
    pub exam_scope_id: Uuid,
    pub session_kind: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChatMessageRecord {
    pub id: Uuid,
    pub chat_session_id: Uuid,
    pub role: String,
    pub content_markdown: String,
    pub selection_context_json: Option<Value>,
    pub interactive_ui_json: Option<Value>,
    pub related_problem_id: Option<Uuid>,
}

async fn build_unit_view(
    pool: &PgPool,
    row: &sqlx::postgres::PgRow,
) -> anyhow::Result<StudyUnitView> {
    let unit_id: Uuid = row.try_get("id")?;
    let active_rev: i32 = row.try_get("active_revision_number")?;
    let rev_rows = sqlx::query(
        r#"
        SELECT revision_number, change_summary, content_markdown
        FROM study_unit_revisions
        WHERE study_unit_id = $1
        ORDER BY revision_number ASC
        "#,
    )
    .bind(unit_id)
    .fetch_all(pool)
    .await?;

    let mut revisions = Vec::with_capacity(rev_rows.len());
    let mut active_markdown = String::new();
    for r in rev_rows {
        let num: i32 = r.try_get("revision_number")?;
        let md: String = r.try_get("content_markdown")?;
        if num == active_rev {
            active_markdown = md.clone();
        }
        revisions.push(StudyUnitRevisionView {
            revision_number: num,
            change_summary: r.try_get("change_summary")?,
            content_markdown: md,
        });
    }

    Ok(StudyUnitView {
        id: unit_id,
        exam_scope_id: row.try_get("exam_scope_id")?,
        unit_index: row.try_get("unit_index")?,
        title: row.try_get("title")?,
        active_revision_number: active_rev,
        content_markdown: active_markdown,
        revisions,
    })
}

pub async fn list_study_units(
    pool: &PgPool,
    exam_scope_id: Uuid,
) -> anyhow::Result<Vec<StudyUnitView>> {
    let rows = sqlx::query(
        "SELECT id, exam_scope_id, unit_index, title, active_revision_number FROM study_units WHERE exam_scope_id = $1 ORDER BY unit_index ASC",
    )
    .bind(exam_scope_id)
    .fetch_all(pool)
    .await?;

    let mut units = Vec::with_capacity(rows.len());
    for row in &rows {
        units.push(build_unit_view(pool, row).await?);
    }
    Ok(units)
}

pub async fn switch_study_unit_revision(
    pool: &PgPool,
    study_unit_id: Uuid,
    revision_number: i32,
) -> anyhow::Result<StudyUnitView> {
    let exists: Option<i32> = sqlx::query_scalar(
        "SELECT revision_number FROM study_unit_revisions WHERE study_unit_id = $1 AND revision_number = $2",
    )
    .bind(study_unit_id)
    .bind(revision_number)
    .fetch_optional(pool)
    .await?;

    if exists.is_none() {
        anyhow::bail!("revision {revision_number} not found for study unit {study_unit_id}");
    }

    let row = sqlx::query(
        r#"
        UPDATE study_units
        SET active_revision_number = $2, updated_at = NOW()
        WHERE id = $1
        RETURNING id, exam_scope_id, unit_index, title, active_revision_number
        "#,
    )
    .bind(study_unit_id)
    .bind(revision_number)
    .fetch_one(pool)
    .await?;

    build_unit_view(pool, &row).await
}

pub async fn create_study_chat_session(
    pool: &PgPool,
    user_id: Uuid,
    exam_scope_id: Uuid,
    title: &str,
) -> anyhow::Result<ChatSessionRecord> {
    let id = Uuid::new_v4();
    let clean_title = if title.trim().is_empty() {
        "New Tutor Session"
    } else {
        title.trim()
    };

    sqlx::query(
        r#"
        INSERT INTO chat_sessions (id, user_id, exam_scope_id, session_kind, title)
        VALUES ($1, $2, $3, 'study', $4)
        "#,
    )
    .bind(id)
    .bind(user_id)
    .bind(exam_scope_id)
    .bind(clean_title)
    .execute(pool)
    .await?;

    Ok(ChatSessionRecord {
        id,
        exam_scope_id,
        session_kind: "study".to_string(),
        title: clean_title.to_string(),
    })
}

pub async fn list_chat_sessions(
    pool: &PgPool,
    exam_scope_id: Uuid,
    session_kind: Option<&str>,
) -> anyhow::Result<Vec<ChatSessionRecord>> {
    let rows = if let Some(kind) = session_kind {
        sqlx::query(
            "SELECT id, exam_scope_id, session_kind, title FROM chat_sessions WHERE exam_scope_id = $1 AND session_kind = $2 ORDER BY created_at ASC",
        )
        .bind(exam_scope_id)
        .bind(kind)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query(
            "SELECT id, exam_scope_id, session_kind, title FROM chat_sessions WHERE exam_scope_id = $1 ORDER BY created_at ASC",
        )
        .bind(exam_scope_id)
        .fetch_all(pool)
        .await?
    };

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(ChatSessionRecord {
            id: row.try_get("id")?,
            exam_scope_id: row.try_get("exam_scope_id")?,
            session_kind: row.try_get("session_kind")?,
            title: row.try_get("title")?,
        });
    }
    Ok(out)
}

pub async fn list_chat_messages(
    pool: &PgPool,
    chat_session_id: Uuid,
) -> anyhow::Result<Vec<ChatMessageRecord>> {
    let rows = sqlx::query(
        r#"
        SELECT id, chat_session_id, role, content_markdown,
               selection_context_json, interactive_ui_json, related_problem_id
        FROM chat_messages
        WHERE chat_session_id = $1
        ORDER BY created_at ASC
        "#,
    )
    .bind(chat_session_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        out.push(ChatMessageRecord {
            id: row.try_get("id")?,
            chat_session_id: row.try_get("chat_session_id")?,
            role: row.try_get("role")?,
            content_markdown: row.try_get("content_markdown")?,
            selection_context_json: row.try_get("selection_context_json")?,
            interactive_ui_json: row.try_get("interactive_ui_json")?,
            related_problem_id: row.try_get("related_problem_id")?,
        });
    }
    Ok(out)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct StudyChatTurnOptions {
    pub model: Option<String>,
    pub effort: Option<String>,
}

pub async fn send_study_chat_message(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    chat_session_id: Uuid,
    user_content: &str,
    selection: Option<SelectionContext>,
) -> anyhow::Result<ChatMessageRecord> {
    send_study_chat_message_streaming(
        pool,
        skills_dir,
        runtime,
        mcp_server_url,
        chat_session_id,
        user_content,
        selection,
        StudyChatTurnOptions::default(),
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn send_study_chat_message_streaming(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    mcp_server_url: Option<String>,
    chat_session_id: Uuid,
    user_content: &str,
    selection: Option<SelectionContext>,
    options: StudyChatTurnOptions,
    event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
) -> anyhow::Result<ChatMessageRecord> {
    let session_row = sqlx::query("SELECT exam_scope_id FROM chat_sessions WHERE id = $1")
        .bind(chat_session_id)
        .fetch_one(pool)
        .await?;
    let exam_scope_id: Uuid = session_row.try_get("exam_scope_id")?;
    let scope = get_exam_scope(pool, exam_scope_id).await?;

    let selection_json = selection.as_ref().map(serde_json::to_value).transpose()?;
    let related_problem_id = selection.as_ref().and_then(|s| s.problem_id);

    sqlx::query(
        r#"
        INSERT INTO chat_messages (
            id, chat_session_id, role, content_markdown, selection_context_json, related_problem_id
        )
        VALUES ($1, $2, 'user', $3, $4, $5)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(chat_session_id)
    .bind(user_content.trim())
    .bind(&selection_json)
    .bind(related_problem_id)
    .execute(pool)
    .await?;

    let history = list_chat_messages(pool, chat_session_id).await?;
    let units = list_study_units(pool, exam_scope_id).await?;

    let mut units_digest = String::new();
    for u in &units {
        units_digest.push_str(&format!(
            "### Study Unit `{}` (study_unit_id: `{}` | active revision: v{})\n{}\n\n",
            u.title, u.id, u.active_revision_number, u.content_markdown
        ));
    }

    let mut conv = String::new();
    for msg in &history {
        if let Some(sel) = &msg.selection_context_json {
            if let Some(q) = sel.get("quoted_markdown").and_then(Value::as_str) {
                conv.push_str(&format!("> Selected Excerpt: {q}\n"));
            }
        }
        conv.push_str(&format!("[{}]: {}\n\n", msg.role, msg.content_markdown));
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

    let author_skill = load_skill(skills_dir, "study-note-author")?;
    let ui_skill = load_skill(skills_dir, "open-intelligent-ui")?;
    let system_prompt = compose_system_prompt(
        "You are an interactive Opus AI exam tutor embedded in the right pane of a split-screen workspace. Answer with crystal-clear, intuition-first explanations and native LaTeX. Proactively call `render_interactive_ui` (including rotatable 3D `cheatsheetSandbox.createScene3D` scenes, animated wave/circuit labs, and parameter sliders) whenever a 3D spatial or dynamic visual makes the concept click faster than text or flat 2D drawings. Use `inspect_raw_pdf_pages` whenever inspecting original textbook PDF figures, circuits, or tables helps. When reshaping/rewriting a full study unit or synthesizing new practice problems, delegate to `dispatch_note_revision_subagent` or `dispatch_problem_synthesis_subagent` and update `patch_scratchpad_section`.",
        &[author_skill, ui_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::from_db(&scope.output_language),
            preserve_english_terms: scope.preserve_english_terms,
        },
        Some(&user_pad.content_markdown),
        Some(&exam_pad.content_markdown),
    );

    let prompt_text = format!(
        "Exam Scope ID: `{}`\n\n## Active Study Units on Left Pane\n{}\n\n## Chat Session Transcript\n{}\nRespond to the learner's latest message now.",
        exam_scope_id, units_digest, conv
    );

    let user_settings = get_user_settings(pool, scope.user_id).await.ok();
    let resolved_model = match options
        .model
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some("default") => None,
        Some(m @ ("opus" | "sonnet" | "haiku")) => Some(m.to_string()),
        Some(other) => anyhow::bail!("unsupported chat model: {other}"),
        None => user_settings
            .as_ref()
            .map(|s| s.main_model.as_str())
            .filter(|m| *m != "default")
            .map(ToOwned::to_owned),
    };
    let resolved_effort = match options
        .effort
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        None | Some("default") => None,
        Some(lvl @ ("low" | "medium" | "high" | "xhigh" | "max")) => Some(lvl.to_string()),
        Some(other) => anyhow::bail!("unsupported chat effort: {other}"),
    };
    let autocompact = user_settings
        .as_ref()
        .map(|s| s.context_window_tokens as u32);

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
                model: resolved_model,
                effort: resolved_effort,
                autocompact_tokens: autocompact,
            },
            event_tx,
        )
        .await?;

    let ui_json = if completion.interactive_ui_blocks.is_empty() {
        None
    } else {
        Some(Value::Array(completion.interactive_ui_blocks))
    };

    let assistant_msg_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO chat_messages (
            id, chat_session_id, role, content_markdown, interactive_ui_json, related_problem_id
        )
        VALUES ($1, $2, 'assistant', $3, $4, $5)
        "#,
    )
    .bind(assistant_msg_id)
    .bind(chat_session_id)
    .bind(&completion.text)
    .bind(&ui_json)
    .bind(related_problem_id)
    .execute(pool)
    .await?;

    Ok(ChatMessageRecord {
        id: assistant_msg_id,
        chat_session_id,
        role: "assistant".to_string(),
        content_markdown: completion.text,
        selection_context_json: None,
        interactive_ui_json: ui_json,
        related_problem_id,
    })
}
