use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::textbooks::{
    extract_textbook_parallel, list_textbook_sections, register_uploaded_textbook,
    split_markdown_into_chunks,
};
use serde_json::json;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tokio::sync::mpsc;
use tokio::time::{Duration, sleep};

struct ConcurrencyTrackingExtractorRuntime {
    in_flight: AtomicUsize,
    peak_in_flight: AtomicUsize,
}

impl ConcurrencyTrackingExtractorRuntime {
    fn new() -> Self {
        Self {
            in_flight: AtomicUsize::new(0),
            peak_in_flight: AtomicUsize::new(0),
        }
    }
}

#[async_trait]
impl AgentRuntime for ConcurrencyTrackingExtractorRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let current = self.in_flight.fetch_add(1, Ordering::SeqCst) + 1;
        self.peak_in_flight.fetch_max(current, Ordering::SeqCst);

        sleep(Duration::from_millis(35)).await;

        let marker = invocation
            .input
            .text
            .lines()
            .find(|l| l.starts_with("# Chapter "))
            .unwrap_or("# Chapter X")
            .trim_start_matches("# ")
            .to_string();

        let structured = json!({
            "sections": [
                {
                    "chapter_label": marker.clone(),
                    "title": format!("{marker} — Vector Spaces"),
                    "start_page": 1,
                    "end_page": 2,
                    "content_markdown": format!("## {marker}\n\nLet $V$ be a vector space over $\\mathbb{{R}}$.")
                }
            ],
            "problems": [
                {
                    "problem_type": "derivation",
                    "difficulty": "medium",
                    "prompt_markdown": format!("Prove subspace closure for {marker}."),
                    "choices": [],
                    "reference_solution_markdown": "Check zero vector, addition, and scalar multiplication.",
                    "grading_rubric_markdown": "- Zero vector (30)\n- Addition (35)\n- Scalar mult (35)",
                    "concept_tags": ["vector-space", "subspace"]
                }
            ]
        });

        self.in_flight.fetch_sub(1, Ordering::SeqCst);

        Ok(AgentCompletion {
            text: structured.to_string(),
            structured_output: Some(structured),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[test]
fn splits_markdown_by_chapters_when_exceeding_chunk_limit() {
    let sample = [
        "# Chapter 1\nIntro to limits and $\\epsilon$-$\\delta$.\n",
        "# Chapter 2\nDerivatives and chain rule.\n",
        "# Chapter 3\nRiemann integrals and FTC.\n",
        "# Chapter 4\nSeries convergence tests.\n",
    ]
    .join("\n");

    let chunks = split_markdown_into_chunks(&sample, 60);
    assert_eq!(chunks.len(), 4);
    assert!(chunks[0].raw_text.contains("# Chapter 1"));
    assert!(chunks[3].raw_text.contains("# Chapter 4"));
}

#[tokio::test]
async fn extracts_textbook_in_parallel_respecting_semaphore_and_persists_text_sections_and_problems()
 {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&db_url).await.expect("db pool");
    let user = ensure_default_user(&pool).await.expect("default user");

    let temp_dir = tempfile::tempdir().expect("temp storage dir");
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");

    let mut chapters = String::new();
    for idx in 1..=5 {
        chapters.push_str(&format!(
            "# Chapter {idx}\nDetailed theorem and derivation content for chapter {idx} with math $\\int_0^1 x^{idx} dx$.\n\n"
        ));
    }

    let registered = register_uploaded_textbook(
        &pool,
        temp_dir.path(),
        user.id,
        "Linear Algebra Notes",
        "linear_algebra.md",
        chapters.as_bytes(),
    )
    .await
    .expect("register textbook");
    assert_eq!(registered.extraction_status, "pending");

    let tracker = Arc::new(ConcurrencyTrackingExtractorRuntime::new());
    let runtime_trait: Arc<dyn AgentRuntime> = tracker.clone();

    let completed = extract_textbook_parallel(
        &pool,
        temp_dir.path(),
        &skills_dir,
        runtime_trait,
        registered.id,
        2,
    )
    .await
    .expect("parallel extraction");

    assert_eq!(completed.extraction_status, "completed");
    assert!(completed.total_chunks >= 2);
    assert_eq!(completed.completed_chunks, completed.total_chunks);
    assert!(
        tracker.peak_in_flight.load(Ordering::SeqCst) <= 2,
        "concurrency exceeded semaphore limit of 2"
    );

    let saved_md_path = completed
        .extracted_markdown_path
        .as_ref()
        .expect("extracted markdown path saved");
    let saved_md = std::fs::read_to_string(saved_md_path).expect("read extracted text file");
    assert!(saved_md.contains("Let $V$ be a vector space"));

    let sections = list_textbook_sections(&pool, registered.id)
        .await
        .expect("list sections");
    assert_eq!(sections.len(), completed.total_chunks as usize);
    assert_eq!(sections[0].section_index, 0);

    let problem_count: i64 = sqlx::query_scalar(
        "SELECT COUNT(*) FROM problems WHERE textbook_id = $1 AND in_problem_bank = TRUE",
    )
    .bind(registered.id)
    .fetch_one(&pool)
    .await
    .expect("count extracted problems");
    assert_eq!(problem_count, completed.total_chunks as i64);
}
