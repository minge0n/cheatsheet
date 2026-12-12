use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent, ClaudeCliRuntime,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::server::{build_router, AppState};
use http_body_util::BodyExt;
use serde_json::{json, Value};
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
    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string());
    let pool = init_db(&db_url).await.unwrap();
    let default_user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();

    let state = AppState {
        pool,
        default_user,
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude"),
        agent_runtime: Arc::new(DummyRuntime),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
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
