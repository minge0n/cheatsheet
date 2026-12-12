use cheatsheet_backend::db::{ensure_default_user, init_db};
use cheatsheet_backend::mcp::{McpContext, handle_mcp_jsonrpc};
use cheatsheet_backend::scratchpad::{
    ScratchpadError, ScratchpadScope, get_or_create_scratchpad, patch_scratchpad_section,
    replace_scratchpad,
};
use cheatsheet_backend::skills::{
    OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill,
};
use serde_json::json;
use std::path::Path;
use uuid::Uuid;

async fn setup_pool_and_exam_scope() -> (sqlx::PgPool, Uuid, Uuid) {
    let db_url = std::env::var("DATABASE_URL").unwrap_or_else(|_| {
        "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string()
    });
    let pool = init_db(&db_url).await.expect("db pool");
    let user = ensure_default_user(&pool).await.expect("default user");

    let scope_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO exam_scopes (id, user_id, title, output_language, preserve_english_terms)
        VALUES ($1, $2, 'Linear Algebra Midterm', 'ko', TRUE)
        "#,
    )
    .bind(scope_id)
    .bind(user.id)
    .execute(&pool)
    .await
    .expect("insert exam scope");

    (pool, user.id, scope_id)
}

#[tokio::test]
async fn rejects_stale_scratchpad_version_and_patches_markdown_sections_cleanly() {
    let (pool, user_id, scope_id) = setup_pool_and_exam_scope().await;

    let doc = get_or_create_scratchpad(&pool, user_id, ScratchpadScope::ExamScope, Some(scope_id))
        .await
        .expect("create exam scratchpad");
    assert_eq!(doc.version, 1);

    let updated = replace_scratchpad(
        &pool,
        doc.id,
        1,
        "# Exam Memory\n\n## Weak Concepts\n- Matrix multiplication order\n\n## Mastered\n- Vector addition\n",
    )
    .await
    .expect("v2 update");
    assert_eq!(updated.version, 2);

    let stale = replace_scratchpad(&pool, doc.id, 1, "overwrite attempt").await;
    assert!(matches!(
        stale,
        Err(ScratchpadError::VersionConflict {
            expected: 1,
            actual: 2
        })
    ));

    let patched = patch_scratchpad_section(
        &pool,
        user_id,
        ScratchpadScope::ExamScope,
        Some(scope_id),
        "Weak Concepts",
        "- Eigenvalue characteristic polynomial sign\n- Change of basis",
    )
    .await
    .expect("patch section");
    assert_eq!(patched.version, 3);
    assert!(
        patched
            .content_markdown
            .contains("Eigenvalue characteristic polynomial sign")
    );
    assert!(
        patched
            .content_markdown
            .contains("## Mastered\n- Vector addition")
    );
}

#[test]
fn loads_curated_skills_and_composes_english_prompt_with_explicit_output_language() {
    let skills_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../skills");
    for required in [
        "textbook-extractor",
        "level-diagnostician",
        "study-note-author",
        "open-intelligent-ui",
        "solution-grader",
        "problem-synthesizer",
    ] {
        let loaded = load_skill(&skills_dir, required)
            .unwrap_or_else(|e| panic!("failed to load skill {required}: {e}"));
        assert_eq!(loaded.name, required);
        assert!(
            loaded.description.starts_with("Use when"),
            "skill {required} description must start with 'Use when'"
        );
        assert!(!loaded.body.is_empty());
    }

    let author_skill = load_skill(&skills_dir, "study-note-author").unwrap();
    let prompt = compose_system_prompt(
        "You are an exam study assistant.",
        &[author_skill],
        &PromptLanguageContract {
            output_language: OutputLanguage::Ko,
            preserve_english_terms: true,
        },
        Some("## Preferences\n- Prefers step-by-step proofs"),
        Some("## Weak Concepts\n- Chain rule signs"),
    );

    assert!(prompt.contains("Target Output Language: Korean (`ko`)"));
    assert!(prompt.contains("annotate canonical English technical terms in parentheses"));
    assert!(prompt.contains("Prefers step-by-step proofs"));
    assert!(prompt.contains("Chain rule signs"));
    assert!(prompt.contains(":::problem{id="));
}

#[tokio::test]
async fn mcp_server_lists_tools_patches_scratchpad_and_creates_study_unit_revision() {
    let (pool, user_id, scope_id) = setup_pool_and_exam_scope().await;

    let unit_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO study_units (id, exam_scope_id, unit_index, title, active_revision_number)
        VALUES ($1, $2, 1, 'Eigenvalues & Eigenvectors', 1)
        "#,
    )
    .bind(unit_id)
    .bind(scope_id)
    .execute(&pool)
    .await
    .expect("insert unit");

    sqlx::query(
        r#"
        INSERT INTO study_unit_revisions (id, study_unit_id, revision_number, change_summary, content_markdown)
        VALUES ($1, $2, 1, 'Initial generation', '# Eigenvalues\n\n:::problem{id="prob-1"}\n:::')
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(unit_id)
    .execute(&pool)
    .await
    .expect("insert rev 1");

    let ctx = McpContext {
        pool: pool.clone(),
        user_id,
        storage_dir: None,
        skills_dir: None,
        runtime: None,
        active_scope_jobs: None,
        mcp_self_url: None,
    };

    let list_resp = handle_mcp_jsonrpc(
        &ctx,
        json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "tools/list"
        }),
    )
    .await
    .expect("tools/list response");

    let tools = list_resp["result"]["tools"]
        .as_array()
        .expect("tools array");
    let tool_names: Vec<&str> = tools.iter().filter_map(|t| t["name"].as_str()).collect();
    assert!(tool_names.contains(&"patch_scratchpad_section"));
    assert!(tool_names.contains(&"render_interactive_ui"));
    assert!(tool_names.contains(&"create_study_unit_revision"));

    let rev_resp = handle_mcp_jsonrpc(
        &ctx,
        json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/call",
            "params": {
                "name": "create_study_unit_revision",
                "arguments": {
                    "study_unit_id": unit_id.to_string(),
                    "change_summary": "Added geometric intuition for eigenvectors",
                    "content_markdown": "# Eigenvalues (Geometric View)\n\nVectors that stay on their span.\n\n:::problem{id=\"prob-1\"}\n:::"
                }
            }
        }),
    )
    .await
    .expect("create_study_unit_revision response");

    assert_eq!(rev_resp["result"]["isError"], json!(false));

    let active_rev: i32 =
        sqlx::query_scalar("SELECT active_revision_number FROM study_units WHERE id = $1")
            .bind(unit_id)
            .fetch_one(&pool)
            .await
            .expect("query active_revision_number");
    assert_eq!(active_rev, 2);
}
