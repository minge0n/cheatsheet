use async_trait::async_trait;
use axum::body::Body;
use axum::http::{Request, StatusCode};
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent, ClaudeCliRuntime,
};
use cheatsheet_backend::claude_auth::ClaudeAuthManager;
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::mcp::{McpContext, handle_mcp_jsonrpc};
use cheatsheet_backend::problem_bank::list_problems;
use cheatsheet_backend::server::{AppState, build_router};
use cheatsheet_backend::skills::{compose_extractor_system_prompt, load_skill};
use cheatsheet_backend::textbooks::{
    list_textbook_figures, list_textbook_sections, orchestrate_textbook_extraction,
    register_uploaded_textbook,
};
use http_body_util::BodyExt;
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{Mutex, mpsc};
use tower::ServiceExt;
use uuid::Uuid;

fn build_two_page_pdf_with_drawn_figure() -> Vec<u8> {
    let page1_stream = "BT /F1 14 Tf 36 260 Td (Contents: Chapter 1 Inductance p2) Tj ET";
    let page2_stream = concat!(
        "0.15 0.15 0.15 rg 60 120 180 90 re S ",
        "BT /F1 12 Tf 75 160 Td (Fig 1.1 RL Loop Diagram) Tj ET ",
        "BT /F1 12 Tf 36 250 Td (1.1 Self-Inductance verbatim body) Tj ET"
    );
    let obj5 = format!(
        "5 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
        page1_stream.len(),
        page1_stream
    );
    let obj6 = format!(
        "6 0 obj\n<< /Length {} >>\nstream\n{}\nendstream\nendobj\n",
        page2_stream.len(),
        page2_stream
    );
    let objects = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".to_string(),
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n".to_string(),
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 5 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n".to_string(),
        "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>\nendobj\n".to_string(),
        obj5,
        obj6,
        "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n".to_string(),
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

struct VerbatimAndFigureCropFakeRuntime {
    mcp_ctx: tokio::sync::OnceCell<McpContext>,
}

impl VerbatimAndFigureCropFakeRuntime {
    fn new() -> Self {
        Self {
            mcp_ctx: tokio::sync::OnceCell::new(),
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
            "MCP tool {tool} failed: {resp}"
        );
        let text = resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap_or("{}");
        serde_json::from_str(text).unwrap_or_else(|_| json!({ "raw": text }))
    }
}

#[async_trait]
impl AgentRuntime for VerbatimAndFigureCropFakeRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        if invocation.system_prompt.contains("textbook-orchestrator") {
            let tb_id = invocation
                .input
                .text
                .lines()
                .find_map(|l| l.strip_prefix("Textbook ID: "))
                .expect("Textbook ID")
                .trim()
                .to_string();

            let _ = self
                .call_mcp(
                    "dispatch_pdf_extraction_subagents",
                    json!({
                        "textbook_id": tb_id,
                        "slices": [
                            {
                                "start_page": 2,
                                "end_page": 2,
                                "label": "31.1",
                                "title_hint": "자체 유도와 자체 유도 계수",
                                "section_kind": "content"
                            },
                            {
                                "start_page": 2,
                                "end_page": 2,
                                "label": "31.2",
                                "title_hint": "연습문제",
                                "section_kind": "content"
                            }
                        ]
                    }),
                )
                .await;

            let _ = self
                .call_mcp(
                    "review_and_patch_textbook_outline",
                    json!({
                        "textbook_id": tb_id,
                        "updates": []
                    }),
                )
                .await;

            return Ok(AgentCompletion {
                text: "completed".to_string(),
                structured_output: None,
                interactive_ui_blocks: Vec::new(),
            });
        }

        assert!(
            invocation
                .input
                .text
                .contains("Image #1 corresponds to PDF Page 2"),
            "Extractor subagent prompt must explicitly map attached page images to exact PDF page numbers, got: {}",
            invocation.input.text
        );

        let is_second_slice = invocation.input.text.contains("31.2");
        let extracted = if is_second_slice {
            json!({
                "figures": [],
                "sections": [
                    {
                        "section_kind": "content",
                        "chapter_label": "31.2",
                        "title": "연습문제",
                        "start_page": 2,
                        "end_page": 2,
                        "content_markdown": "연습문제 모음입니다.\n\n{{figure:fig_missing_section}}"
                    }
                ],
                "problems": [
                    {
                        "problem_type": "descriptive",
                        "difficulty": "medium",
                        "prompt_markdown": "**문제 31-1** 그림 P31.1과 같이 반지름 $r_1 = 5.00\\ \\text{cm}$인 알루미늄 고리가 솔레노이드 한쪽 끝에 놓여 있다.\n\n{{figure:fig_p31_1}}\n\n{{figure:fig_missing_problem}}",
                        "choices": [],
                        "reference_solution_markdown": "$I_{\\text{ring}} = 1.60\\ \\text{A}$",
                        "grading_rubric_markdown": "",
                        "concept_tags": ["inductance"]
                    }
                ]
            })
        } else {
            json!({
                "figures": [
                    {
                        "figure_key": "fig_31_1",
                        "page_number": 2,
                        "figure_label": "그림 31.1",
                        "caption_markdown": "스위치 $S$를 닫은 직후 저항 $R$과 코일에 유도되는 역기전력 방향.",
                        "bbox_1000": [150, 220, 850, 720]
                    },
                    {
                        "figure_key": "fig_p31_1",
                        "page_number": 2,
                        "figure_label": "그림 P31.1",
                        "caption_markdown": "솔레노이드 끝단에 놓인 알루미늄 고리.",
                        "bbox_1000": [180, 250, 820, 700]
                    }
                ],
                "sections": [
                    {
                        "section_kind": "content",
                        "chapter_label": "31.1",
                        "title": "자체 유도와 자체 유도 계수",
                        "start_page": 2,
                        "end_page": 2,
                        "content_markdown": "전원 기전력과 자기장 변화가 만드는 **유도 기전력**을 엄격히 구별해야 한다.\n\n{{figure:fig_31_1}}\n\n위 회로에서 스위치를 닫으면 전류가 증가한다."
                    }
                ],
                "problems": []
            })
        };

        Ok(AgentCompletion {
            text: extracted.to_string(),
            structured_output: Some(extracted),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn crops_figures_with_verbatim_captions_embeds_into_sections_and_problems_and_serves_raw_pdfs()
 {
    let database_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&database_url).await.expect("init db");
    let user = ensure_default_user(&pool).await.expect("default user");

    let skills_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let extractor_skill = load_skill(&skills_dir, "textbook-extractor").expect("load extractor");
    let extractor_prompt = compose_extractor_system_prompt(&[extractor_skill]);
    assert!(
        extractor_prompt.contains("word-for-word") || extractor_prompt.contains("VERBATIM"),
        "Extractor system prompt must enforce strict word-for-word verbatim preservation of body and problem text"
    );
    assert!(
        extractor_prompt.contains("bbox_1000"),
        "Extractor skill must document bbox_1000 figure + caption bounding-box extraction"
    );

    let storage_dir = std::env::temp_dir().join(format!("cs-phase12-{}", Uuid::new_v4()));
    let pdf_bytes = build_two_page_pdf_with_drawn_figure();
    let uploaded = register_uploaded_textbook(
        &pool,
        &storage_dir,
        user.id,
        "대학물리학 원문보존 테스트",
        "대학물리학_제10판.pdf",
        &pdf_bytes,
    )
    .await
    .expect("register uploaded textbook");

    let fake_rt = Arc::new(VerbatimAndFigureCropFakeRuntime::new());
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
            active_scope_jobs: Some(Arc::new(Mutex::new(HashSet::new()))),
        })
        .ok();

    let completed = orchestrate_textbook_extraction(
        &pool,
        &storage_dir,
        &skills_dir,
        runtime_dyn.clone(),
        Some("http://127.0.0.1:0/mcp".to_string()),
        uploaded.id,
    )
    .await
    .expect("orchestrate extraction");
    assert_eq!(completed.extraction_status, "completed");

    let figures = list_textbook_figures(&pool, uploaded.id)
        .await
        .expect("list figures");
    assert_eq!(
        figures.len(),
        2,
        "Expected 2 cropped figures persisted in textbook_figures"
    );
    for fig in &figures {
        assert!(
            std::path::Path::new(&fig.image_path).exists(),
            "Cropped PNG file must exist on disk at {}",
            fig.image_path
        );
        let bytes = std::fs::read(&fig.image_path).expect("read cropped png");
        assert!(
            bytes.starts_with(b"\x89PNG"),
            "Cropped figure must be a valid PNG image"
        );
    }

    let sections = list_textbook_sections(&pool, uploaded.id)
        .await
        .expect("list sections");
    let sec_31_1 = sections
        .iter()
        .find(|s| s.chapter_label == "31.1")
        .expect("section 31.1");
    assert!(
        sec_31_1
            .content_markdown
            .contains(&format!("/api/storage/textbooks/{}/figures/", uploaded.id)),
        "Section markdown must embed cropped figure URL, got:\n{}",
        sec_31_1.content_markdown
    );
    assert!(
        sec_31_1
            .content_markdown
            .contains("스위치 $S$를 닫은 직후 저항 $R$과 코일에 유도되는 역기전력 방향."),
        "Section markdown must include verbatim figure caption"
    );
    assert!(
        !sec_31_1.content_markdown.contains("{{figure:"),
        "All figure placeholders must be resolved"
    );

    let probs = list_problems(&pool, user.id, None, true)
        .await
        .expect("list bank problems");
    let prob = probs
        .iter()
        .find(|p| p.textbook_id == Some(uploaded.id))
        .expect("extracted problem");
    assert!(
        prob.prompt_markdown
            .contains("**문제 31-1** 그림 P31.1과 같이 반지름"),
        "Problem prompt must preserve verbatim wording"
    );
    assert!(
        prob.prompt_markdown
            .contains(&format!("/api/storage/textbooks/{}/figures/", uploaded.id)),
        "Problem prompt must embed cropped problem figure URL, got:\n{}",
        prob.prompt_markdown
    );
    assert!(
        prob.prompt_markdown
            .contains("솔레노이드 끝단에 놓인 알루미늄 고리."),
        "Problem prompt must preserve verbatim problem figure caption"
    );
    assert!(
        !prob.prompt_markdown.contains("{{figure:"),
        "Unmatched figure placeholders must be stripped from problem prompt, got:\n{}",
        prob.prompt_markdown
    );
    for s in &sections {
        assert!(
            !s.content_markdown.contains("{{figure:"),
            "Unmatched figure placeholders must be stripped from section markdown, got:\n{}",
            s.content_markdown
        );
    }

    let app = build_router(AppState {
        pool: pool.clone(),
        default_user: user,
        storage_dir: storage_dir.clone(),
        skills_dir,
        claude_cli: ClaudeCliRuntime::new("claude"),
        claude_auth: ClaudeAuthManager::new("claude", storage_dir.join("claude-auth")),
        mcp_self_url: "http://127.0.0.1:0/mcp".to_string(),
        agent_runtime: runtime_dyn,
        active_scope_jobs: Arc::new(Mutex::new(HashSet::new())),
    });

    let fig_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(&figures[0].url_path)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("serve cropped figure over HTTP");
    assert_eq!(fig_resp.status(), StatusCode::OK);
    let fig_body = fig_resp.into_body().collect().await.unwrap().to_bytes();
    assert!(fig_body.starts_with(b"\x89PNG"));

    let raw_pdf_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/api/textbooks/{}/raw-pdf", uploaded.id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("serve raw textbook pdf over HTTP");
    assert_eq!(raw_pdf_resp.status(), StatusCode::OK);
    let raw_pdf_body = raw_pdf_resp.into_body().collect().await.unwrap().to_bytes();
    assert!(raw_pdf_body.starts_with(b"%PDF-"));

    let slice_pdf_resp = app
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/textbooks/{}/sections/{}/raw-pdf",
                    uploaded.id, sec_31_1.id
                ))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("serve section slice pdf over HTTP");
    assert_eq!(slice_pdf_resp.status(), StatusCode::OK);
    let slice_pdf_body = slice_pdf_resp
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes();
    assert!(slice_pdf_body.starts_with(b"%PDF-"));

    let _ = sqlx::query("DELETE FROM textbooks WHERE id = $1")
        .bind(uploaded.id)
        .execute(&pool)
        .await;
    let _ = std::fs::remove_dir_all(&storage_dir);
}
