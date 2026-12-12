use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::exam_scopes::{
    CreateExamScopeInput, ExamScopeSourceInput, create_exam_scope,
    orchestrate_study_materials_generation,
};
use cheatsheet_backend::mcp::{McpContext, handle_mcp_jsonrpc};
use cheatsheet_backend::problem_bank::list_problems;
use cheatsheet_backend::skills::{
    OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill,
};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use uuid::Uuid;

struct LocalizationAndPedagogyFakeRuntime {
    mcp_ctx: tokio::sync::OnceCell<McpContext>,
    localization_calls: Mutex<usize>,
}

impl LocalizationAndPedagogyFakeRuntime {
    fn new() -> Self {
        Self {
            mcp_ctx: tokio::sync::OnceCell::new(),
            localization_calls: Mutex::new(0),
        }
    }

    async fn call_mcp(&self, tool: &str, args: Value) -> Value {
        let ctx = self.mcp_ctx.get().expect("mcp_ctx initialized");
        let resp = handle_mcp_jsonrpc(
            ctx,
            json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "tools/call",
                "params": {
                    "name": tool,
                    "arguments": args
                }
            }),
        )
        .await
        .expect("mcp response");
        assert_eq!(
            resp["result"]["isError"],
            json!(false),
            "MCP tool {tool} returned error: {resp}"
        );
        let text = resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or("{}");
        serde_json::from_str(text).unwrap_or_else(|_| json!({ "raw": text }))
    }
}

#[async_trait]
impl AgentRuntime for LocalizationAndPedagogyFakeRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        if invocation
            .json_schema
            .as_ref()
            .and_then(|s| s.get("properties"))
            .and_then(|p| p.get("localized_problems"))
            .is_some()
        {
            *self.localization_calls.lock().unwrap() += 1;

            let mut ids = Vec::new();
            for line in invocation.input.text.lines() {
                if let Some(rest) = line.strip_prefix("### Problem ID: ") {
                    ids.push(rest.trim().to_string());
                }
            }

            let localized: Vec<Value> = ids
                .into_iter()
                .map(|id| {
                    json!({
                        "id": id,
                        "prompt_markdown": "**문제 31-1** 반지름 $r = 12.0\\ \\text{cm}$인 원형 도선 고리가 균일한 자기장(Magnetic Field) $\\vec{B}$에 수직으로 놓여 있다. 유도 기전력(Induced emf)을 구하라.",
                        "choices": ["$1.13\\ \\text{mV}$", "$2.26\\ \\text{mV}$"],
                        "reference_solution_markdown": "패러데이 법칙에 따라 $|\\mathcal{E}| = \\pi r^2 |dB/dt| = 2.26\\ \\text{mV}$이다.",
                        "grading_rubric_markdown": "- 자기 선속 식 작성 (40점)\n- 유도 기전력 수치 계산 (60점)"
                    })
                })
                .collect();

            let structured = json!({ "localized_problems": localized });
            return Ok(AgentCompletion {
                text: structured.to_string(),
                structured_output: Some(structured),
                interactive_ui_blocks: Vec::new(),
            });
        }

        if invocation.system_prompt.contains("curriculum-orchestrator") {
            let scope_id = invocation
                .input
                .text
                .lines()
                .find_map(|l| l.strip_prefix("Exam Scope ID: "))
                .expect("Exam Scope ID line")
                .trim()
                .to_string();

            let syllabus = self
                .call_mcp(
                    "inspect_exam_scope_syllabus",
                    json!({ "exam_scope_id": scope_id }),
                )
                .await;

            let probs = syllabus["problems"].as_array().expect("problems array");
            assert_eq!(probs.len(), 1);
            let preview = probs[0]["prompt_preview"].as_str().unwrap_or("");
            assert!(
                preview.contains("원형 도선 고리"),
                "Orchestrator syllabus should see already-localized Korean problem preview, got: {preview}"
            );
            let pid = probs[0]["id"].as_str().unwrap().to_string();

            let _ = self
                .call_mcp(
                    "dispatch_study_unit_subagents",
                    json!({
                        "exam_scope_id": scope_id,
                        "unit_plans": [
                            {
                                "unit_index": 0,
                                "title": "31장 유도 계수와 자기 에너지",
                                "section_ids": [],
                                "problem_ids": [pid],
                                "authoring_brief": "직관 비유와 SVG 회로 도식, 인터랙티브 탐색기를 포함해 쉽게 설명"
                            }
                        ]
                    }),
                )
                .await;

            let _ = self
                .call_mcp(
                    "finalize_exam_scope_generation",
                    json!({
                        "exam_scope_id": scope_id,
                        "roadmap_summary_markdown": "- 31장 직관 및 도식 학습 완료"
                    }),
                )
                .await;

            return Ok(AgentCompletion {
                text: "done".to_string(),
                structured_output: None,
                interactive_ui_blocks: Vec::new(),
            });
        }

        let structured = json!({
            "title": "31장 유도 계수와 자기 에너지",
            "content_markdown": "# 31장 유도 계수\n\n```svg\n<svg viewBox=\"0 0 200 80\"><circle cx=\"60\" cy=\"40\" r=\"24\" stroke=\"currentColor\" fill=\"none\" /></svg>\n```\n",
            "recommended_problem_ids": []
        });
        Ok(AgentCompletion {
            text: structured.to_string(),
            structured_output: Some(structured),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn localizes_english_scope_problems_in_place_to_korean_preserving_uuids_and_skips_already_localized()
 {
    let database_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&database_url).await.expect("init db");
    let user = ensure_default_user(&pool).await.expect("default user");

    let textbook_id = Uuid::new_v4();
    let section_id = Uuid::new_v4();
    let source_problem_id = Uuid::new_v4();

    sqlx::query(
        r#"
        INSERT INTO textbooks (id, user_id, title, source_filename, source_format, file_path, extraction_status, total_chunks, completed_chunks)
        VALUES ($1, $2, '대학물리학 테스트', 'physics.pdf', 'pdf', '/tmp/physics.pdf', 'completed', 1, 1)
        "#,
    )
    .bind(textbook_id)
    .bind(user.id)
    .execute(&pool)
    .await
    .expect("insert textbook");

    sqlx::query(
        r#"
        INSERT INTO textbook_sections (id, textbook_id, section_index, depth, section_kind, chapter_label, title, content_markdown)
        VALUES ($1, $2, 0, 1, 'content', '31', '유도 계수', '패러데이 법칙과 자체 유도 개념 본문')
        "#,
    )
    .bind(section_id)
    .bind(textbook_id)
    .execute(&pool)
    .await
    .expect("insert section");

    sqlx::query(
        r#"
        INSERT INTO problems (
            id, user_id, origin, textbook_id, textbook_section_id, display_order,
            problem_type, difficulty, prompt_markdown, choices_json,
            reference_solution_markdown, grading_rubric_markdown, concept_tags,
            is_recommended, in_problem_bank
        )
        VALUES (
            $1, $2, 'textbook_extracted', $3, $4, 0,
            'multiple_choice', 'medium',
            '**Problem 31-1** A circular loop of wire of radius $12.0\ \text{cm}$ is placed perpendicular to a uniform magnetic field. Find the induced emf.',
            '["$1.13\\ \\text{mV}$", "$2.26\\ \\text{mV}$"]'::jsonb,
            'By Faraday''s law, $|\mathcal{E}| = \pi r^2 |dB/dt| = 2.26\ \text{mV}$.',
            '- Flux expression (40 pts)\n- Numerical evaluation (60 pts)',
            '["faradays-law", "inductance"]'::jsonb,
            FALSE, TRUE
        )
        "#,
    )
    .bind(source_problem_id)
    .bind(user.id)
    .bind(textbook_id)
    .bind(section_id)
    .execute(&pool)
    .await
    .expect("insert English textbook problem");

    let scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "물리 기말 현지화 검증".to_string(),
            description: "한국어 문제 변환 확인".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: vec![ExamScopeSourceInput {
                textbook_id,
                section_id: Some(section_id),
                start_page: None,
                end_page: None,
                note: String::new(),
            }],
        },
    )
    .await
    .expect("create scope");

    let skills_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let storage_dir = std::env::temp_dir().join(format!("cs-phase11-{}", Uuid::new_v4()));
    let fake_rt = Arc::new(LocalizationAndPedagogyFakeRuntime::new());
    let runtime_dyn: Arc<dyn AgentRuntime> = fake_rt.clone();
    fake_rt
        .mcp_ctx
        .set(McpContext {
            pool: pool.clone(),
            user_id: user.id,
            storage_dir: Some(storage_dir.clone()),
            skills_dir: Some(skills_dir.clone()),
            runtime: Some(runtime_dyn.clone()),
            mcp_self_url: Some("http://127.0.0.1:0/mcp".to_string()),
            active_scope_jobs: Some(Arc::new(tokio::sync::Mutex::new(
                std::collections::HashSet::new(),
            ))),
        })
        .ok();

    let ready_scope = orchestrate_study_materials_generation(
        &pool,
        &skills_dir,
        runtime_dyn.clone(),
        Some("http://127.0.0.1:0/mcp".to_string()),
        scope.id,
    )
    .await
    .expect("first orchestrate generation");
    assert_eq!(ready_scope.generation_status, "ready");
    assert_eq!(*fake_rt.localization_calls.lock().unwrap(), 1);

    let scope_problems_first = list_problems(&pool, user.id, Some(scope.id), false)
        .await
        .expect("list scope problems");
    assert_eq!(scope_problems_first.len(), 1);
    let preserved_uuid = scope_problems_first[0].id;
    assert!(
        scope_problems_first[0]
            .prompt_markdown
            .contains("원형 도선 고리"),
        "Expected Korean localized prompt, got: {}",
        scope_problems_first[0].prompt_markdown
    );
    assert!(
        scope_problems_first[0]
            .reference_solution_markdown
            .contains("패러데이 법칙"),
        "Expected Korean localized reference solution"
    );
    assert!(
        scope_problems_first[0]
            .grading_rubric_markdown
            .contains("자기 선속"),
        "Expected Korean localized rubric"
    );

    let _ = orchestrate_study_materials_generation(
        &pool,
        &skills_dir,
        runtime_dyn,
        Some("http://127.0.0.1:0/mcp".to_string()),
        scope.id,
    )
    .await
    .expect("second regeneration on already-localized scope");

    assert_eq!(
        *fake_rt.localization_calls.lock().unwrap(),
        1,
        "Already-Korean scope problems must not trigger redundant localization calls"
    );
    let current_id: Uuid =
        sqlx::query_scalar("SELECT id FROM problems WHERE exam_scope_id = $1 LIMIT 1")
            .bind(scope.id)
            .fetch_one(&pool)
            .await
            .expect("fetch scope problem id");
    assert_eq!(
        current_id, preserved_uuid,
        "Regeneration must preserve problem UUIDs in-place"
    );

    let _ = sqlx::query("DELETE FROM exam_scopes WHERE id = $1")
        .bind(scope.id)
        .execute(&pool)
        .await;
    let _ = sqlx::query("DELETE FROM textbooks WHERE id = $1")
        .bind(textbook_id)
        .execute(&pool)
        .await;
}

#[test]
fn study_note_skills_and_formula_contract_teach_intuition_first_pedagogy_and_inline_svg_diagrams() {
    let skills_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let author_skill =
        load_skill(&skills_dir, "study-note-author").expect("load study-note-author");
    let orch_skill =
        load_skill(&skills_dir, "curriculum-orchestrator").expect("load curriculum-orchestrator");
    let ui_skill =
        load_skill(&skills_dir, "open-intelligent-ui").expect("load open-intelligent-ui");

    let prompt = compose_system_prompt(
        "Unit author test",
        &[author_skill, orch_skill, ui_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::Ko,
            preserve_english_terms: true,
        },
        None,
        None,
    );

    assert!(
        prompt.contains("createScene3D"),
        "System prompt & open-intelligent-ui skill must document createScene3D for interactive 3D visualizations"
    );
    assert!(
        prompt.contains("3 to 6") || prompt.contains("3–6"),
        "study-note-author & curriculum-orchestrator must actively require 3 to 6 :::interactive-ui widgets (including 3D scenes & simulators) per chapter unit"
    );
    assert!(
        prompt.contains("```svg"),
        "System prompt must retain fenced ```svg support alongside interactive widgets"
    );
    assert!(
        prompt.contains("Equation Anatomy") || prompt.contains("Mental Model"),
        "study-note-author must specify intuition/mental-model + equation-anatomy teaching recipe"
    );
}
