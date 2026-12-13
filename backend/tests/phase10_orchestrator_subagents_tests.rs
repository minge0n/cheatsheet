use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentPromptInput, AgentRuntime, AgentStreamEvent,
    build_claude_cli_args,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::exam_scopes::{
    CreateExamScopeInput, ExamScopeSourceInput, advance_onboarding_chat, create_exam_scope,
    get_exam_scope,
};
use cheatsheet_backend::mcp::{McpContext, handle_mcp_jsonrpc};
use cheatsheet_backend::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt};
use cheatsheet_backend::study::list_study_units;
use cheatsheet_backend::textbooks::{
    list_textbook_sections, orchestrate_textbook_extraction, register_uploaded_textbook,
    slice_raw_pdf_range,
};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::sync::mpsc;
use tokio::time::{Duration, sleep};

fn build_minimal_two_page_pdf() -> Vec<u8> {
    let objects = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
        "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n",
        "5 0 obj\n<< /Length 55 >>\nstream\nBT /F1 12 Tf 20 250 Td (TOC: Chapter 1 Mechanics p2) Tj ET\nendstream\nendobj\n",
        "6 0 obj\n<< /Length 52 >>\nstream\nBT /F1 12 Tf 20 250 Td (Chapter 1 Newton F = ma) Tj ET\nendstream\nendobj\n",
        "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    ];

    let mut pdf = Vec::new();
    pdf.extend_from_slice(b"%PDF-1.4\n");
    let mut offsets = Vec::new();
    for obj in &objects {
        offsets.push(pdf.len());
        pdf.extend_from_slice(obj.as_bytes());
    }
    let xref_pos = pdf.len();
    pdf.extend_from_slice(
        format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes(),
    );
    for off in offsets {
        pdf.extend_from_slice(format!("{off:010} 00000 n \n").as_bytes());
    }
    pdf.extend_from_slice(
        format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
            objects.len() + 1
        )
        .as_bytes(),
    );
    pdf
}

struct OrchestratorAndSubagentFakeRuntime {
    mcp_ctx: tokio::sync::OnceCell<McpContext>,
    recorded_models: Mutex<Vec<(String, Option<String>, Option<u32>)>>,
}

impl OrchestratorAndSubagentFakeRuntime {
    fn new() -> Self {
        Self {
            mcp_ctx: tokio::sync::OnceCell::new(),
            recorded_models: Mutex::new(Vec::new()),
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
impl AgentRuntime for OrchestratorAndSubagentFakeRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let role_tag = if invocation.system_prompt.contains("textbook-orchestrator") {
            "textbook-orchestrator"
        } else if invocation.system_prompt.contains("textbook-extractor") {
            "textbook-subagent"
        } else if invocation.system_prompt.contains("level-diagnostician") {
            "onboarding-main"
        } else if invocation.system_prompt.contains("curriculum-orchestrator") {
            "curriculum-orchestrator"
        } else {
            "unit-subagent"
        };

        self.recorded_models.lock().unwrap().push((
            role_tag.to_string(),
            invocation.model.clone(),
            invocation.autocompact_tokens,
        ));

        match role_tag {
            "textbook-orchestrator" => {
                let textbook_id = invocation
                    .input
                    .text
                    .lines()
                    .find_map(|l| l.strip_prefix("Textbook ID: ").map(str::trim))
                    .expect("Textbook ID line")
                    .to_string();

                let inspected = self
                    .call_mcp(
                        "inspect_raw_pdf_pages",
                        json!({
                            "textbook_id": textbook_id,
                            "start_page": 1,
                            "end_page": 2,
                            "include_images": false
                        }),
                    )
                    .await;
                assert_eq!(inspected["total_pages"], 2);

                let dispatched = self
                    .call_mcp(
                        "dispatch_pdf_extraction_subagents",
                        json!({
                            "textbook_id": textbook_id,
                            "slices": [
                                {
                                    "label": "차례",
                                    "title_hint": "차례",
                                    "section_kind": "front_matter",
                                    "start_page": 1,
                                    "end_page": 1
                                },
                                {
                                    "label": "1",
                                    "title_hint": "역학의 기초",
                                    "section_kind": "content",
                                    "start_page": 2,
                                    "end_page": 2
                                }
                            ]
                        }),
                    )
                    .await;

                let sec_id = dispatched["sections"]
                    .as_array()
                    .and_then(|arr| arr.iter().find(|s| s["chapter_label"] == "1"))
                    .and_then(|s| s["id"].as_str())
                    .expect("extracted chapter 1 section id")
                    .to_string();

                let _reviewed = self
                    .call_mcp(
                        "review_and_patch_textbook_outline",
                        json!({
                            "textbook_id": textbook_id,
                            "updates": [
                                {
                                    "section_id": sec_id,
                                    "chapter_label": "1",
                                    "title": "역학의 기초 (Opus 최종 검수 완료)",
                                    "depth": 1,
                                    "section_kind": "content"
                                }
                            ]
                        }),
                    )
                    .await;

                Ok(AgentCompletion {
                    text: "Extraction verified by Opus.".to_string(),
                    structured_output: None,
                    interactive_ui_blocks: Vec::new(),
                })
            }
            "textbook-subagent" => {
                let is_toc = invocation.input.text.contains("pages Some(1)..=Some(1)")
                    || invocation.input.text.contains("TOC:");
                let payload = if is_toc {
                    json!({
                        "sections": [
                            {
                                "section_kind": "front_matter",
                                "chapter_label": "차례",
                                "title": "차례",
                                "start_page": 1,
                                "end_page": 1,
                                "content_markdown": "### Chapter 1 역학의 기초 (2)"
                            }
                        ],
                        "problems": []
                    })
                } else {
                    json!({
                        "sections": [
                            {
                                "section_kind": "content",
                                "chapter_label": "1",
                                "title": "역학 초안",
                                "start_page": 2,
                                "end_page": 2,
                                "content_markdown": "뉴턴 제2법칙 $\\mathbf{F} = m\\mathbf{a}$"
                            }
                        ],
                        "problems": [
                            {
                                "problem_type": "derivation",
                                "difficulty": "medium",
                                "prompt_markdown": "질량 $m$ 물체의 가속도를 구하시오.",
                                "choices": [],
                                "reference_solution_markdown": "$a = F/m$",
                                "grading_rubric_markdown": "100",
                                "concept_tags": ["newton-second-law"]
                            }
                        ]
                    })
                };
                Ok(AgentCompletion {
                    text: payload.to_string(),
                    structured_output: Some(payload),
                    interactive_ui_blocks: Vec::new(),
                })
            }
            "onboarding-main" => {
                let scope_id = invocation
                    .input
                    .text
                    .lines()
                    .find_map(|l| l.strip_prefix("Exam Scope ID: ").map(str::trim))
                    .expect("Exam Scope ID")
                    .to_string();

                let _ = self
                    .call_mcp(
                        "start_study_material_generation",
                        json!({
                            "exam_scope_id": scope_id,
                            "curriculum_guidance": "벡터 미적분 선수 브릿지 단원을 0단원으로 먼저 배치할 것"
                        }),
                    )
                    .await;

                Ok(AgentCompletion {
                    text: "수준 확인이 완료되어 지금 바로 맞춤 학습 노트 생성을 시작했습니다."
                        .to_string(),
                    structured_output: None,
                    interactive_ui_blocks: Vec::new(),
                })
            }
            "curriculum-orchestrator" => {
                let scope_id = invocation
                    .input
                    .text
                    .lines()
                    .find_map(|l| l.strip_prefix("Exam Scope ID: ").map(str::trim))
                    .expect("Exam Scope ID")
                    .to_string();

                let syllabus = self
                    .call_mcp(
                        "inspect_exam_scope_syllabus",
                        json!({ "exam_scope_id": scope_id }),
                    )
                    .await;
                let sec_ids: Vec<String> = syllabus["sections"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|s| s["id"].as_str().map(ToOwned::to_owned))
                    .collect();
                let prob_ids: Vec<String> = syllabus["problems"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter_map(|p| p["id"].as_str().map(ToOwned::to_owned))
                    .collect();

                let _ = self
                    .call_mcp(
                        "dispatch_study_unit_subagents",
                        json!({
                            "exam_scope_id": scope_id,
                            "unit_plans": [
                                {
                                    "unit_index": 0,
                                    "title": "0단원 · 벡터와 미분 선수 브릿지",
                                    "section_ids": [],
                                    "problem_ids": [],
                                    "authoring_brief": "잊어버린 벡터 미분 기초를 직관적으로 복습"
                                },
                                {
                                    "unit_index": 1,
                                    "title": "1단원 · 뉴턴 역학의 핵심",
                                    "section_ids": sec_ids,
                                    "problem_ids": prob_ids,
                                    "authoring_brief": "F=ma 유도와 인터랙티브 위젯 포함"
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
                            "roadmap_summary_markdown": "- 0단원 선수 복습 후 1단원 뉴턴 역학 문제 풀이 진행"
                        }),
                    )
                    .await;

                Ok(AgentCompletion {
                    text: "Curriculum finalized by Opus.".to_string(),
                    structured_output: None,
                    interactive_ui_blocks: Vec::new(),
                })
            }
            _ => {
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
                let unit_title = invocation
                    .input
                    .text
                    .lines()
                    .find_map(|l| l.strip_prefix("Planned Unit Title: ").map(str::trim))
                    .unwrap_or("단원")
                    .to_string();

                let unit_json = json!({
                    "title": unit_title,
                    "content_markdown": if prob_id.is_empty() {
                        "# 선수 개념 브릿지\n벡터의 내적과 미분 복습".to_string()
                    } else {
                        format!("# 뉴턴 역학\n\n$$\\mathbf{{F}} = m\\mathbf{{a}}$$\n\n:::problem{{id=\"{prob_id}\"}}\n:::")
                    },
                    "recommended_problem_ids": if prob_id.is_empty() {
                        json!([])
                    } else {
                        json!([{ "problem_id": prob_id, "reason": "핵심 유도 문제" }])
                    }
                });
                Ok(AgentCompletion {
                    text: unit_json.to_string(),
                    structured_output: Some(unit_json),
                    interactive_ui_blocks: Vec::new(),
                })
            }
        }
    }
}

#[test]
fn system_prompt_documents_markdown_formula_contract_and_cli_enforces_800k_autocompact() {
    let prompt = compose_system_prompt(
        "You are a study tutor.",
        &[],
        &PromptLanguageContract {
            output_language: OutputLanguage::Ko,
            preserve_english_terms: true,
        },
        None,
        None,
    );

    assert!(prompt.contains("Cheatsheet Markdown, LaTeX & Directive Formula Contract"));
    assert!(prompt.contains(":::problem{id=\"<PROBLEM_UUID>\"}"));
    assert!(prompt.contains(":::interactive-ui"));
    assert!(prompt.contains("var(--cs-bg)"));
    assert!(prompt.contains("var(--cs-blue)"));
    assert!(prompt.contains("var(--cs-emerald)"));
    assert!(prompt.contains("var(--cs-amber)"));

    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let ui_skill = cheatsheet_backend::skills::load_skill(&skills_dir, "open-intelligent-ui")
        .expect("load open-intelligent-ui");
    assert!(ui_skill.body.contains("var(--cs-blue)"));
    assert!(ui_skill.body.contains("var(--cs-emerald)"));
    assert!(ui_skill.body.contains("series"));

    let args = build_claude_cli_args(&AgentInvocation {
        system_prompt: "sys".to_string(),
        input: AgentPromptInput {
            text: "hi".to_string(),
            images: Vec::new(),
        },
        json_schema: None,
        mcp_server_url: None,
        model: Some("opus".to_string()),
        effort: None,
        autocompact_tokens: Some(800_000),
    });

    assert!(
        args.windows(2)
            .any(|pair| pair[0] == "--autocompact" && pair[1] == "800000")
    );
    assert!(
        args.windows(2)
            .any(|pair| pair[0] == "--model" && pair[1] == "opus")
    );
}

#[tokio::test]
async fn opus_orchestrators_and_sonnet_subagents_drive_pdf_slicing_extraction_and_autonomous_onboarding_generation()
 {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let skills_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills");

    let pdf_bytes = build_minimal_two_page_pdf();
    let src_pdf = temp.path().join("raw.pdf");
    let sliced_pdf = temp.path().join("page2_slice.pdf");
    std::fs::write(&src_pdf, &pdf_bytes).unwrap();
    slice_raw_pdf_range(&src_pdf, &sliced_pdf, 2, 2)
        .await
        .expect("slice single page raw PDF");
    let sliced_bytes = std::fs::read(&sliced_pdf).unwrap();
    assert!(sliced_bytes.starts_with(b"%PDF-"));

    let book = register_uploaded_textbook(
        &pool,
        temp.path(),
        user.id,
        "일반물리학 원본 PDF",
        "general_physics.pdf",
        &pdf_bytes,
    )
    .await
    .unwrap();

    let fake_rt = Arc::new(OrchestratorAndSubagentFakeRuntime::new());
    let runtime_trait: Arc<dyn AgentRuntime> = fake_rt.clone();
    let active_jobs = Arc::new(tokio::sync::Mutex::new(HashSet::new()));

    let mcp_ctx = McpContext::with_runtime(
        pool.clone(),
        user.id,
        temp.path().to_path_buf(),
        skills_dir.clone(),
        runtime_trait.clone(),
        active_jobs.clone(),
    );
    let _ = fake_rt.mcp_ctx.set(mcp_ctx);

    let extracted_book = orchestrate_textbook_extraction(
        &pool,
        temp.path(),
        &skills_dir,
        runtime_trait.clone(),
        None,
        book.id,
    )
    .await
    .expect("Opus textbook orchestrator + Sonnet subagents");
    assert_eq!(extracted_book.extraction_status, "completed");

    let sections = list_textbook_sections(&pool, book.id).await.unwrap();
    let ch1 = sections
        .iter()
        .find(|s| s.chapter_label == "1")
        .expect("chapter 1 section");
    assert_eq!(ch1.title, "역학의 기초 (Opus 최종 검수 완료)");
    let slice_path = ch1
        .raw_slice_pdf_path
        .as_ref()
        .expect("raw_slice_pdf_path saved on section");
    assert!(Path::new(slice_path).exists());

    let scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "자율 전환 물리 시험".to_string(),
            description: "".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: vec![ExamScopeSourceInput {
                textbook_id: book.id,
                section_id: Some(ch1.id),
                start_page: None,
                end_page: None,
                note: "".to_string(),
            }],
        },
    )
    .await
    .unwrap();

    let reply = advance_onboarding_chat(
        &pool,
        &skills_dir,
        runtime_trait.clone(),
        None,
        scope.id,
        Some("벡터 미분은 까먹었고 계산 위주 시험이에요.".to_string()),
    )
    .await
    .expect("onboarding turn autonomously triggers generation");
    assert!(reply.contains("생성을 시작"));

    for _ in 0..40 {
        let cur = get_exam_scope(&pool, scope.id).await.unwrap();
        if cur.generation_status == "ready" {
            break;
        }
        sleep(Duration::from_millis(25)).await;
    }

    let final_scope = get_exam_scope(&pool, scope.id).await.unwrap();
    assert_eq!(final_scope.generation_status, "ready");
    assert_eq!(final_scope.total_units, 2);
    assert_eq!(final_scope.completed_units, 2);

    let units = list_study_units(&pool, scope.id).await.unwrap();
    assert_eq!(units.len(), 2);
    assert!(units[0].title.contains("선수 브릿지"));
    assert!(units[1].content_markdown.contains(":::problem{id="));

    let calls = fake_rt.recorded_models.lock().unwrap().clone();
    for (role, model, autocompact) in &calls {
        match role.as_str() {
            "textbook-orchestrator" | "onboarding-main" | "curriculum-orchestrator" => {
                assert_eq!(
                    model.as_deref(),
                    Some("opus"),
                    "main role {role} must use opus"
                );
                assert_eq!(
                    *autocompact,
                    Some(800_000),
                    "main role {role} must use 800k context"
                );
            }
            "textbook-subagent" | "unit-subagent" => {
                assert_eq!(
                    model.as_deref(),
                    Some("sonnet"),
                    "subagent role {role} must use sonnet"
                );
            }
            _ => {}
        }
    }
}
