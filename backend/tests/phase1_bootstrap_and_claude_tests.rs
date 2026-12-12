use cheatsheet_backend::agent_runtime::{
    build_claude_cli_args, encode_stream_json_user_input, parse_stream_json_line, AgentInvocation,
    AgentPromptInput, AgentRuntime, AgentStreamEvent, ClaudeCliRuntime, ImageAttachment,
};
use cheatsheet_backend::claude_auth::evaluate_claude_status;
use cheatsheet_backend::db::{ensure_default_user, init_db, update_user_preferences};
use serde_json::json;

#[tokio::test]
async fn seeds_single_default_user_idempotently_and_updates_preferences() {
    let db_url = std::env::var("DATABASE_URL")
        .unwrap_or_else(|_| "postgres://cheatsheet:cheatsheet@127.0.0.1:5432/cheatsheet".to_string());
    let pool = init_db(&db_url).await.expect("db should connect and migrate");

    let first = ensure_default_user(&pool).await.expect("first seed");
    let second = ensure_default_user(&pool).await.expect("idempotent second seed");

    assert_eq!(first.id, second.id);
    assert_eq!(first.handle, "default");

    let updated = update_user_preferences(&pool, first.id, "en", "dark")
        .await
        .expect("update preferences");
    assert_eq!(updated.ui_locale, "en");
    assert_eq!(updated.theme, "dark");

    let _ = update_user_preferences(&pool, first.id, "ko", "system").await;
}

#[test]
fn parses_logged_in_claude_cli_status() {
    let raw_json = "Claude configuration file not found at: /root/.claude.json\n{\n  \"loggedIn\": true,\n  \"authMethod\": \"claude.ai\",\n  \"email\": \"student@example.com\",\n  \"subscriptionType\": \"max\"\n}";

    let status = evaluate_claude_status(Some("2.1.346 (Claude Code)"), Some(raw_json), false);

    assert!(status.cli_installed);
    assert_eq!(status.cli_version.as_deref(), Some("2.1.346 (Claude Code)"));
    assert!(status.authenticated);
    assert_eq!(status.auth_method.as_deref(), Some("claude.ai"));
    assert_eq!(status.email.as_deref(), Some("student@example.com"));
    assert_eq!(status.subscription_type.as_deref(), Some("max"));
    assert!(status.setup_guidance.is_none());
}

#[test]
fn accepts_api_key_fallback_when_cli_oauth_is_logged_out() {
    let raw_json = r#"{"loggedIn": false}"#;

    let logged_out = evaluate_claude_status(Some("2.1.346"), Some(raw_json), false);
    assert!(!logged_out.authenticated);
    assert!(logged_out.setup_guidance.is_some());

    let with_api_key = evaluate_claude_status(Some("2.1.346"), Some(raw_json), true);
    assert!(with_api_key.authenticated);
    assert_eq!(with_api_key.auth_method.as_deref(), Some("api_key"));
    assert!(with_api_key.setup_guidance.is_none());
}

#[test]
fn encodes_multimodal_images_and_text_for_claude_stream_json_stdin() {
    let input = AgentPromptInput {
        text: "Grade this two-page handwritten integral solution.".to_string(),
        images: vec![
            ImageAttachment {
                media_type: "image/png".to_string(),
                base64_data: "AAAA".to_string(),
            },
            ImageAttachment {
                media_type: "image/jpeg".to_string(),
                base64_data: "BBBB".to_string(),
            },
        ],
    };

    let encoded = encode_stream_json_user_input(&input).expect("should serialize");
    assert!(!encoded.contains('\n'));

    let parsed: serde_json::Value = serde_json::from_str(&encoded).expect("valid json");
    assert_eq!(parsed["type"], "user");
    assert_eq!(parsed["message"]["role"], "user");
    let blocks = parsed["message"]["content"].as_array().expect("content array");
    assert_eq!(blocks.len(), 3);
    assert_eq!(blocks[0]["type"], "image");
    assert_eq!(blocks[0]["source"]["media_type"], "image/png");
    assert_eq!(blocks[0]["source"]["data"], "AAAA");
    assert_eq!(blocks[1]["source"]["data"], "BBBB");
    assert_eq!(blocks[2]["type"], "text");
    assert_eq!(
        blocks[2]["text"],
        "Grade this two-page handwritten integral solution."
    );
}

#[test]
fn extracts_partial_text_interactive_ui_tool_and_final_result_from_stream_json() {
    let delta_line = r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Let $f(x) = x^2$."}}}"#;
    let delta_events = parse_stream_json_line(delta_line).expect("parse delta");
    assert_eq!(
        delta_events,
        vec![AgentStreamEvent::TextDelta("Let $f(x) = x^2$.".to_string())]
    );

    let ui_tool_line = json!({
        "type": "assistant",
        "message": {
            "content": [
                {
                    "type": "tool_use",
                    "name": "mcp__cheatsheet__render_interactive_ui",
                    "input": {
                        "title": "Parabola Explorer",
                        "initialHeight": 320,
                        "css": ".box { color: var(--cs-fg); }",
                        "html": "<div class='box'>Interactive</div>",
                        "jsFunctions": "",
                        "jsExpressions": ""
                    }
                }
            ]
        }
    })
    .to_string();
    let ui_events = parse_stream_json_line(&ui_tool_line).expect("parse tool_use");
    assert_eq!(ui_events.len(), 1);
    match &ui_events[0] {
        AgentStreamEvent::InteractiveUi(payload) => {
            assert_eq!(payload["title"], "Parabola Explorer");
            assert_eq!(payload["initialHeight"], 320);
        }
        other => panic!("expected InteractiveUi, got {other:?}"),
    }

    let result_line = r#"{"type":"result","subtype":"success","result":"Completed grading.","structured_output":{"score":85}}"#;
    let result_events = parse_stream_json_line(result_line).expect("parse result");
    assert_eq!(
        result_events,
        vec![AgentStreamEvent::FinalResult {
            text: "Completed grading.".to_string(),
            structured_output: Some(json!({"score": 85})),
        }]
    );
}

#[tokio::test]
async fn passes_dont_ask_permission_mode_and_surfaces_stderr_when_subprocess_exits_early() {
    let invocation = AgentInvocation {
        system_prompt: "Extract chapter".to_string(),
        input: AgentPromptInput {
            text: "x".repeat(512 * 1024),
            images: Vec::new(),
        },
        json_schema: None,
        mcp_server_url: None,
        model: Some("sonnet".to_string()),
    };

    let args = build_claude_cli_args(&invocation);
    assert!(
        args.windows(2)
            .any(|pair| pair[0] == "--permission-mode" && pair[1] == "dontAsk"),
        "must override host bypassPermissions with --permission-mode dontAsk"
    );
    assert!(
        args.iter().any(|a| a == "--strict-mcp-config"),
        "must isolate MCP config even when mcp_server_url is None"
    );

    let temp = tempfile::tempdir().unwrap();
    let fake_bin = temp.path().join("fake_claude_fail.sh");
    std::fs::write(
        &fake_bin,
        "#!/bin/sh\necho 'fatal startup refusal from cli' >&2\nexit 1\n",
    )
    .unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(&fake_bin).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&fake_bin, perms).unwrap();
    }

    let runtime = ClaudeCliRuntime::new(fake_bin.to_string_lossy().to_string());
    let err = runtime.run(invocation).await.expect_err("must fail");
    assert!(
        err.to_string().contains("fatal startup refusal from cli"),
        "expected stderr in error, got: {err}"
    );
}
