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

struct StreamingTutorRuntime;

#[async_trait]
impl AgentRuntime for StreamingTutorRuntime {
    async fn run_streaming(
        &self,
        _invocation: AgentInvocation,
        event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let widget = json!({
            "title": "Torque 3D",
            "initialHeight": 300,
            "css": "",
            "html": "<div>3D</div>",
            "jsFunctions": "",
            "jsExpressions": ""
        });
        let full_text = "토크 $\\tau = rF\\sin\\theta$ 입니다.".to_string();

        if let Some(tx) = &event_tx {
            let _ = tx
                .send(AgentStreamEvent::TextDelta("토크 ".to_string()))
                .await;
            let _ = tx
                .send(AgentStreamEvent::InteractiveUi(widget.clone()))
                .await;
            let _ = tx
                .send(AgentStreamEvent::TextDelta(
                    "$\\tau = rF\\sin\\theta$ 입니다.".to_string(),
                ))
                .await;
            let _ = tx
                .send(AgentStreamEvent::FinalResult {
                    text: full_text.clone(),
                    structured_output: None,
                })
                .await;
        }

        Ok(AgentCompletion {
            text: full_text,
            structured_output: None,
            interactive_ui_blocks: vec![widget],
        })
    }
}

fn parse_sse_data_frames(raw_body: &str) -> Vec<Value> {
    raw_body
        .lines()
        .filter_map(|line| line.strip_prefix("data:"))
        .map(str::trim)
        .filter(|payload| !payload.is_empty())
        .filter_map(|payload| serde_json::from_str::<Value>(payload).ok())
        .collect()
}

#[tokio::test]
async fn streams_study_chat_and_onboarding_chat_over_sse() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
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
        agent_runtime: Arc::new(StreamingTutorRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let scope_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/exam-scopes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "title": "SSE 스트리밍 테스트",
                        "description": "",
                        "output_language": "ko",
                        "preserve_english_terms": true,
                        "sources": []
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(scope_res.status(), StatusCode::OK);
    let scope_bytes = scope_res.into_body().collect().await.unwrap().to_bytes();
    let scope_json: Value = serde_json::from_slice(&scope_bytes).unwrap();
    let scope_id = scope_json["id"].as_str().expect("scope id");

    let onboarding_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!(
                    "/api/exam-scopes/{scope_id}/onboarding/chat/stream"
                ))
                .header("content-type", "application/json")
                .body(Body::from(json!({ "message": null }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(onboarding_res.status(), StatusCode::OK);
    let onboarding_ct = onboarding_res
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    assert!(
        onboarding_ct.starts_with("text/event-stream"),
        "expected text/event-stream, got {onboarding_ct}"
    );
    let onboarding_body = String::from_utf8(
        onboarding_res
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    let onboarding_frames = parse_sse_data_frames(&onboarding_body);
    assert!(
        onboarding_frames
            .iter()
            .any(|f| f["type"] == "text_delta" && f["delta"] == "토크 "),
        "expected text_delta frame in onboarding stream: {onboarding_frames:?}"
    );
    assert!(
        onboarding_frames
            .iter()
            .any(|f| f["type"] == "done" && f["messages"].is_array() && f["scope"].is_object()),
        "expected done frame with messages and scope in onboarding stream: {onboarding_frames:?}"
    );

    let session_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/exam-scopes/{scope_id}/chat-sessions"))
                .header("content-type", "application/json")
                .body(Body::from(json!({ "title": "스트리밍 세션" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(session_res.status(), StatusCode::OK);
    let session_bytes = session_res.into_body().collect().await.unwrap().to_bytes();
    let session_json: Value = serde_json::from_slice(&session_bytes).unwrap();
    let session_id = session_json["id"].as_str().expect("session id");

    let chat_stream_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/chat-sessions/{session_id}/messages/stream"))
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "content": "토크 공식을 설명해줘",
                        "selection": null
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(chat_stream_res.status(), StatusCode::OK);
    let chat_body = String::from_utf8(
        chat_stream_res
            .into_body()
            .collect()
            .await
            .unwrap()
            .to_bytes()
            .to_vec(),
    )
    .unwrap();
    let chat_frames = parse_sse_data_frames(&chat_body);
    assert!(
        chat_frames
            .iter()
            .any(|f| f["type"] == "text_delta" && f["delta"] == "토크 "),
        "expected initial text_delta frame: {chat_frames:?}"
    );
    assert!(
        chat_frames
            .iter()
            .any(|f| f["type"] == "interactive_ui" && f["widget"]["title"] == "Torque 3D"),
        "expected interactive_ui frame: {chat_frames:?}"
    );
    assert!(
        chat_frames.iter().any(|f| {
            f["type"] == "done"
                && f["message"]["role"] == "assistant"
                && f["message"]["content_markdown"] == "토크 $\\tau = rF\\sin\\theta$ 입니다."
        }),
        "expected done frame with persisted assistant message: {chat_frames:?}"
    );

    let history_res = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/chat-sessions/{session_id}/messages"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(history_res.status(), StatusCode::OK);
    let history_bytes = history_res.into_body().collect().await.unwrap().to_bytes();
    let history_json: Value = serde_json::from_slice(&history_bytes).unwrap();
    let msgs = history_json.as_array().expect("messages array");
    assert_eq!(msgs.len(), 2);
    assert_eq!(msgs[0]["role"], "user");
    assert_eq!(msgs[1]["role"], "assistant");
}

struct CapturingCliArgsRuntime {
    captured_args: std::sync::Mutex<Vec<String>>,
}

#[async_trait]
impl AgentRuntime for CapturingCliArgsRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let cli_args = cheatsheet_backend::agent_runtime::build_claude_cli_args(&invocation);
        *self.captured_args.lock().unwrap() = cli_args;

        let text = "모델 및 effort 적용 완료".to_string();
        if let Some(tx) = &event_tx {
            let _ = tx.send(AgentStreamEvent::TextDelta(text.clone())).await;
        }

        Ok(AgentCompletion {
            text,
            structured_output: None,
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn forwards_selected_chat_model_and_effort_to_agent_runtime() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let claude_dir = temp.path().join("claude-auth");
    let capturing_rt = Arc::new(CapturingCliArgsRuntime {
        captured_args: std::sync::Mutex::new(Vec::new()),
    });

    let state = AppState {
        pool: pool.clone(),
        default_user,
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: capturing_rt.clone(),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    };

    let app = build_router(state);

    let scope_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/exam-scopes")
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "title": "모델·Effort 선택 테스트",
                        "description": "",
                        "output_language": "ko",
                        "preserve_english_terms": true,
                        "sources": []
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    let scope_bytes = scope_res.into_body().collect().await.unwrap().to_bytes();
    let scope_json: Value = serde_json::from_slice(&scope_bytes).unwrap();
    let scope_id = scope_json["id"].as_str().expect("scope id");

    let session_res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/exam-scopes/{scope_id}/chat-sessions"))
                .header("content-type", "application/json")
                .body(Body::from(json!({ "title": "Effort 세션" }).to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let session_bytes = session_res.into_body().collect().await.unwrap().to_bytes();
    let session_json: Value = serde_json::from_slice(&session_bytes).unwrap();
    let session_id = session_json["id"].as_str().expect("session id");

    let res = app
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/chat-sessions/{session_id}/messages/stream"))
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "content": "깊게 유도해줘",
                        "selection": null,
                        "model": "sonnet",
                        "effort": "xhigh"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let _ = res.into_body().collect().await.unwrap();

    let args = capturing_rt.captured_args.lock().unwrap().clone();
    assert!(
        args.windows(2)
            .any(|pair| pair[0] == "--model" && pair[1] == "sonnet"),
        "expected --model sonnet in CLI args, got: {args:?}"
    );
    assert!(
        args.windows(2)
            .any(|pair| pair[0] == "--effort" && pair[1] == "xhigh"),
        "expected --effort xhigh in CLI args, got: {args:?}"
    );

    let default_res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/chat-sessions/{session_id}/messages/stream"))
                .header("content-type", "application/json")
                .body(Body::from(
                    json!({
                        "content": "기본 설정으로 답해줘",
                        "selection": null,
                        "model": "default",
                        "effort": "default"
                    })
                    .to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(default_res.status(), StatusCode::OK);
    let _ = default_res.into_body().collect().await.unwrap();

    let default_args = capturing_rt.captured_args.lock().unwrap().clone();
    assert!(
        !default_args.iter().any(|a| a == "--model"),
        "explicit model='default' must omit --model even when user_settings.main_model is opus, got: {default_args:?}"
    );
    assert!(
        !default_args.iter().any(|a| a == "--effort"),
        "explicit effort='default' must omit --effort, got: {default_args:?}"
    );
}
