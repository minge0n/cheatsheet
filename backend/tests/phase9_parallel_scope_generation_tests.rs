use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent, ClaudeCliRuntime,
};
use cheatsheet_backend::claude_auth::ClaudeAuthManager;
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::exam_scopes::{
    CreateExamScopeInput, ExamScopeSourceInput, create_exam_scope, generate_study_materials,
    get_exam_scope,
};
use cheatsheet_backend::problem_bank::list_problems;
use cheatsheet_backend::server::{AppState, build_router};
use cheatsheet_backend::study::list_study_units;
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use tokio::sync::mpsc;
use tokio::time::{Duration, sleep};
use tower::ServiceExt;
use uuid::Uuid;

struct ParallelChapterGeneratorRuntime {
    calls: AtomicUsize,
    in_flight: AtomicUsize,
    peak_in_flight: AtomicUsize,
    should_fail: AtomicBool,
}

impl ParallelChapterGeneratorRuntime {
    fn new(fail: bool) -> Self {
        Self {
            calls: AtomicUsize::new(0),
            in_flight: AtomicUsize::new(0),
            peak_in_flight: AtomicUsize::new(0),
            should_fail: AtomicBool::new(fail),
        }
    }
}

#[async_trait]
impl AgentRuntime for ParallelChapterGeneratorRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        self.calls.fetch_add(1, Ordering::SeqCst);
        let cur = self.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak_in_flight.fetch_max(cur, Ordering::SeqCst);

        sleep(Duration::from_millis(60)).await;
        self.in_flight.fetch_sub(1, Ordering::SeqCst);

        if self.should_fail.load(Ordering::SeqCst) {
            anyhow::bail!("simulated Claude CLI interruption");
        }

        let prob_id = invocation
            .input
            .text
            .lines()
            .find_map(|l| {
                l.strip_prefix("- Problem ID: ")
                    .and_then(|r| r.split_whitespace().next())
                    .map(ToOwned::to_owned)
            })
            .unwrap_or_default();

        let generated = json!({
            "units": [
                {
                    "title": format!("단원 노트 #{}", self.calls.load(Ordering::SeqCst)),
                    "content_markdown": if prob_id.is_empty() {
                        "# 개념 정리".to_string()
                    } else {
                        format!("# 개념 정리\n\n:::problem{{id=\"{prob_id}\"}}\n:::")
                    },
                    "recommended_problem_ids": []
                }
            ]
        });

        Ok(AgentCompletion {
            text: generated.to_string(),
            structured_output: Some(generated),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn generates_multi_chapter_scope_in_parallel_per_chapter_and_survives_async_http_return() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let user = ensure_default_user(&pool).await.unwrap();
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let temp = tempfile::tempdir().unwrap();

    let book_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO textbooks (id, user_id, title, source_filename, source_format, file_path, extraction_status) VALUES ($1, $2, '대학물리학 II', 'phys2.pdf', 'pdf', '/tmp/phys2.pdf', 'completed')",
    )
    .bind(book_id)
    .bind(user.id)
    .execute(&pool)
    .await
    .unwrap();

    let mut chapter_ids = Vec::new();
    for (idx, (ch_label, ch_title)) in
        [("31", "유도 계수"), ("32", "교류 회로"), ("33", "전자기파")]
            .iter()
            .enumerate()
    {
        let ch_id = Uuid::new_v4();
        let sub_id = Uuid::new_v4();
        chapter_ids.push(ch_id);

        sqlx::query(
            "INSERT INTO textbook_sections (id, textbook_id, parent_section_id, section_index, depth, section_kind, chapter_label, title, content_markdown) VALUES ($1, $2, NULL, $3, 1, 'content', $4, $5, $6)",
        )
        .bind(ch_id)
        .bind(book_id)
        .bind((idx * 2) as i32)
        .bind(*ch_label)
        .bind(*ch_title)
        .bind(format!("{ch_title} 도입"))
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO textbook_sections (id, textbook_id, parent_section_id, section_index, depth, section_kind, chapter_label, title, content_markdown) VALUES ($1, $2, $3, $4, 2, 'content', $5, $6, $7)",
        )
        .bind(sub_id)
        .bind(book_id)
        .bind(ch_id)
        .bind((idx * 2 + 1) as i32)
        .bind(format!("{ch_label}.1"))
        .bind(format!("{ch_title} 핵심 법칙"))
        .bind(format!("{ch_title} 유도 내용"))
        .execute(&pool)
        .await
        .unwrap();

        sqlx::query(
            "INSERT INTO problems (id, user_id, origin, textbook_id, textbook_section_id, display_order, problem_type, difficulty, prompt_markdown, concept_tags, in_problem_bank) VALUES ($1, $2, 'textbook_extracted', $3, $4, $5, 'derivation', 'medium', $6, $7, TRUE)",
        )
        .bind(Uuid::new_v4())
        .bind(user.id)
        .bind(book_id)
        .bind(sub_id)
        .bind(idx as i32)
        .bind(format!("{ch_title} 연습문제"))
        .bind(json!(["electromagnetism"]))
        .execute(&pool)
        .await
        .unwrap();
    }

    let scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "물리기말 3개 장".to_string(),
            description: "".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: chapter_ids
                .iter()
                .map(|cid| ExamScopeSourceInput {
                    textbook_id: book_id,
                    section_id: Some(*cid),
                    start_page: None,
                    end_page: None,
                    note: "".to_string(),
                })
                .collect(),
        },
    )
    .await
    .unwrap();

    let tracker = Arc::new(ParallelChapterGeneratorRuntime::new(false));
    let claude_dir = temp.path().join("claude-auth");
    let app = build_router(AppState {
        pool: pool.clone(),
        default_user: user.clone(),
        storage_dir: temp.path().to_path_buf(),
        skills_dir: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills"),
        claude_cli: ClaudeCliRuntime::new("claude").with_config_dir(claude_dir.clone()),
        claude_auth: ClaudeAuthManager::new("claude", claude_dir),
        agent_runtime: tracker.clone(),
        mcp_self_url: "http://127.0.0.1:8080/api/mcp".to_string(),
        active_scope_jobs: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
    });

    let res = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri(format!("/api/exam-scopes/{}/generate", scope.id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::OK);
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    let immediate_json: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(
        immediate_json["generation_status"], "generating",
        "POST /generate must return immediately with generating status so mobile HTTP 499 disconnects cannot kill it"
    );

    for _ in 0..30 {
        let current = get_exam_scope(&pool, scope.id).await.unwrap();
        if current.generation_status == "ready" {
            break;
        }
        sleep(Duration::from_millis(30)).await;
    }

    let finished = get_exam_scope(&pool, scope.id).await.unwrap();
    assert_eq!(finished.generation_status, "ready");
    assert_eq!(finished.total_units, 3);
    assert_eq!(finished.completed_units, 3);
    assert_eq!(
        tracker.calls.load(Ordering::SeqCst),
        4,
        "must invoke 1 Opus orchestrator call + 3 parallel chapter workers"
    );
    assert!(
        tracker.peak_in_flight.load(Ordering::SeqCst) >= 2,
        "chapter study units must generate concurrently"
    );

    let units = list_study_units(&pool, scope.id).await.unwrap();
    assert_eq!(units.len(), 3);
    let problems = list_problems(&pool, user.id, Some(scope.id), false)
        .await
        .unwrap();
    assert_eq!(problems.len(), 3);
    assert!(problems.iter().all(|p| p.study_unit_id.is_some()));

    let fail_scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "실패 복구 테스트".to_string(),
            description: "".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: vec![ExamScopeSourceInput {
                textbook_id: book_id,
                section_id: Some(chapter_ids[0]),
                start_page: None,
                end_page: None,
                note: "".to_string(),
            }],
        },
    )
    .await
    .unwrap();

    let failing_rt: Arc<dyn AgentRuntime> = Arc::new(ParallelChapterGeneratorRuntime::new(true));
    let err_res =
        generate_study_materials(&pool, skills_dir.as_path(), failing_rt, fail_scope.id).await;
    assert!(err_res.is_err());

    let after_fail = get_exam_scope(&pool, fail_scope.id).await.unwrap();
    assert_eq!(
        after_fail.generation_status, "failed",
        "must mark generation_status='failed' instead of staying stuck in 'generating'"
    );
    assert!(after_fail.generation_error.is_some());
}
