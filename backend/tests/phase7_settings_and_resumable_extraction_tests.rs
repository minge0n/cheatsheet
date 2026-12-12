use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent,
};
use cheatsheet_backend::db::{
    ensure_default_user, get_user_settings, init_db, update_user_settings, UserSettings,
};
use cheatsheet_backend::textbooks::{
    extract_textbook_parallel, list_textbook_sections, register_uploaded_textbook,
};
use serde_json::json;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::sync::mpsc;

struct FailOnceOnLastChunkRuntime {
    calls: AtomicUsize,
    fail_on_third: AtomicUsize,
}

#[async_trait]
impl AgentRuntime for FailOnceOnLastChunkRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        self.calls.fetch_add(1, Ordering::SeqCst);

        if invocation.input.text.contains("chunk #3")
            && self.fail_on_third.fetch_add(1, Ordering::SeqCst) == 0
        {
            anyhow::bail!("simulated transient rate limit on chunk 3");
        }

        let label = if invocation.input.text.contains("chunk #1") {
            "Ch 1"
        } else if invocation.input.text.contains("chunk #2") {
            "Ch 2"
        } else {
            "Ch 3"
        };

        let payload = json!({
            "sections": [
                {
                    "chapter_label": label,
                    "title": format!("Title {label}"),
                    "start_page": 1,
                    "end_page": 2,
                    "content_markdown": format!("Content for {label}")
                }
            ],
            "problems": []
        });

        Ok(AgentCompletion {
            text: payload.to_string(),
            structured_output: Some(payload),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn persists_and_updates_full_user_settings() {
    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string());
    let pool = init_db(&db_url).await.unwrap();
    let user = ensure_default_user(&pool).await.unwrap();

    let defaults = get_user_settings(&pool, user.id).await.unwrap();
    assert!(defaults.extraction_concurrency >= 1);

    let updated = update_user_settings(
        &pool,
        user.id,
        &UserSettings {
            ui_locale: "ko".to_string(),
            theme: "dark".to_string(),
            default_output_language: "en".to_string(),
            default_preserve_english_terms: false,
            extraction_concurrency: 10,
            pages_per_chunk: 12,
            extraction_model: "sonnet".to_string(),
            tutor_model: "opus".to_string(),
            main_model: "opus".to_string(),
            subagent_model: "sonnet".to_string(),
            context_window_tokens: 850_000,
        },
    )
    .await
    .unwrap();

    assert_eq!(updated.extraction_concurrency, 10);
    assert_eq!(updated.pages_per_chunk, 12);
    assert_eq!(updated.tutor_model, "opus");
    assert_eq!(updated.default_output_language, "en");

    let restored = update_user_settings(
        &pool,
        user.id,
        &UserSettings {
            ui_locale: "ko".to_string(),
            theme: "system".to_string(),
            default_output_language: "ko".to_string(),
            default_preserve_english_terms: true,
            extraction_concurrency: 6,
            pages_per_chunk: 8,
            extraction_model: "sonnet".to_string(),
            tutor_model: "default".to_string(),
            main_model: "opus".to_string(),
            subagent_model: "sonnet".to_string(),
            context_window_tokens: 800_000,
        },
    )
    .await
    .unwrap();
    assert_eq!(restored.extraction_concurrency, 6);
}

#[tokio::test]
async fn resumes_interrupted_extraction_skipping_already_checkpointed_chunks() {
    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string());
    let pool = init_db(&db_url).await.unwrap();
    let user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");

    let doc = [
        "# Chapter 1\nKinematics and vectors with displacement formulas and velocity.\n",
        "# Chapter 2\nNewton laws of motion and free body diagrams in mechanics.\n",
        "# Chapter 3\nConservation of energy and work-kinetic energy theorem proofs.\n",
    ]
    .join("\n");

    let book = register_uploaded_textbook(
        &pool,
        temp.path(),
        user.id,
        "Physics Test",
        "physics.md",
        doc.as_bytes(),
    )
    .await
    .unwrap();

    let runtime = Arc::new(FailOnceOnLastChunkRuntime {
        calls: AtomicUsize::new(0),
        fail_on_third: AtomicUsize::new(0),
    });

    let first_attempt = extract_textbook_parallel(
        &pool,
        temp.path(),
        &skills_dir,
        runtime.clone(),
        book.id,
        2,
    )
    .await;
    assert!(first_attempt.is_err());
    assert_eq!(runtime.calls.load(Ordering::SeqCst), 3);

    let saved_checkpoints: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM textbook_chunk_results WHERE textbook_id = $1",
    )
    .bind(book.id)
    .fetch_one(&pool)
    .await
    .unwrap();
    assert_eq!(saved_checkpoints, 2);

    let resumed = extract_textbook_parallel(
        &pool,
        temp.path(),
        &skills_dir,
        runtime.clone(),
        book.id,
        2,
    )
    .await
    .unwrap();

    assert_eq!(resumed.extraction_status, "completed");
    assert_eq!(
        runtime.calls.load(Ordering::SeqCst),
        4,
        "resume should invoke AgentRuntime only for the 1 uncompleted chunk"
    );

    let sections = list_textbook_sections(&pool, book.id).await.unwrap();
    assert_eq!(sections.len(), 3);
    assert_eq!(sections[0].chapter_label, "Ch 1");
    assert_eq!(sections[2].chapter_label, "Ch 3");
}
