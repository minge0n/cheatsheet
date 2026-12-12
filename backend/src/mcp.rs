use crate::scratchpad::{get_or_create_scratchpad, patch_scratchpad_section, ScratchpadScope};
use serde_json::{json, Value};
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct McpContext {
    pub pool: PgPool,
    pub user_id: Uuid,
}

fn extract_problem_directives(markdown: &str) -> Vec<String> {
    let mut directives = Vec::new();
    for line in markdown.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with(":::problem{") {
            directives.push(trimmed.to_string());
        }
    }
    directives
}

fn ensure_problem_directives_preserved(previous_md: &str, new_md: &str) -> String {
    let previous_directives = extract_problem_directives(previous_md);
    let mut missing = Vec::new();
    for directive in previous_directives {
        if !new_md.contains(&directive) {
            missing.push(format!("{directive}\n:::"));
        }
    }
    if missing.is_empty() {
        return new_md.to_string();
    }
    format!("{}\n\n{}", new_md.trim_end(), missing.join("\n\n"))
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "read_scratchpads",
            "description": "Read the global user memory scratchpad and optional exam scope memory scratchpad.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string", "description": "Optional exam scope UUID" }
                }
            }
        },
        {
            "name": "patch_scratchpad_section",
            "description": "Upsert a Markdown ## Section in either the `user` global scratchpad or `exam_scope` scratchpad.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "scope_type": { "type": "string", "enum": ["user", "exam_scope"] },
                    "exam_scope_id": { "type": "string" },
                    "section_heading": { "type": "string" },
                    "section_body": { "type": "string" }
                },
                "required": ["scope_type", "section_heading", "section_body"]
            }
        },
        {
            "name": "render_interactive_ui",
            "description": "Render an OpenIntelligentUI sandboxed interactive HTML/CSS/JS visualization widget in the response.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "title": { "type": "string" },
                    "initialHeight": { "type": "integer" },
                    "css": { "type": "string" },
                    "html": { "type": "string" },
                    "jsFunctions": { "type": "string" },
                    "jsExpressions": { "type": "string" }
                },
                "required": ["title", "initialHeight", "css", "html"]
            }
        },
        {
            "name": "create_study_unit_revision",
            "description": "Create a new study unit revision tailored to the learner's requested direction or detected conceptual gaps while preserving all :::problem{id=\"...\"} references.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "study_unit_id": { "type": "string" },
                    "change_summary": { "type": "string" },
                    "content_markdown": { "type": "string" }
                },
                "required": ["study_unit_id", "change_summary", "content_markdown"]
            }
        },
        {
            "name": "promote_recommended_problems",
            "description": "Mark matching unsolved problems in an exam scope as recommended based on detected weak concept tags.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string" },
                    "concept_tag": { "type": "string" },
                    "reason": { "type": "string" }
                },
                "required": ["exam_scope_id", "concept_tag", "reason"]
            }
        }
    ])
}

async fn execute_tool_call(ctx: &McpContext, name: &str, args: &Value) -> anyhow::Result<String> {
    match name {
        "read_scratchpads" => {
            let user_pad =
                get_or_create_scratchpad(&ctx.pool, ctx.user_id, ScratchpadScope::User, None)
                    .await?;
            let exam_pad = if let Some(raw_id) = args.get("exam_scope_id").and_then(Value::as_str) {
                if !raw_id.trim().is_empty() {
                    let parsed = Uuid::parse_str(raw_id)?;
                    Some(
                        get_or_create_scratchpad(
                            &ctx.pool,
                            ctx.user_id,
                            ScratchpadScope::ExamScope,
                            Some(parsed),
                        )
                        .await?,
                    )
                } else {
                    None
                }
            } else {
                None
            };

            Ok(json!({
                "user_scratchpad": user_pad.content_markdown,
                "exam_scope_scratchpad": exam_pad.map(|p| p.content_markdown),
            })
            .to_string())
        }
        "patch_scratchpad_section" => {
            let scope_raw = args
                .get("scope_type")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing scope_type"))?;
            let scope = ScratchpadScope::from_db(scope_raw)?;
            let exam_scope_id = match args.get("exam_scope_id").and_then(Value::as_str) {
                Some(s) if !s.trim().is_empty() => Some(Uuid::parse_str(s)?),
                _ => None,
            };
            let heading = args
                .get("section_heading")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing section_heading"))?;
            let body = args
                .get("section_body")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing section_body"))?;

            let updated = patch_scratchpad_section(
                &ctx.pool,
                ctx.user_id,
                scope,
                exam_scope_id,
                heading,
                body,
            )
            .await?;
            Ok(json!({
                "version": updated.version,
                "updated": true
            })
            .to_string())
        }
        "render_interactive_ui" => {
            let title = args
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Interactive Widget");
            Ok(format!("Rendered interactive UI widget: {title}"))
        }
        "create_study_unit_revision" => {
            let unit_id_str = args
                .get("study_unit_id")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing study_unit_id"))?;
            let unit_id = Uuid::parse_str(unit_id_str)?;
            let change_summary = args
                .get("change_summary")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing change_summary"))?;
            let raw_markdown = args
                .get("content_markdown")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing content_markdown"))?;

            let mut tx = ctx.pool.begin().await?;
            let current_row = sqlx::query(
                r#"
                SELECT u.active_revision_number, r.content_markdown
                FROM study_units u
                JOIN study_unit_revisions r
                  ON r.study_unit_id = u.id AND r.revision_number = u.active_revision_number
                WHERE u.id = $1
                FOR UPDATE OF u
                "#,
            )
            .bind(unit_id)
            .fetch_one(&mut *tx)
            .await?;

            let prev_markdown: String = current_row.try_get("content_markdown")?;
            let max_rev: i32 = sqlx::query_scalar(
                "SELECT COALESCE(MAX(revision_number), 0) FROM study_unit_revisions WHERE study_unit_id = $1",
            )
            .bind(unit_id)
            .fetch_one(&mut *tx)
            .await?;

            let next_rev = max_rev + 1;
            let safe_markdown = ensure_problem_directives_preserved(&prev_markdown, raw_markdown);

            sqlx::query(
                r#"
                INSERT INTO study_unit_revisions (id, study_unit_id, revision_number, change_summary, content_markdown)
                VALUES ($1, $2, $3, $4, $5)
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(unit_id)
            .bind(next_rev)
            .bind(change_summary)
            .bind(&safe_markdown)
            .execute(&mut *tx)
            .await?;

            sqlx::query(
                "UPDATE study_units SET active_revision_number = $2, updated_at = NOW() WHERE id = $1",
            )
            .bind(unit_id)
            .bind(next_rev)
            .execute(&mut *tx)
            .await?;

            tx.commit().await?;

            Ok(json!({
                "study_unit_id": unit_id,
                "revision_number": next_rev,
                "change_summary": change_summary
            })
            .to_string())
        }
        "promote_recommended_problems" => {
            let scope_id = Uuid::parse_str(
                args.get("exam_scope_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing exam_scope_id"))?,
            )?;
            let tag = args
                .get("concept_tag")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing concept_tag"))?;
            let reason = args
                .get("reason")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing reason"))?;

            let updated = sqlx::query(
                r#"
                UPDATE problems p
                SET is_recommended = TRUE,
                    recommendation_reason = $3,
                    updated_at = NOW()
                WHERE p.exam_scope_id = $1
                  AND p.is_recommended = FALSE
                  AND EXISTS (
                      SELECT 1
                      FROM jsonb_array_elements_text(p.concept_tags) AS elem(val)
                      WHERE LOWER(elem.val) LIKE '%' || LOWER($2) || '%'
                  )
                "#,
            )
            .bind(scope_id)
            .bind(tag)
            .bind(reason)
            .execute(&ctx.pool)
            .await?;

            Ok(json!({ "promoted_count": updated.rows_affected() }).to_string())
        }
        other => anyhow::bail!("unknown tool: {other}"),
    }
}

pub async fn handle_mcp_jsonrpc(ctx: &McpContext, request: Value) -> Option<Value> {
    let id = request.get("id").cloned();
    let method = request.get("method").and_then(Value::as_str).unwrap_or("");

    if id.is_none() || method.starts_with("notifications/") {
        return None;
    }

    let id_val = id.unwrap_or(Value::Null);

    match method {
        "initialize" => Some(json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "result": {
                "protocolVersion": "2024-11-05",
                "capabilities": {
                    "tools": {}
                },
                "serverInfo": {
                    "name": "cheatsheet-mcp",
                    "version": "0.1.0"
                }
            }
        })),
        "tools/list" => Some(json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "result": {
                "tools": tool_definitions()
            }
        })),
        "tools/call" => {
            let params = request.get("params").cloned().unwrap_or_else(|| json!({}));
            let tool_name = params.get("name").and_then(Value::as_str).unwrap_or("");
            let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));

            match execute_tool_call(ctx, tool_name, &args).await {
                Ok(text) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "content": [{ "type": "text", "text": text }],
                        "isError": false
                    }
                })),
                Err(err) => Some(json!({
                    "jsonrpc": "2.0",
                    "id": id_val,
                    "result": {
                        "content": [{ "type": "text", "text": err.to_string() }],
                        "isError": true
                    }
                })),
            }
        }
        _ => Some(json!({
            "jsonrpc": "2.0",
            "id": id_val,
            "error": {
                "code": -32601,
                "message": format!("Method not found: {method}")
            }
        })),
    }
}
