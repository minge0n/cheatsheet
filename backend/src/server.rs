use crate::agent_runtime::{AgentRuntime, AgentStreamEvent, ClaudeCliRuntime};
use crate::claude_auth::ClaudeAuthManager;
use crate::db::{
    UserProfile, UserSettings, get_user_settings, update_user_preferences, update_user_settings,
};
use crate::exam_scopes::{
    CreateExamScopeInput, advance_onboarding_chat, advance_onboarding_chat_streaming,
    create_exam_scope, ensure_scope_problems_localized, get_exam_scope, list_exam_scopes,
    spawn_background_scope_generation,
};
use crate::grading::{
    ProblemAttemptView, UploadedSolutionImage, list_problem_attempts,
    submit_problem_attempt_and_grade,
};
use crate::mcp::{McpContext, handle_mcp_jsonrpc};
use crate::problem_bank::{
    ProblemBankFilter, ProblemView, SynthesizeProblemsInput, list_problem_bank_paginated,
    list_problems, synthesize_problems_into_bank,
};
use crate::scratchpad::{
    ScratchpadError, ScratchpadScope, get_or_create_scratchpad, replace_scratchpad,
};
use crate::study::{
    SelectionContext, StudyChatTurnOptions, create_study_chat_session, list_chat_messages,
    list_chat_sessions, list_study_units, send_study_chat_message_streaming,
    switch_study_unit_revision,
};
use crate::textbooks::{
    delete_textbook, list_textbook_figures, list_textbook_sections, list_textbooks,
    orchestrate_textbook_extraction, register_uploaded_textbook_from_temp_file,
    slice_raw_pdf_range,
};
use axum::body::Body;
use axum::extract::{DefaultBodyLimit, Multipart, Path as AxumPath, Query, State};
use axum::http::{StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post, put};
use axum::{Json, Router};
use futures::stream::Stream;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tower_http::cors::{Any, CorsLayer};
use tower_http::services::ServeDir;
use tower_http::trace::TraceLayer;
use uuid::Uuid;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub default_user: UserProfile,
    pub storage_dir: PathBuf,
    pub skills_dir: PathBuf,
    pub claude_cli: ClaudeCliRuntime,
    pub claude_auth: ClaudeAuthManager,
    pub agent_runtime: Arc<dyn AgentRuntime>,
    pub mcp_self_url: String,
    pub active_scope_jobs: Arc<tokio::sync::Mutex<std::collections::HashSet<Uuid>>>,
}

#[derive(Debug)]
pub struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad_request(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: msg.into(),
        }
    }

    fn conflict(msg: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            message: msg.into(),
        }
    }

    fn internal(err: impl std::fmt::Display) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: err.to_string(),
        }
    }
}

impl From<anyhow::Error> for ApiError {
    fn from(err: anyhow::Error) -> Self {
        Self::internal(err)
    }
}

impl From<sqlx::Error> for ApiError {
    fn from(err: sqlx::Error) -> Self {
        Self::internal(err)
    }
}

impl From<ScratchpadError> for ApiError {
    fn from(err: ScratchpadError) -> Self {
        match err {
            ScratchpadError::VersionConflict { .. } => Self::conflict(err.to_string()),
            ScratchpadError::InvalidInput(msg) => Self::bad_request(msg),
            ScratchpadError::Database(e) => Self::internal(e),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(json!({
                "error": self.message,
            })),
        )
            .into_response()
    }
}

#[derive(Deserialize)]
struct UpdatePreferencesRequest {
    ui_locale: String,
    theme: String,
}

#[derive(Deserialize)]
struct SetApiKeyRequest {
    api_key: Option<String>,
}

#[derive(Deserialize)]
struct SubmitClaudeCodeRequest {
    code: String,
}

#[derive(Deserialize)]
struct UpdateScratchpadRequest {
    expected_version: i32,
    content_markdown: String,
}

#[derive(Deserialize)]
struct OnboardingChatRequest {
    message: Option<String>,
}

#[derive(Deserialize)]
struct SwitchRevisionRequest {
    revision_number: i32,
}

#[derive(Deserialize)]
struct CreateChatSessionRequest {
    title: String,
}

#[derive(Deserialize)]
struct SendChatMessageRequest {
    content: String,
    selection: Option<SelectionContext>,
    model: Option<String>,
    effort: Option<String>,
}

#[derive(Deserialize)]
struct AttachProblemRequest {
    exam_scope_id: Uuid,
    study_unit_id: Uuid,
}

#[derive(Deserialize)]
struct ProblemBankQueryParams {
    page: Option<usize>,
    page_size: Option<usize>,
    q: Option<String>,
    difficulty: Option<String>,
    textbook_id: Option<Uuid>,
    origin: Option<String>,
}

#[derive(Serialize)]
struct ProblemWithAttemptsView {
    #[serde(flatten)]
    problem: ProblemView,
    attempts: Vec<ProblemAttemptView>,
}

async fn get_claude_status(State(state): State<AppState>) -> Json<Value> {
    let api_key = state.claude_cli.get_api_key().await;
    let status = state.claude_auth.probe_status(api_key.as_deref()).await;
    Json(serde_json::to_value(status).unwrap_or_else(|_| json!({})))
}

async fn post_claude_login(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let attempt = state.claude_auth.start_oauth_login().await?;
    Ok(Json(
        serde_json::to_value(attempt).map_err(anyhow::Error::from)?,
    ))
}

async fn post_claude_login_code(
    State(state): State<AppState>,
    Json(body): Json<SubmitClaudeCodeRequest>,
) -> Result<Json<Value>, ApiError> {
    let api_key = state.claude_cli.get_api_key().await;
    let status = state
        .claude_auth
        .submit_oauth_code(&body.code, api_key.as_deref())
        .await
        .map_err(|e| ApiError::bad_request(e.to_string()))?;
    Ok(Json(
        serde_json::to_value(status).map_err(anyhow::Error::from)?,
    ))
}

async fn post_claude_logout(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    state.claude_cli.set_api_key(None).await;
    let status = state.claude_auth.logout(None).await?;
    Ok(Json(
        serde_json::to_value(status).map_err(anyhow::Error::from)?,
    ))
}

async fn post_claude_api_key(
    State(state): State<AppState>,
    Json(body): Json<SetApiKeyRequest>,
) -> Json<Value> {
    state.claude_cli.set_api_key(body.api_key).await;
    let api_key = state.claude_cli.get_api_key().await;
    let status = state.claude_auth.probe_status(api_key.as_deref()).await;
    Json(serde_json::to_value(status).unwrap_or_else(|_| json!({})))
}

async fn get_user_handler(State(state): State<AppState>) -> Result<Json<UserProfile>, ApiError> {
    let row =
        sqlx::query("SELECT id, handle, display_name, ui_locale, theme FROM users WHERE id = $1")
            .bind(state.default_user.id)
            .fetch_one(&state.pool)
            .await?;

    Ok(Json(UserProfile {
        id: row.try_get("id")?,
        handle: row.try_get("handle")?,
        display_name: row.try_get("display_name")?,
        ui_locale: row.try_get("ui_locale")?,
        theme: row.try_get("theme")?,
    }))
}

async fn put_user_preferences_handler(
    State(state): State<AppState>,
    Json(req): Json<UpdatePreferencesRequest>,
) -> Result<Json<UserProfile>, ApiError> {
    let updated = update_user_preferences(
        &state.pool,
        state.default_user.id,
        &req.ui_locale,
        &req.theme,
    )
    .await?;
    Ok(Json(updated))
}

async fn get_settings_handler(
    State(state): State<AppState>,
) -> Result<Json<UserSettings>, ApiError> {
    let settings = get_user_settings(&state.pool, state.default_user.id).await?;
    Ok(Json(settings))
}

async fn put_settings_handler(
    State(state): State<AppState>,
    Json(req): Json<UserSettings>,
) -> Result<Json<UserSettings>, ApiError> {
    let updated = update_user_settings(&state.pool, state.default_user.id, &req).await?;
    Ok(Json(updated))
}

async fn post_mcp_handler(State(state): State<AppState>, Json(payload): Json<Value>) -> Response {
    let ctx = McpContext {
        pool: state.pool.clone(),
        user_id: state.default_user.id,
        storage_dir: Some(state.storage_dir.clone()),
        skills_dir: Some(state.skills_dir.clone()),
        runtime: Some(state.agent_runtime.clone()),
        active_scope_jobs: Some(state.active_scope_jobs.clone()),
        mcp_self_url: Some(state.mcp_self_url.clone()),
    };
    match handle_mcp_jsonrpc(&ctx, payload).await {
        Some(resp) => (StatusCode::OK, Json(resp)).into_response(),
        None => StatusCode::ACCEPTED.into_response(),
    }
}

async fn get_user_scratchpad(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let pad = get_or_create_scratchpad(
        &state.pool,
        state.default_user.id,
        ScratchpadScope::User,
        None,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(pad).map_err(anyhow::Error::from)?,
    ))
}

async fn put_user_scratchpad(
    State(state): State<AppState>,
    Json(req): Json<UpdateScratchpadRequest>,
) -> Result<Json<Value>, ApiError> {
    let pad = get_or_create_scratchpad(
        &state.pool,
        state.default_user.id,
        ScratchpadScope::User,
        None,
    )
    .await?;
    let updated = replace_scratchpad(
        &state.pool,
        pad.id,
        req.expected_version,
        &req.content_markdown,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(updated).map_err(anyhow::Error::from)?,
    ))
}

async fn get_exam_scratchpad(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let pad = get_or_create_scratchpad(
        &state.pool,
        state.default_user.id,
        ScratchpadScope::ExamScope,
        Some(scope_id),
    )
    .await?;
    Ok(Json(
        serde_json::to_value(pad).map_err(anyhow::Error::from)?,
    ))
}

async fn put_exam_scratchpad(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
    Json(req): Json<UpdateScratchpadRequest>,
) -> Result<Json<Value>, ApiError> {
    let pad = get_or_create_scratchpad(
        &state.pool,
        state.default_user.id,
        ScratchpadScope::ExamScope,
        Some(scope_id),
    )
    .await?;
    let updated = replace_scratchpad(
        &state.pool,
        pad.id,
        req.expected_version,
        &req.content_markdown,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(updated).map_err(anyhow::Error::from)?,
    ))
}

async fn get_textbooks_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let books = list_textbooks(&state.pool, state.default_user.id).await?;
    Ok(Json(
        serde_json::to_value(books).map_err(anyhow::Error::from)?,
    ))
}

async fn post_textbooks_handler(
    State(state): State<AppState>,
    mut multipart: Multipart,
) -> Result<Json<Value>, ApiError> {
    let mut title = String::new();
    let mut filename = String::from("uploaded.md");
    let temp_upload_dir = state.storage_dir.join("uploads_tmp");
    tokio::fs::create_dir_all(&temp_upload_dir)
        .await
        .map_err(ApiError::internal)?;
    let temp_file_path = temp_upload_dir.join(format!("{}.part", Uuid::new_v4()));
    let mut has_file = false;

    while let Some(mut field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::bad_request(e.to_string()))?
    {
        let name = field.name().unwrap_or("").to_string();
        if name == "title" {
            title = field
                .text()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
        } else if name == "file" {
            if let Some(fname) = field.file_name() {
                filename = fname.to_string();
            }
            let mut out_file = tokio::fs::File::create(&temp_file_path)
                .await
                .map_err(ApiError::internal)?;
            while let Some(chunk) = field
                .chunk()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?
            {
                tokio::io::AsyncWriteExt::write_all(&mut out_file, &chunk)
                    .await
                    .map_err(ApiError::internal)?;
            }
            tokio::io::AsyncWriteExt::flush(&mut out_file)
                .await
                .map_err(ApiError::internal)?;
            has_file = true;
        }
    }

    if !has_file {
        let _ = tokio::fs::remove_file(&temp_file_path).await;
        return Err(ApiError::bad_request("missing `file` field"));
    }

    let registered = register_uploaded_textbook_from_temp_file(
        &state.pool,
        &state.storage_dir,
        state.default_user.id,
        &title,
        &filename,
        &temp_file_path,
    )
    .await?;

    let bg_pool = state.pool.clone();
    let bg_storage = state.storage_dir.clone();
    let bg_skills = state.skills_dir.clone();
    let bg_runtime = state.agent_runtime.clone();
    let bg_mcp = Some(state.mcp_self_url.clone());
    let book_id = registered.id;

    tokio::spawn(async move {
        if let Err(err) = orchestrate_textbook_extraction(
            &bg_pool,
            &bg_storage,
            &bg_skills,
            bg_runtime,
            bg_mcp,
            book_id,
        )
        .await
        {
            tracing::error!("textbook extraction failed for {}: {}", book_id, err);
        }
    });

    Ok(Json(
        serde_json::to_value(registered).map_err(anyhow::Error::from)?,
    ))
}

#[derive(Deserialize)]
struct RetryExtractQuery {
    #[serde(default)]
    reset: bool,
}

async fn post_retry_textbook_extract_handler(
    State(state): State<AppState>,
    AxumPath(textbook_id): AxumPath<Uuid>,
    Query(query): Query<RetryExtractQuery>,
) -> Result<Json<Value>, ApiError> {
    if query.reset {
        sqlx::query("DELETE FROM textbook_chunk_results WHERE textbook_id = $1")
            .bind(textbook_id)
            .execute(&state.pool)
            .await?;
        sqlx::query("UPDATE textbooks SET completed_chunks = 0 WHERE id = $1")
            .bind(textbook_id)
            .execute(&state.pool)
            .await?;
    }

    sqlx::query(
        "UPDATE textbooks SET extraction_status = 'processing', error_message = NULL, updated_at = NOW() WHERE id = $1",
    )
    .bind(textbook_id)
    .execute(&state.pool)
    .await?;

    let bg_pool = state.pool.clone();
    let bg_storage = state.storage_dir.clone();
    let bg_skills = state.skills_dir.clone();
    let bg_runtime = state.agent_runtime.clone();
    let bg_mcp = Some(state.mcp_self_url.clone());

    tokio::spawn(async move {
        if let Err(err) = orchestrate_textbook_extraction(
            &bg_pool,
            &bg_storage,
            &bg_skills,
            bg_runtime,
            bg_mcp,
            textbook_id,
        )
        .await
        {
            tracing::error!(
                "textbook retry extraction failed for {}: {}",
                textbook_id,
                err
            );
        }
    });

    Ok(Json(
        json!({ "restarted": true, "reset": query.reset, "textbook_id": textbook_id }),
    ))
}

async fn delete_textbook_handler(
    State(state): State<AppState>,
    AxumPath(textbook_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    delete_textbook(
        &state.pool,
        &state.storage_dir,
        state.default_user.id,
        textbook_id,
    )
    .await?;
    Ok(Json(json!({ "deleted": true })))
}

async fn get_textbook_detail_handler(
    State(state): State<AppState>,
    AxumPath(textbook_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let books = list_textbooks(&state.pool, state.default_user.id).await?;
    let book = books
        .into_iter()
        .find(|b| b.id == textbook_id)
        .ok_or_else(|| ApiError::bad_request("textbook not found"))?;
    let sections = list_textbook_sections(&state.pool, textbook_id).await?;
    let figures = list_textbook_figures(&state.pool, textbook_id).await?;
    let extracted_markdown = if let Some(path) = &book.extracted_markdown_path {
        tokio::fs::read_to_string(path).await.ok()
    } else {
        None
    };

    Ok(Json(json!({
        "textbook": book,
        "sections": sections,
        "figures": figures,
        "extracted_markdown": extracted_markdown,
    })))
}

async fn get_textbook_raw_pdf_handler(
    State(state): State<AppState>,
    AxumPath(textbook_id): AxumPath<Uuid>,
) -> Result<Response, ApiError> {
    let row = sqlx::query(
        "SELECT file_path, source_format FROM textbooks WHERE id = $1 AND user_id = $2",
    )
    .bind(textbook_id)
    .bind(state.default_user.id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::bad_request("textbook not found"))?;

    let source_format: String = row.try_get("source_format").map_err(anyhow::Error::from)?;
    if source_format != "pdf" {
        return Err(ApiError::bad_request("textbook is not a PDF"));
    }
    let file_path: String = row.try_get("file_path").map_err(anyhow::Error::from)?;
    let bytes = tokio::fs::read(&file_path)
        .await
        .map_err(|e| ApiError::bad_request(format!("raw PDF unavailable: {e}")))?;

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/pdf")
        .header(header::CONTENT_DISPOSITION, "inline")
        .body(Body::from(bytes))
        .map_err(|e| ApiError::from(anyhow::Error::from(e)))
}

async fn get_textbook_section_raw_pdf_handler(
    State(state): State<AppState>,
    AxumPath((textbook_id, section_id)): AxumPath<(Uuid, Uuid)>,
) -> Result<Response, ApiError> {
    let row = sqlx::query(
        r#"
        SELECT t.file_path, t.source_format, s.start_page, s.end_page, s.raw_slice_pdf_path
        FROM textbook_sections s
        JOIN textbooks t ON t.id = s.textbook_id
        WHERE t.id = $1 AND s.id = $2 AND t.user_id = $3
        "#,
    )
    .bind(textbook_id)
    .bind(section_id)
    .bind(state.default_user.id)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| ApiError::bad_request("textbook section not found"))?;

    let source_format: String = row.try_get("source_format").map_err(anyhow::Error::from)?;
    if source_format != "pdf" {
        return Err(ApiError::bad_request("textbook is not a PDF"));
    }

    let existing_slice: Option<String> = row
        .try_get("raw_slice_pdf_path")
        .map_err(anyhow::Error::from)?;
    if let Some(slice_path) = existing_slice {
        if let Ok(bytes) = tokio::fs::read(&slice_path).await {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/pdf")
                .header(header::CONTENT_DISPOSITION, "inline")
                .body(Body::from(bytes))
                .map_err(|e| ApiError::from(anyhow::Error::from(e)));
        }
    }

    let full_pdf_path: String = row.try_get("file_path").map_err(anyhow::Error::from)?;
    let start_page: Option<i32> = row.try_get("start_page").map_err(anyhow::Error::from)?;
    let end_page: Option<i32> = row.try_get("end_page").map_err(anyhow::Error::from)?;

    let target_bytes = if let (Some(sp), Some(ep)) = (start_page, end_page) {
        let slices_dir = state
            .storage_dir
            .join("textbooks")
            .join(textbook_id.to_string())
            .join("slices");
        tokio::fs::create_dir_all(&slices_dir)
            .await
            .map_err(anyhow::Error::from)?;
        let out_slice = slices_dir.join(format!("section_{section_id}_p{sp}_{ep}.pdf"));
        if !out_slice.exists() {
            slice_raw_pdf_range(std::path::Path::new(&full_pdf_path), &out_slice, sp, ep).await?;
        }
        let path_str = out_slice.to_string_lossy().to_string();
        let _ = sqlx::query("UPDATE textbook_sections SET raw_slice_pdf_path = $2 WHERE id = $1")
            .bind(section_id)
            .bind(&path_str)
            .execute(&state.pool)
            .await;
        tokio::fs::read(&out_slice)
            .await
            .map_err(anyhow::Error::from)?
    } else {
        tokio::fs::read(&full_pdf_path)
            .await
            .map_err(anyhow::Error::from)?
    };

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/pdf")
        .header(header::CONTENT_DISPOSITION, "inline")
        .body(Body::from(target_bytes))
        .map_err(|e| ApiError::from(anyhow::Error::from(e)))
}

async fn get_textbook_progress_sse(
    State(state): State<AppState>,
    AxumPath(textbook_id): AxumPath<Uuid>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let pool = state.pool.clone();
    let stream = async_stream::stream! {
        loop {
            let row_opt = sqlx::query(
                "SELECT extraction_status, total_chunks, completed_chunks, error_message FROM textbooks WHERE id = $1"
            )
            .bind(textbook_id)
            .fetch_optional(&pool)
            .await
            .ok()
            .flatten();

            if let Some(row) = row_opt {
                let status: String = row.try_get("extraction_status").unwrap_or_else(|_| "failed".to_string());
                let total: i32 = row.try_get("total_chunks").unwrap_or(0);
                let completed: i32 = row.try_get("completed_chunks").unwrap_or(0);
                let err: Option<String> = row.try_get("error_message").ok().flatten();

                let payload = json!({
                    "extraction_status": status,
                    "total_chunks": total,
                    "completed_chunks": completed,
                    "error_message": err,
                });

                yield Ok(Event::default().data(payload.to_string()));

                if status == "completed" || status == "failed" {
                    break;
                }
            } else {
                break;
            }

            tokio::time::sleep(Duration::from_millis(800)).await;
        }
    };

    Sse::new(stream).keep_alive(KeepAlive::default())
}

async fn get_exam_scopes_handler(State(state): State<AppState>) -> Result<Json<Value>, ApiError> {
    let scopes = list_exam_scopes(&state.pool, state.default_user.id).await?;
    Ok(Json(
        serde_json::to_value(scopes).map_err(anyhow::Error::from)?,
    ))
}

async fn post_exam_scope_handler(
    State(state): State<AppState>,
    Json(input): Json<CreateExamScopeInput>,
) -> Result<Json<Value>, ApiError> {
    let created = create_exam_scope(&state.pool, state.default_user.id, input).await?;
    Ok(Json(
        serde_json::to_value(created).map_err(anyhow::Error::from)?,
    ))
}

async fn get_exam_scope_detail_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let scope = get_exam_scope(&state.pool, scope_id).await?;
    Ok(Json(
        serde_json::to_value(scope).map_err(anyhow::Error::from)?,
    ))
}

async fn post_onboarding_chat_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
    Json(req): Json<OnboardingChatRequest>,
) -> Result<Json<Value>, ApiError> {
    let reply = advance_onboarding_chat(
        &state.pool,
        &state.skills_dir,
        state.agent_runtime.clone(),
        Some(state.mcp_self_url.clone()),
        scope_id,
        req.message,
    )
    .await?;

    let scope = get_exam_scope(&state.pool, scope_id).await?;
    let messages = if let Some(sid) = scope.onboarding_session_id {
        list_chat_messages(&state.pool, sid).await?
    } else {
        Vec::new()
    };

    Ok(Json(json!({
        "reply": reply,
        "messages": messages,
        "scope": scope,
    })))
}

fn encode_agent_stream_sse_event(ev: AgentStreamEvent) -> Option<Event> {
    let payload = match ev {
        AgentStreamEvent::TextDelta(delta) => json!({
            "type": "text_delta",
            "delta": delta,
        }),
        AgentStreamEvent::ToolStart(tool) => json!({
            "type": "tool_start",
            "tool": tool,
        }),
        AgentStreamEvent::InteractiveUi(widget) => json!({
            "type": "interactive_ui",
            "widget": widget,
        }),
        AgentStreamEvent::FinalResult { .. } => return None,
    };

    Some(Event::default().data(payload.to_string()))
}

async fn post_onboarding_chat_stream_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
    Json(req): Json<OnboardingChatRequest>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let (tx, mut rx) = tokio::sync::mpsc::channel::<AgentStreamEvent>(128);
    let pool = state.pool.clone();
    let skills_dir = state.skills_dir.clone();
    let runtime = state.agent_runtime.clone();
    let mcp_url = Some(state.mcp_self_url.clone());
    let user_msg = req.message;

    let mut handle = tokio::spawn(async move {
        let reply = advance_onboarding_chat_streaming(
            &pool,
            &skills_dir,
            runtime,
            mcp_url,
            scope_id,
            user_msg,
            Some(tx),
        )
        .await?;
        let scope = get_exam_scope(&pool, scope_id).await?;
        let messages = if let Some(sid) = scope.onboarding_session_id {
            list_chat_messages(&pool, sid).await?
        } else {
            Vec::new()
        };

        Ok::<Value, anyhow::Error>(json!({
            "type": "done",
            "reply": reply,
            "messages": messages,
            "scope": scope,
        }))
    });

    let stream = async_stream::stream! {
        while let Some(ev) = rx.recv().await {
            if let Some(sse_event) = encode_agent_stream_sse_event(ev) {
                yield Ok(sse_event);
            }
        }

        let final_payload = match (&mut handle).await {
            Ok(Ok(done_json)) => done_json,
            Ok(Err(err)) => json!({
                "type": "error",
                "error": err.to_string(),
            }),
            Err(join_err) => json!({
                "type": "error",
                "error": join_err.to_string(),
            }),
        };

        yield Ok(Event::default().data(final_payload.to_string()));
    };

    Sse::new(stream).keep_alive(KeepAlive::default())
}

async fn post_generate_scope_materials_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let is_already_running = {
        let guard = state.active_scope_jobs.lock().await;
        guard.contains(&scope_id)
    };

    if !is_already_running {
        sqlx::query(
            "UPDATE exam_scopes SET generation_status = 'generating', generation_error = NULL, updated_at = NOW() WHERE id = $1",
        )
        .bind(scope_id)
        .execute(&state.pool)
        .await?;

        spawn_background_scope_generation(
            state.pool.clone(),
            state.skills_dir.clone(),
            state.agent_runtime.clone(),
            Some(state.mcp_self_url.clone()),
            state.active_scope_jobs.clone(),
            scope_id,
        );
    }

    let scope = get_exam_scope(&state.pool, scope_id).await?;
    Ok(Json(
        serde_json::to_value(scope).map_err(anyhow::Error::from)?,
    ))
}

async fn get_scope_units_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let units = list_study_units(&state.pool, scope_id).await?;
    Ok(Json(
        serde_json::to_value(units).map_err(anyhow::Error::from)?,
    ))
}

async fn post_switch_revision_handler(
    State(state): State<AppState>,
    AxumPath(unit_id): AxumPath<Uuid>,
    Json(req): Json<SwitchRevisionRequest>,
) -> Result<Json<Value>, ApiError> {
    let updated = switch_study_unit_revision(&state.pool, unit_id, req.revision_number).await?;
    Ok(Json(
        serde_json::to_value(updated).map_err(anyhow::Error::from)?,
    ))
}

async fn get_scope_chat_sessions_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let sessions = list_chat_sessions(&state.pool, scope_id, Some("study")).await?;
    Ok(Json(
        serde_json::to_value(sessions).map_err(anyhow::Error::from)?,
    ))
}

async fn post_scope_chat_session_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
    Json(req): Json<CreateChatSessionRequest>,
) -> Result<Json<Value>, ApiError> {
    let created =
        create_study_chat_session(&state.pool, state.default_user.id, scope_id, &req.title).await?;
    Ok(Json(
        serde_json::to_value(created).map_err(anyhow::Error::from)?,
    ))
}

async fn get_chat_messages_handler(
    State(state): State<AppState>,
    AxumPath(session_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let msgs = list_chat_messages(&state.pool, session_id).await?;
    Ok(Json(
        serde_json::to_value(msgs).map_err(anyhow::Error::from)?,
    ))
}

async fn post_chat_message_handler(
    State(state): State<AppState>,
    AxumPath(session_id): AxumPath<Uuid>,
    Json(req): Json<SendChatMessageRequest>,
) -> Result<Json<Value>, ApiError> {
    let reply = send_study_chat_message_streaming(
        &state.pool,
        &state.skills_dir,
        state.agent_runtime.clone(),
        Some(state.mcp_self_url.clone()),
        session_id,
        &req.content,
        req.selection,
        StudyChatTurnOptions {
            model: req.model,
            effort: req.effort,
        },
        None,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(reply).map_err(anyhow::Error::from)?,
    ))
}

async fn post_chat_message_stream_handler(
    State(state): State<AppState>,
    AxumPath(session_id): AxumPath<Uuid>,
    Json(req): Json<SendChatMessageRequest>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let (tx, mut rx) = tokio::sync::mpsc::channel::<AgentStreamEvent>(128);
    let pool = state.pool.clone();
    let skills_dir = state.skills_dir.clone();
    let runtime = state.agent_runtime.clone();
    let mcp_url = Some(state.mcp_self_url.clone());
    let content = req.content;
    let selection = req.selection;
    let options = StudyChatTurnOptions {
        model: req.model,
        effort: req.effort,
    };

    let mut handle = tokio::spawn(async move {
        let reply = send_study_chat_message_streaming(
            &pool,
            &skills_dir,
            runtime,
            mcp_url,
            session_id,
            &content,
            selection,
            options,
            Some(tx),
        )
        .await?;

        Ok::<Value, anyhow::Error>(json!({
            "type": "done",
            "message": reply,
        }))
    });

    let stream = async_stream::stream! {
        while let Some(ev) = rx.recv().await {
            if let Some(sse_event) = encode_agent_stream_sse_event(ev) {
                yield Ok(sse_event);
            }
        }

        let final_payload = match (&mut handle).await {
            Ok(Ok(done_json)) => done_json,
            Ok(Err(err)) => json!({
                "type": "error",
                "error": err.to_string(),
            }),
            Err(join_err) => json!({
                "type": "error",
                "error": join_err.to_string(),
            }),
        };

        yield Ok(Event::default().data(final_payload.to_string()));
    };

    Sse::new(stream).keep_alive(KeepAlive::default())
}

async fn hydrate_problems_with_attempts(
    pool: &PgPool,
    problems: Vec<ProblemView>,
) -> anyhow::Result<Vec<ProblemWithAttemptsView>> {
    let mut out = Vec::with_capacity(problems.len());
    for problem in problems {
        let attempts = list_problem_attempts(pool, problem.id).await?;
        out.push(ProblemWithAttemptsView { problem, attempts });
    }
    Ok(out)
}

async fn get_scope_problems_handler(
    State(state): State<AppState>,
    AxumPath(scope_id): AxumPath<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let problems = list_problems(&state.pool, state.default_user.id, Some(scope_id), false).await?;
    let hydrated = hydrate_problems_with_attempts(&state.pool, problems).await?;
    Ok(Json(
        serde_json::to_value(hydrated).map_err(anyhow::Error::from)?,
    ))
}

async fn get_problem_bank_handler(
    State(state): State<AppState>,
    Query(params): Query<ProblemBankQueryParams>,
) -> Result<Json<Value>, ApiError> {
    let page = params.page.unwrap_or(1).max(1);
    let page_size = params.page_size.unwrap_or(15).clamp(1, 100);
    let (problems, total) = list_problem_bank_paginated(
        &state.pool,
        state.default_user.id,
        &ProblemBankFilter {
            page,
            page_size,
            query: params.q,
            difficulty: params.difficulty,
            textbook_id: params.textbook_id,
            origin: params.origin,
        },
    )
    .await?;
    let hydrated = hydrate_problems_with_attempts(&state.pool, problems).await?;
    let total_pages = if total <= 0 {
        1
    } else {
        (total as usize).div_ceil(page_size)
    };

    Ok(Json(json!({
        "items": hydrated,
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": total_pages,
    })))
}

async fn post_problem_attempt_handler(
    State(state): State<AppState>,
    AxumPath(problem_id): AxumPath<Uuid>,
    mut multipart: Multipart,
) -> Result<Json<Value>, ApiError> {
    let mut submitted_answer = String::new();
    let mut chat_session_id: Option<Uuid> = None;
    let mut images: Vec<UploadedSolutionImage> = Vec::new();

    while let Some(field) = multipart
        .next_field()
        .await
        .map_err(|e| ApiError::bad_request(e.to_string()))?
    {
        let field_name = field.name().unwrap_or("").to_string();
        if field_name == "submitted_answer_markdown" {
            submitted_answer = field
                .text()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
        } else if field_name == "chat_session_id" {
            let raw = field
                .text()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            if !raw.trim().is_empty() {
                chat_session_id = Some(
                    Uuid::parse_str(raw.trim())
                        .map_err(|e| ApiError::bad_request(e.to_string()))?,
                );
            }
        } else if field_name == "images" || field_name == "image" {
            let filename = field
                .file_name()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| format!("solution_{}.png", images.len() + 1));
            let content_type = field
                .content_type()
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| "image/png".to_string());
            let bytes = field
                .bytes()
                .await
                .map_err(|e| ApiError::bad_request(e.to_string()))?;
            if !bytes.is_empty() {
                images.push(UploadedSolutionImage {
                    filename,
                    mime_type: content_type,
                    bytes: bytes.to_vec(),
                });
            }
        }
    }

    if submitted_answer.trim().is_empty() && images.is_empty() {
        return Err(ApiError::bad_request(
            "Provide either a typed answer or at least one solution photo.",
        ));
    }

    let graded = submit_problem_attempt_and_grade(
        &state.pool,
        &state.storage_dir,
        &state.skills_dir,
        state.agent_runtime.clone(),
        state.default_user.id,
        problem_id,
        &submitted_answer,
        images,
        chat_session_id,
    )
    .await?;

    Ok(Json(
        serde_json::to_value(graded).map_err(anyhow::Error::from)?,
    ))
}

async fn post_synthesize_problems_handler(
    State(state): State<AppState>,
    Json(input): Json<SynthesizeProblemsInput>,
) -> Result<Json<Value>, ApiError> {
    let created = synthesize_problems_into_bank(
        &state.pool,
        &state.skills_dir,
        state.agent_runtime.clone(),
        state.default_user.id,
        input,
    )
    .await?;
    Ok(Json(
        serde_json::to_value(created).map_err(anyhow::Error::from)?,
    ))
}

async fn post_attach_bank_problem_handler(
    State(state): State<AppState>,
    AxumPath(problem_id): AxumPath<Uuid>,
    Json(req): Json<AttachProblemRequest>,
) -> Result<Json<Value>, ApiError> {
    let orig = sqlx::query(
        r#"
        SELECT problem_type, difficulty, prompt_markdown, choices_json,
               reference_solution_markdown, grading_rubric_markdown, concept_tags
        FROM problems
        WHERE id = $1
        "#,
    )
    .bind(problem_id)
    .fetch_one(&state.pool)
    .await?;

    let scope = get_exam_scope(&state.pool, req.exam_scope_id).await?;
    let attach_reason = if scope.output_language == "en" {
        "Attached from Problem Bank"
    } else {
        "문제은행에서 추가됨"
    };

    let cloned_id = Uuid::new_v4();
    let mut tx = state.pool.begin().await?;

    sqlx::query(
        r#"
        INSERT INTO problems (
            id, user_id, origin, exam_scope_id, study_unit_id, parent_problem_id,
            display_order, problem_type, difficulty, prompt_markdown, choices_json,
            reference_solution_markdown, grading_rubric_markdown, concept_tags,
            is_recommended, recommendation_reason, in_problem_bank
        )
        VALUES ($1, $2, 'ai_generated', $3, $4, $5, 999, $6, $7, $8, $9, $10, $11, $12, TRUE, $13, FALSE)
        "#,
    )
    .bind(cloned_id)
    .bind(state.default_user.id)
    .bind(req.exam_scope_id)
    .bind(req.study_unit_id)
    .bind(problem_id)
    .bind(orig.try_get::<String, _>("problem_type")?)
    .bind(orig.try_get::<String, _>("difficulty")?)
    .bind(orig.try_get::<String, _>("prompt_markdown")?)
    .bind(orig.try_get::<Value, _>("choices_json")?)
    .bind(orig.try_get::<String, _>("reference_solution_markdown")?)
    .bind(orig.try_get::<String, _>("grading_rubric_markdown")?)
    .bind(orig.try_get::<Value, _>("concept_tags")?)
    .bind(attach_reason)
    .execute(&mut *tx)
    .await?;

    let directive = format!("\n\n:::problem{{id=\"{cloned_id}\"}}\n:::");
    sqlx::query(
        r#"
        UPDATE study_unit_revisions r
        SET content_markdown = r.content_markdown || $2
        FROM study_units u
        WHERE u.id = $1
          AND r.study_unit_id = u.id
          AND r.revision_number = u.active_revision_number
        "#,
    )
    .bind(req.study_unit_id)
    .bind(&directive)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    let _ = ensure_scope_problems_localized(
        &state.pool,
        state.agent_runtime.clone(),
        req.exam_scope_id,
    )
    .await;

    Ok(Json(json!({
        "attached_problem_id": cloned_id,
        "study_unit_id": req.study_unit_id,
    })))
}

pub fn build_router(state: AppState) -> Router {
    let attempts_dir = state.storage_dir.join("attempts");
    let textbooks_dir = state.storage_dir.join("textbooks");
    let cors = CorsLayer::new()
        .allow_origin(Any)
        .allow_methods(Any)
        .allow_headers(Any);

    Router::new()
        .route("/api/system/claude/status", get(get_claude_status))
        .route("/api/system/claude/login", post(post_claude_login))
        .route(
            "/api/system/claude/login/code",
            post(post_claude_login_code),
        )
        .route("/api/system/claude/logout", post(post_claude_logout))
        .route("/api/system/claude/api-key", post(post_claude_api_key))
        .route("/api/user", get(get_user_handler))
        .route("/api/user/preferences", put(put_user_preferences_handler))
        .route(
            "/api/settings",
            get(get_settings_handler).put(put_settings_handler),
        )
        .route("/api/mcp", post(post_mcp_handler))
        .route(
            "/api/scratchpads/user",
            get(get_user_scratchpad).put(put_user_scratchpad),
        )
        .route(
            "/api/scratchpads/exam-scopes/{scope_id}",
            get(get_exam_scratchpad).put(put_exam_scratchpad),
        )
        .route(
            "/api/textbooks",
            get(get_textbooks_handler).post(post_textbooks_handler),
        )
        .route(
            "/api/textbooks/{id}",
            get(get_textbook_detail_handler).delete(delete_textbook_handler),
        )
        .route(
            "/api/textbooks/{id}/raw-pdf",
            get(get_textbook_raw_pdf_handler),
        )
        .route(
            "/api/textbooks/{id}/sections/{section_id}/raw-pdf",
            get(get_textbook_section_raw_pdf_handler),
        )
        .route(
            "/api/textbooks/{id}/extract",
            post(post_retry_textbook_extract_handler),
        )
        .route(
            "/api/textbooks/{id}/progress-sse",
            get(get_textbook_progress_sse),
        )
        .route(
            "/api/exam-scopes",
            get(get_exam_scopes_handler).post(post_exam_scope_handler),
        )
        .route("/api/exam-scopes/{id}", get(get_exam_scope_detail_handler))
        .route(
            "/api/exam-scopes/{id}/onboarding/chat",
            post(post_onboarding_chat_handler),
        )
        .route(
            "/api/exam-scopes/{id}/onboarding/chat/stream",
            post(post_onboarding_chat_stream_handler),
        )
        .route(
            "/api/exam-scopes/{id}/generate",
            post(post_generate_scope_materials_handler),
        )
        .route("/api/exam-scopes/{id}/units", get(get_scope_units_handler))
        .route(
            "/api/study-units/{unit_id}/switch-revision",
            post(post_switch_revision_handler),
        )
        .route(
            "/api/exam-scopes/{id}/chat-sessions",
            get(get_scope_chat_sessions_handler).post(post_scope_chat_session_handler),
        )
        .route(
            "/api/chat-sessions/{session_id}/messages",
            get(get_chat_messages_handler).post(post_chat_message_handler),
        )
        .route(
            "/api/chat-sessions/{session_id}/messages/stream",
            post(post_chat_message_stream_handler),
        )
        .route(
            "/api/exam-scopes/{id}/problems",
            get(get_scope_problems_handler),
        )
        .route("/api/problem-bank", get(get_problem_bank_handler))
        .route(
            "/api/problem-bank/synthesize",
            post(post_synthesize_problems_handler),
        )
        .route(
            "/api/problem-bank/{problem_id}/attach",
            post(post_attach_bank_problem_handler),
        )
        .route(
            "/api/problems/{problem_id}/attempts",
            post(post_problem_attempt_handler),
        )
        .nest_service("/api/storage/attempts", ServeDir::new(attempts_dir))
        .nest_service("/api/storage/textbooks", ServeDir::new(textbooks_dir))
        .layer(DefaultBodyLimit::disable())
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .with_state(state)
}
