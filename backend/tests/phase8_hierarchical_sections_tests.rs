use async_trait::async_trait;
use cheatsheet_backend::agent_runtime::{
    AgentCompletion, AgentInvocation, AgentRuntime, AgentStreamEvent,
};
use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::exam_scopes::{
    CreateExamScopeInput, ExamScopeSourceInput, create_exam_scope, generate_study_materials,
};
use cheatsheet_backend::problem_bank::list_problems;
use cheatsheet_backend::skills::{compose_extractor_system_prompt, load_skill};
use cheatsheet_backend::textbooks::{
    extract_textbook_parallel, list_textbook_sections, register_uploaded_textbook,
};
use serde_json::json;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::mpsc;

struct ScopeDummyGeneratorRuntime;

#[async_trait]
impl AgentRuntime for ScopeDummyGeneratorRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        assert!(
            invocation.input.text.contains("관성 모멘트"),
            "selecting parent depth-1 chapter must include descendant depth-2 section content"
        );
        let generated = json!({
            "units": [
                {
                    "title": "10장 강체의 회전",
                    "content_markdown": "# 10장 강체의 회전\n회전 운동 정리",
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

#[test]
fn extractor_prompt_forbids_translating_korean_textbooks_into_english() {
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    let skill = load_skill(&skills_dir, "textbook-extractor").unwrap();
    let prompt = compose_extractor_system_prompt(&[skill]);

    assert!(
        !prompt.contains("Target Output Language: English"),
        "extractor prompt must NOT inject Target Output Language: English"
    );
    assert!(prompt.contains("exact printed language of the source textbook"));
}

struct FiveChunkTocExtractorRuntime {
    payloads: Vec<serde_json::Value>,
}

#[async_trait]
impl AgentRuntime for FiveChunkTocExtractorRuntime {
    async fn run_streaming(
        &self,
        invocation: AgentInvocation,
        _event_tx: Option<mpsc::Sender<AgentStreamEvent>>,
    ) -> anyhow::Result<AgentCompletion> {
        let idx = if invocation.input.text.contains("chunk #1") {
            0
        } else if invocation.input.text.contains("chunk #2") {
            1
        } else if invocation.input.text.contains("chunk #3") {
            2
        } else if invocation.input.text.contains("chunk #4") {
            3
        } else {
            4
        };
        let payload = self.payloads[idx].clone();

        Ok(AgentCompletion {
            text: payload.to_string(),
            structured_output: Some(payload),
            interactive_ui_blocks: Vec::new(),
        })
    }
}

#[tokio::test]
async fn merges_chunk_splits_applies_toc_titles_builds_depth_tree_and_expands_chapter_scope() {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet_test".to_string()
    });
    let pool = init_db(&db_url).await.unwrap();
    let user = ensure_default_user(&pool).await.unwrap();
    let temp = tempfile::tempdir().unwrap();
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");

    let md_source = [
        "# Chunk 1\nTable of contents front matter block with sufficient byte length to remain a separate markdown chunk during splitting.",
        "# Chunk 2\nChapter 10 introduction and Torque section start block with sufficient byte length to remain a separate markdown chunk.",
        "# Chunk 3\nTorque continuation and Calculation of Moments of Inertia block with sufficient byte length to remain a separate chunk.",
        "# Chunk 4\nParallel axis theorem and end-of-chapter continuation fragment block with sufficient byte length to remain separate.",
        "# Chunk 5\nAppendix B, Index, and Chapter 10 answer key block with sufficient byte length to remain a separate markdown chunk.",
    ]
    .join("\n\n");

    let book = register_uploaded_textbook(
        &pool,
        temp.path(),
        user.id,
        "대학물리학 테스트",
        "physics.md",
        md_source.as_bytes(),
    )
    .await
    .unwrap();

    let chunk_payloads = vec![
        json!({
            "sections": [
                {
                    "section_kind": "front_matter",
                    "chapter_label": "차례",
                    "title": "차례: PART 1 역학",
                    "start_page": 12,
                    "end_page": 16,
                    "content_markdown": "### Chapter 10 고정축에 대한 강체의 회전 (223)\n- 10.4 토크 231\n- 10.6 관성 모멘트 계산 238"
                }
            ],
            "problems": []
        }),
        json!({
            "sections": [
                {
                    "chapter_label": "10",
                    "title": "Rotation of a Rigid Object About a Fixed Axis",
                    "start_page": 240,
                    "end_page": 240,
                    "content_markdown": "10장 도입부"
                },
                {
                    "chapter_label": "10",
                    "title": "Rotation of a Rigid Object About a Fixed Axis (conclusion of chapter introduction)",
                    "start_page": 241,
                    "end_page": 241,
                    "content_markdown": "도입부 계속"
                },
                {
                    "chapter_label": "10.4",
                    "title": "Torque",
                    "start_page": 248,
                    "end_page": 248,
                    "content_markdown": "토크 정의 $\\tau = r F \\sin\\phi$"
                }
            ],
            "problems": []
        }),
        json!({
            "sections": [
                {
                    "chapter_label": "10.4",
                    "title": "Torque (continued)",
                    "start_page": 249,
                    "end_page": 250,
                    "content_markdown": "토크 예제 풀이"
                },
                {
                    "chapter_label": "10.6",
                    "title": "Calculation of Moments of Inertia",
                    "start_page": 255,
                    "end_page": 256,
                    "content_markdown": "관성 모멘트 적분식 $I = \\int r^2 dm$"
                }
            ],
            "problems": [
                {
                    "problem_type": "derivation",
                    "difficulty": "medium",
                    "prompt_markdown": "막대의 관성 모멘트를 유도하시오.",
                    "choices": [],
                    "reference_solution_markdown": "$\\frac{1}{12}ML^2$",
                    "grading_rubric_markdown": "100",
                    "concept_tags": ["moment-of-inertia"]
                }
            ]
        }),
        json!({
            "sections": [
                {
                    "chapter_label": "10.6",
                    "title": "관성 모멘트 계산",
                    "start_page": 257,
                    "end_page": 258,
                    "content_markdown": "평행축 정리 $I = I_{CM} + MD^2$"
                },
                {
                    "chapter_label": "10",
                    "title": "Rotation of a Rigid Object About a Fixed Axis: End-of-Chapter Problem 27 (continuation fragment)",
                    "start_page": 273,
                    "end_page": 273,
                    "content_markdown": "연습문제 끝부분"
                }
            ],
            "problems": []
        }),
        json!({
            "sections": [
                {
                    "chapter_label": "B.1",
                    "title": "Scientific Notation",
                    "start_page": 1129,
                    "end_page": 1130,
                    "content_markdown": "부록 B.1"
                },
                {
                    "chapter_label": "Index",
                    "title": "찾아보기 Index",
                    "start_page": 1190,
                    "end_page": 1196,
                    "content_markdown": "색인"
                },
                {
                    "chapter_label": "Chapter 10",
                    "title": "퀴즈 및 연습문제 해답 (Answers to Quick Quizzes and Exercises)",
                    "start_page": 1160,
                    "end_page": 1162,
                    "content_markdown": "10장 정답 모음"
                }
            ],
            "problems": []
        }),
    ];

    let extractor_rt: Arc<dyn AgentRuntime> = Arc::new(FiveChunkTocExtractorRuntime {
        payloads: chunk_payloads,
    });
    extract_textbook_parallel(&pool, temp.path(), &skills_dir, extractor_rt, book.id, 2)
        .await
        .expect("extract textbook chunks and consolidate sections");

    let sections = list_textbook_sections(&pool, book.id)
        .await
        .expect("list consolidated sections");

    let content_sections: Vec<_> = sections
        .iter()
        .filter(|s| s.section_kind == "content")
        .collect();
    assert_eq!(
        content_sections.len(),
        3,
        "expected exactly 1 chapter (10) and 2 merged sections (10.4, 10.6), got: {:?}",
        content_sections
            .iter()
            .map(|s| (&s.chapter_label, &s.title, s.depth))
            .collect::<Vec<_>>()
    );

    let ch10 = content_sections
        .iter()
        .find(|s| s.chapter_label == "10")
        .expect("chapter 10");
    assert_eq!(ch10.depth, 1);
    assert!(ch10.parent_section_id.is_none());
    assert_eq!(ch10.title, "고정축에 대한 강체의 회전");
    assert_eq!(ch10.start_page, Some(240));
    assert_eq!(ch10.end_page, Some(273));

    let sec_10_4 = content_sections
        .iter()
        .find(|s| s.chapter_label == "10.4")
        .expect("section 10.4");
    assert_eq!(sec_10_4.depth, 2);
    assert_eq!(sec_10_4.parent_section_id, Some(ch10.id));
    assert_eq!(sec_10_4.title, "토크");
    assert_eq!(sec_10_4.start_page, Some(248));
    assert_eq!(sec_10_4.end_page, Some(250));
    assert!(sec_10_4.content_markdown.contains("토크 예제 풀이"));

    let sec_10_6 = content_sections
        .iter()
        .find(|s| s.chapter_label == "10.6")
        .expect("section 10.6");
    assert_eq!(sec_10_6.depth, 2);
    assert_eq!(sec_10_6.parent_section_id, Some(ch10.id));
    assert_eq!(sec_10_6.title, "관성 모멘트 계산");
    assert!(sec_10_6.content_markdown.contains("평행축 정리"));

    let answer_keys: Vec<_> = sections
        .iter()
        .filter(|s| s.section_kind == "answer_key")
        .collect();
    assert_eq!(answer_keys.len(), 1);

    let scope = create_exam_scope(
        &pool,
        user.id,
        CreateExamScopeInput {
            title: "회전역학 시험".to_string(),
            description: "".to_string(),
            output_language: "ko".to_string(),
            preserve_english_terms: true,
            sources: vec![ExamScopeSourceInput {
                textbook_id: book.id,
                section_id: Some(ch10.id),
                start_page: None,
                end_page: None,
                note: "10장 전체 (depth 1 선택)".to_string(),
            }],
        },
    )
    .await
    .unwrap();

    let runtime: Arc<dyn AgentRuntime> = Arc::new(ScopeDummyGeneratorRuntime);
    generate_study_materials(&pool, &skills_dir, runtime, scope.id)
        .await
        .expect("generate study materials from depth-1 parent chapter selection");

    let scope_problems = list_problems(&pool, user.id, Some(scope.id), false)
        .await
        .unwrap();
    assert_eq!(
        scope_problems.len(),
        1,
        "selecting depth-1 chapter 10 must automatically include problems from child section 10.6"
    );
}
