use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent, ClaudeCliRuntime,
};
use cheatsheet_backend::claude_auth::ClaudeAuthManager;
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::server::{AppState, build_router};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::mpsc;
use tower::ServiceExt;

struct DummyRuntime;

#[async_trait]
impl AgentRuntime for DummyRuntime {
    async fn run_streaming(
        &self,
        _invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        Ok(AgentCompletion {
            text: "Diagnostic welcome".to_string(),
            structured_output: None,
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn serves_user_preferences_scratchpads_and_mcp_endpoints_over_http() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();

    let claude_dir = temp.path().join("claude-auth");
    let state = AppState {
        pool,
        default_user,
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: Arc::new(DummyRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let user_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/user")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(user_res.status(), StatusCode::OK);
    let user_bytes = user_res.into_body().collect().await.unwrap().to_bytes();
    let user_json: Value = serde_json::from_slice(&user_bytes).unwrap();
    assert_eq!(user_json["handle"], "default");

    let pad_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/scratchpads/user")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(pad_res.status(), StatusCode::OK);

    let mcp_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/mcp")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "jsonrpc": "2.0",
                        "id": 1,
                        "method": "initialize"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(mcp_res.status(), StatusCode::OK);
    let mcp_bytes = mcp_res.into_body().collect().await.unwrap().to_bytes();
    let mcp_json: Value = serde_json::from_slice(&mcp_bytes).unwrap();
    assert_eq!(mcp_json["result"]["serverInfo"]["name"], "cheatsheet-mcp");
}

#[tokio::test]
async fn accepts_large_textbook_uploads_over_previous_80mb_cap() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();

    let claude_dir = temp.path().join("claude-auth");
    let state = AppState {
        pool: pool.clone(),
        default_user,
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: Arc::new(DummyRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let boundary = "----CheatsheetLargeUploadBoundary";
    let mut payload = Vec::with_capacity(86 * 1024 * 1024);
    payload.extend_from_slice(
        format!(
            "--{boundary}\r\nContent-Disposition: form-data; name=\"title\"\r\n\r\nLarge Textbook\r\n--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"large.txt\"\r\nContent-Type: text/plain\r\n\r\n"
        )
        .as_bytes(),
    );
    payload.resize(payload.len() + 85 * 1024 * 1024, b'a');
    payload.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/textbooks")
                .header(
                    "content-type",
                    format!("multipart/form-data; boundary={boundary}"),
                )
                .body(Body::from(payload))
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(res.status(), StatusCode::OK);
    let body_bytes = res.into_body().collect().await.unwrap().to_bytes();
    let created: Value = serde_json::from_slice(&body_bytes).unwrap();
    if let Some(id_str) = created["id"].as_str() {
        if let Ok(book_id) = uuid::Uuid::parse_str(id_str) {
            let _ = sqlx::query("DELETE FROM textbooks WHERE id = $1")
                .bind(book_id)
                .execute(&pool)
                .await;
        }
    }
}

#[tokio::test]
async fn paginates_and_filters_problem_bank_over_http() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let claude_dir = temp.path().join("claude-auth");

    sqlx::query(
        "DELETE FROM problems WHERE user_id = $1 AND prompt_markdown LIKE 'PAGINATION_TEST_%'",
    )
    .bind(default_user.id)
    .execute(&pool)
    .await
    .unwrap();

    for idx in 1..=12 {
        let diff = if idx % 2 == 0 { "hard" } else { "easy" };
        sqlx::query(
            r#"
            INSERT INTO problems (
                id, user_id, origin, display_order, problem_type, difficulty,
                prompt_markdown, concept_tags, in_problem_bank
            )
            VALUES ($1, $2, 'textbook_extracted', $3, 'derivation', $4, $5, $6, TRUE)
            "#,
        )
        .bind(uuid::Uuid::new_v4())
        .bind(default_user.id)
        .bind(idx)
        .bind(diff)
        .bind(format!("PAGINATION_TEST_TORQUE problem #{idx}"))
        .bind(json!(["torque-pagination"]))
        .execute(&pool)
        .await
        .unwrap();
    }

    let state = AppState {
        pool: pool.clone(),
        default_user: default_user.clone(),
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: Arc::new(DummyRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let res = app
        .oneshot(
            Request::builder()
                .uri(
                    "/api/problem-bank?page=2&page_size=4&difficulty=hard&q=PAGINATION_TEST_TORQUE",
                )
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(res.status(), StatusCode::OK);
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let body: Value = serde_json::from_slice(&bytes).unwrap();

    assert_eq!(body["total"], 6);
    assert_eq!(body["page"], 2);
    assert_eq!(body["page_size"], 4);
    assert_eq!(body["total_pages"], 2);
    let items = body["items"].as_array().expect("paginated items array");
    assert_eq!(items.len(), 2);

    sqlx::query(
        "DELETE FROM problems WHERE user_id = $1 AND prompt_markdown LIKE 'PAGINATION_TEST_%'",
    )
    .bind(default_user.id)
    .execute(&pool)
    .await
    .unwrap();
}

#[tokio::test]
async fn settings_omits_legacy_fields_and_reconsolidate_route_is_removed() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let claude_dir = temp.path().join("claude-auth");

    let state = AppState {
        pool,
        default_user,
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: Arc::new(DummyRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let settings_res = app
        .clone()
        .oneshot(
            Request::builder()
                .uri("/api/settings")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(settings_res.status(), StatusCode::OK);
    let settings_bytes = settings_res.into_body().collect().await.unwrap().to_bytes();
    let settings_json: Value = serde_json::from_slice(&settings_bytes).unwrap();
    let obj = settings_json.as_object().expect("settings JSON object");

    assert!(obj.contains_key("main_model"));
    assert!(obj.contains_key("subagent_model"));
    assert!(obj.contains_key("context_window_tokens"));
    assert!(
        !obj.contains_key("pages_per_chunk"),
        "legacy pages_per_chunk must not be exposed on /api/settings"
    );
    assert!(
        !obj.contains_key("extraction_model"),
        "legacy extraction_model must not be exposed on /api/settings"
    );
    assert!(
        !obj.contains_key("tutor_model"),
        "legacy tutor_model must not be exposed on /api/settings"
    );

    let reconsolidate_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/api/textbooks/{}/reconsolidate",
                    uuid::Uuid::new_v4()
                ))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(
        reconsolidate_res.status(),
        StatusCode::NOT_FOUND,
        "legacy /api/textbooks/{{id}}/reconsolidate endpoint must be removed"
    );
}
