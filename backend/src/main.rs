use cheatsheet_backend::agent_runtime::ClaudeCliRuntime;
use cheatsheet_backend::claude_auth::ClaudeAuthManager;
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::server::{build_router, AppState};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::net::TcpListener;
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let _ = dotenvy::dotenv();

    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("cheatsheet_backend=info,tower_http=info")),
        )
        .init();

    let database_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string());
    let bind_addr =
        std::env::var("BACKEND_BIND_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".to_string());
    let storage_dir = PathBuf::from(
        std::env::var("STORAGE_DIR").unwrap_or_else(|_| "./storage".to_string()),
    );
    let skills_dir = PathBuf::from(
        std::env::var("SKILLS_DIR").unwrap_or_else(|_| "./skills".to_string()),
    );
    let claude_bin = std::env::var("CLAUDE_BIN").unwrap_or_else(|_| "claude".to_string());
    let claude_config_dir = std::env::var("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| storage_dir.join("claude-auth"));

    tokio::fs::create_dir_all(storage_dir.join("attempts")).await?;
    tokio::fs::create_dir_all(storage_dir.join("textbooks")).await?;

    let claude_auth = ClaudeAuthManager::new(claude_bin.clone(), claude_config_dir.clone());
    claude_auth.ensure_dedicated_dir().await?;

    let pool = init_db(&database_url).await?;
    let default_user = ensure_default_user(&pool).await?;

    let port = bind_addr
        .rsplit_once(':')
        .map(|(_, p)| p)
        .unwrap_or("8080");
    let mcp_self_url = format!("http://127.0.0.1:{port}/api/mcp");

    let claude_cli = ClaudeCliRuntime::new(claude_bin).with_config_dir(claude_config_dir);
    let runtime: Arc<dyn cheatsheet_backend::agent_runtime::AgentRuntime> =
        Arc::new(claude_cli.clone());
    let active_scope_jobs = Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new()));
    let _ = cheatsheet_backend::textbooks::resume_incomplete_textbooks(
        &pool,
        &storage_dir,
        &skills_dir,
        runtime.clone(),
    )
    .await;
    let _ = cheatsheet_backend::exam_scopes::resume_incomplete_exam_scopes(
        &pool,
        &skills_dir,
        runtime.clone(),
        Some(mcp_self_url.clone()),
        active_scope_jobs.clone(),
    )
    .await;

    let state = AppState {
        pool,
        default_user,
        storage_dir,
        skills_dir,
        claude_cli,
        claude_auth,
        agent_runtime: runtime,
        mcp_self_url,
        active_scope_jobs,
    };

    let app = build_router(state);
    let listener = TcpListener::bind(&bind_addr).await?;
    tracing::info!("cheatsheet backend listening on {}", bind_addr);
    axum::serve(listener, app).await?;

    Ok(())
}
