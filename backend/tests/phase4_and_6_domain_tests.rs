use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::exam_scopes::{
    CreateExamScopeInput, ExamScopeSourceInput, advance_onboarding_chat, create_exam_scope,
    generate_study_materials,
};
use cheatsheet_backend::grading::{UploadedSolutionImage, submit_problem_attempt_and_grade};
use cheatsheet_backend::problem_bank::{
    SynthesizeProblemsInput, list_problems, synthesize_problems_into_bank,
};
use cheatsheet_backend::study::{
    SelectionContext, create_study_chat_session, list_chat_messages, list_study_units,
    send_study_chat_message,
};
use serde_json::json;
use std::path::Path;
use std::sync::Arc;
use std::sync::Mutex;
use tokio::sync::mpsc;
use uuid::Uuid;

struct ScriptedStudyRuntime {
    captured_invocations: Mutex<Vec<AgentInvocation>>,
}

impl ScriptedStudyRuntime {
    fn new() -> Self {
        Self {
            captured_invocations: Mutex::new(Vec::new()),
        }
    }
}

#[async_trait]
impl AgentRuntime for ScriptedStudyRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        self.captured_invocations
            .lock()
            .unwrap()
            .push(invocation.clone());

        if invocation.system_prompt.contains("level-diagnostician") {
            return Ok(AgentCompletion {
                text: "행렬식(Determinant) $\\det(A - \\lambda I) = 0$ 전개와 영공간(Null Space) 풀이를 먼저 짧게 확인해 볼게요.".to_string(),
                structured_output: None,
                interactive_ui_blocks: Vec::new(),
            });
        }

        if invocation.system_prompt.contains("solution-grader") {
            assert_eq!(
                invocation.input.images.len(),
                2,
                "grader must receive both uploaded solution photos in order"
            );
            let graded = json!({
                "transcribed_solution_markdown": "**Photo 1**\n$u=x, dv=e^{-x}dx$\n\n**Photo 2**\nLine 3 sign slip",
                "verdict": "partially_correct",
                "score": 65.0,
                "feedback_markdown": "**판정: 부분 정답 (65/100)**\n2번째 사진 3번째 줄에서 부호 분배 실수가 있습니다.",
                "weak_concepts": ["integration-by-parts"]
            });
            return Ok(AgentCompletion {
                text: graded.to_string(),
                structured_output: Some(graded),
                interactive_ui_blocks: Vec::new(),
            });
        }

        if invocation.system_prompt.contains("problem-synthesizer") {
            let synth = json!({
                "problems": [
                    {
                        "problem_type": "derivation",
                        "difficulty": "hard",
                        "prompt_markdown": "정적분 $\\int_0^1 x^2 e^{-x}\\,dx$를 부분적분법(Integration by Parts)으로 계산하시오.",
                        "choices": [],
                        "reference_solution_markdown": "두 번 부분적분하면 $2 - 5e^{-1}$이다.",
                        "grading_rubric_markdown": "- 1차 부분적분 (50)\n- 2차 부분적분 및 부호 (50)",
                        "concept_tags": ["integration-by-parts", "definite-integral"]
                    }
                ]
            });
            return Ok(AgentCompletion {
                text: synth.to_string(),
                structured_output: Some(synth),
                interactive_ui_blocks: Vec::new(),
            });
        }

        if invocation.json_schema.is_some()
            && invocation.system_prompt.contains("study-note-author")
        {
            let first_prob_id = invocation
                .input
                .text
                .lines()
                .find_map(|line| {
                    line.strip_prefix("- Problem ID: ")
                        .map(|rest| rest.split_whitespace().next().unwrap_or("").to_string())
                })
                .unwrap_or_default();

            let generated = json!({
                "units": [
                    {
                        "title": "부분적분과 고유값 응용",
                        "content_markdown": format!(
                            "# 부분적분과 고유값\n\n선수 개념 요약과 유도입니다.\n\n:::problem{{id=\"{first_prob_id}\"}}\n:::"
                        ),
                        "recommended_problem_ids": [
                            {
                                "problem_id": first_prob_id,
                                "reason": "시험 핵심 빈출 유도 유형"
                            }
                        ]
                    }
                ]
            });
            return Ok(AgentCompletion {
                text: generated.to_string(),
                structured_output: Some(generated),
                interactive_ui_blocks: Vec::new(),
            });
        }

        Ok(AgentCompletion {
            text: "선택하신 수식 $\\int u\\,dv = uv - \\int v\\,du$에서 부호를 주의하세요."
                .to_string(),
            structured_output: None,
            interactive_ui_blocks: vec![json!({
                "title": "부분적분 면적 시각화",
                "initialHeight": 260,
                "css": ".card{background:var(--cs-surface);color:var(--cs-fg);}",
                "html": "<div class='card'>Area Visualization</div>",
                "jsFunctions": "",
                "jsExpressions": ""
            })],
        })
    }
}

#[tokio::test]
async fn end_to_end_multi_textbook_scope_onboarding_multi_photo_grading_to_chat_and_problem_bank() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&db_url).await.expect("db pool");
    let user = ensure_default_user(&pool).await.expect("default user");
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let temp_dir = tempfile::tempdir().expect("temp storage");

    let book_a = Uuid::new_v4();
    let book_b = Uuid::new_v4();
    let sec_a = Uuid::new_v4();
    let sec_b = Uuid::new_v4();
    for (b_id, title) in [(book_a, "Calculus II"), (book_b, "Linear Algebra")] {
        sqlx::query(
            "INSERT INTO textbooks (id, user_id, title, source_filename, source_format, file_path, extraction_status) VALUES ($1, $2, $3, 'src.md', 'markdown', '/tmp/src.md', 'completed')",
        )
        .bind(b_id)
        .bind(user.id)
        .bind(title)
        .execute(&pool)
        .await
        .unwrap();
    }
    sqlx::query(
        "INSERT INTO textbook_sections (id, textbook_id, section_index, chapter_label, title, start_page, end_page, content_markdown) VALUES ($1, $2, 0, '7.1', 'Integration by Parts', 101, 108, 'Formula $\\int u dv = uv - \\int v du$')",
    )
    .bind(sec_a)
    .bind(book_a)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query(
        "INSERT INTO textbook_sections (id, textbook_id, section_index, chapter_label, title, start_page, end_page, content_markdown) VALUES ($1, $2, 0, '5.1', 'Eigenvalues', 210, 220, 'Solve $\\det(A - \\lambda I)=0$')",
    )
    .bind(sec_b)
    .bind(book_b)
    .execute(&pool)
    .await
    .unwrap();

    for idx in 0..2 {
        sqlx::query(
            r#"
            INSERT INTO problems (
                id, user_id, origin, textbook_id, textbook_section_id, display_order,
                problem_type, difficulty, prompt_markdown, concept_tags, in_problem_bank
            )
            VALUES ($1, $2, 'textbook_extracted', $3, $4, $5, 'derivation', 'medium', $6, $7, TRUE)
            "#,
        )
        .bind(Uuid::new_v4())
        .bind(user.id)
        .bind(book_a)
        .bind(sec_a)
        .bind(idx)
        .bind(format!(
            "Compute integral #{idx}: $\\int_0^1 x e^{{-x}} dx$"
        ))
        .bind(json!(["integration-by-parts"]))
        .execute(&pool)
        .await
        .unwrap();
    }

    let scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "기말고사 통합 대비".to_string(),
            description: "미적분학 + 선형대수 범위".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: vec![
                ExamScopeSourceInput {
                    textbook_id: book_a,
                    section_id: Some(sec_a),
                    start_page: Some(101),
                    end_page: Some(108),
                    note: "부분적분 필수".to_string(),
                },
                ExamScopeSourceInput {
                    textbook_id: book_b,
                    section_id: Some(sec_b),
                    start_page: Some(210),
                    end_page: Some(220),
                    note: "고유값 뒷단원부터 공부".to_string(),
                },
            ],
        },
    )
    .await
    .expect("create multi-textbook exam scope");
    assert!(scope.onboarding_session_id.is_some());

    let scripted = Arc::new(ScriptedStudyRuntime::new());
    let runtime: Arc<dyn AgentRuntime> = scripted.clone();

    let turn1 = advance_onboarding_chat(&pool, &skills_dir, runtime.clone(), None, scope.id, None)
        .await
        .expect("onboarding turn 1");
    assert!(turn1.contains("행렬식"));

    let _turn2 = advance_onboarding_chat(
        &pool,
        &skills_dir,
        runtime.clone(),
        None,
        scope.id,
        Some("행렬식은 기억나는데 영공간은 좀 가물가물해요.".to_string()),
    )
    .await
    .expect("onboarding turn 2");

    let ready_scope = generate_study_materials(&pool, &skills_dir, runtime.clone(), scope.id)
        .await
        .expect("generate study materials");
    assert_eq!(ready_scope.generation_status, "ready");
    assert!(ready_scope.onboarding_completed);

    let units = list_study_units(&pool, scope.id).await.expect("list units");
    assert_eq!(units.len(), 1);
    assert!(units[0].content_markdown.contains(":::problem{id="));

    let scope_problems = list_problems(&pool, user.id, Some(scope.id), false)
        .await
        .expect("list scope problems");
    assert_eq!(scope_problems.len(), 2);
    assert!(scope_problems[0].is_recommended);
    assert!(!scope_problems[1].is_recommended);

    let session_two = create_study_chat_session(&pool, user.id, scope.id, "부분적분 집중 질문")
        .await
        .expect("create second study chat session");

    let chat_reply = send_study_chat_message(
        &pool,
        &skills_dir,
        runtime.clone(),
        None,
        session_two.id,
        "이 드래그한 식에서 왜 부호가 바뀌나요?",
        Some(SelectionContext {
            quoted_markdown: "$\\int u\\,dv = uv - \\int v\\,du$".to_string(),
            study_unit_id: Some(units[0].id),
            problem_id: None,
        }),
    )
    .await
    .expect("send study chat message with drag quote");
    assert!(chat_reply.interactive_ui_json.is_some());

    let attempt = submit_problem_attempt_and_grade(
        &pool,
        temp_dir.path(),
        &skills_dir,
        runtime.clone(),
        user.id,
        scope_problems[0].id,
        "최종 답: -1",
        vec![
            UploadedSolutionImage {
                filename: "page1.png".to_string(),
                mime_type: "image/png".to_string(),
                bytes: vec![137, 80, 78, 71],
            },
            UploadedSolutionImage {
                filename: "page2.jpg".to_string(),
                mime_type: "image/jpeg".to_string(),
                bytes: vec![255, 216, 255, 224],
            },
        ],
        Some(session_two.id),
    )
    .await
    .expect("grade multi-photo submission");

    assert_eq!(attempt.images.len(), 2);
    assert_eq!(attempt.verdict, "partially_correct");
    assert_eq!(attempt.chat_session_id, session_two.id);
    assert!(attempt.transcribed_solution_markdown.contains("Photo 2"));

    let session_messages = list_chat_messages(&pool, session_two.id)
        .await
        .expect("list chat messages after grading");
    assert!(
        session_messages
            .iter()
            .any(|m| m.id == attempt.feedback_message_id
                && m.content_markdown.contains("2번째 사진 3번째 줄")),
        "grading critique must be posted directly into the right-hand AI chat session"
    );

    let refreshed_problems = list_problems(&pool, user.id, Some(scope.id), false)
        .await
        .expect("refresh problems after weak concept promotion");
    assert!(
        refreshed_problems[1].is_recommended,
        "second problem sharing weak concept tag `integration-by-parts` must be dynamically promoted to recommended"
    );

    let synthesized = synthesize_problems_into_bank(
        &pool,
        &skills_dir,
        runtime.clone(),
        user.id,
        SynthesizeProblemsInput {
            seed_problem_ids: vec![scope_problems[0].id],
            exam_scope_id: Some(scope.id),
            attach_to_study_unit_id: Some(units[0].id),
            count: 1,
            variation_goal: "부호 실수를 방지하는 2회 부분적분 심화 문제".to_string(),
        },
    )
    .await
    .expect("synthesize new problem into problem bank");

    assert_eq!(synthesized.len(), 1);
    assert_eq!(synthesized[0].origin, "ai_generated");
    assert!(synthesized[0].in_problem_bank);
    assert_eq!(synthesized[0].parent_problem_id, Some(scope_problems[0].id));

    let updated_units = list_study_units(&pool, scope.id).await.unwrap();
    assert!(
        updated_units[0]
            .content_markdown
            .contains(&synthesized[0].id.to_string()),
        "synthesized problem attached to study unit must appear as a :::problem directive"
    );
}
