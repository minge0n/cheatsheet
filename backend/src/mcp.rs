use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, ImageAttachment};
use crate::db::get_user_settings;
use crate::exam_scopes::{
    PlannedStudyUnitSpec, dispatch_unit_plans_subagents, finalize_scope_generation_data,
    get_exam_scope, inspect_scope_syllabus_data, spawn_background_scope_generation,
};
use crate::problem_bank::{SynthesizeProblemsInput, synthesize_problems_into_bank};
use crate::scratchpad::{ScratchpadScope, get_or_create_scratchpad, patch_scratchpad_section};
use crate::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill};
use crate::textbooks::{
    PdfSliceSpec, SectionOutlinePatch, dispatch_pdf_slices_subagents, inspect_raw_pdf_pages_data,
    patch_textbook_outline_data,
};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;
use uuid::Uuid;

#[derive(Clone)]
pub struct McpContext {
    pub pool: PgPool,
    pub user_id: Uuid,
    pub storage_dir: Option<PathBuf>,
    pub skills_dir: Option<PathBuf>,
    pub runtime: Option<Arc<dyn AgentRuntime>>,
    pub active_scope_jobs: Option<Arc<Mutex<HashSet<Uuid>>>>,
    pub mcp_self_url: Option<String>,
}

impl McpContext {
    pub fn with_runtime(
        pool: PgPool,
        user_id: Uuid,
        storage_dir: PathBuf,
        skills_dir: PathBuf,
        runtime: Arc<dyn AgentRuntime>,
        active_scope_jobs: Arc<Mutex<HashSet<Uuid>>>,
    ) -> Self {
        Self {
            pool,
            user_id,
            storage_dir: Some(storage_dir),
            skills_dir: Some(skills_dir),
            runtime: Some(runtime),
            active_scope_jobs: Some(active_scope_jobs),
            mcp_self_url: None,
        }
    }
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
            "description": "Directly save a new study unit revision while preserving all :::problem{id=\"...\"} references.",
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
            "name": "dispatch_note_revision_subagent",
            "description": "Delegate a full study-unit note rewrite/adaptation to a dedicated Sonnet authoring subagent with an authoring brief.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "study_unit_id": { "type": "string" },
                    "change_summary": { "type": "string" },
                    "rewrite_brief": { "type": "string" }
                },
                "required": ["study_unit_id", "change_summary", "rewrite_brief"]
            }
        },
        {
            "name": "dispatch_problem_synthesis_subagent",
            "description": "Delegate synthesizing new or variant practice problems into the Problem Bank (and optional study unit) to a Sonnet subagent.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "seed_problem_ids": { "type": "array", "items": { "type": "string" } },
                    "exam_scope_id": { "type": "string" },
                    "attach_to_study_unit_id": { "type": "string" },
                    "count": { "type": "integer" },
                    "variation_goal": { "type": "string" }
                },
                "required": ["seed_problem_ids", "count", "variation_goal"]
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
        },
        {
            "name": "inspect_raw_pdf_pages",
            "description": "Inspect raw textbook PDF pages (text layer, total page count, and optional multimodal page images) for TOC planning or visual diagram/table context.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "textbook_id": { "type": "string" },
                    "start_page": { "type": "integer" },
                    "end_page": { "type": "integer" },
                    "include_images": { "type": "boolean" }
                },
                "required": ["textbook_id", "start_page", "end_page"]
            }
        },
        {
            "name": "dispatch_pdf_extraction_subagents",
            "description": "Slice the raw PDF along logical chapter/section boundaries and dispatch parallel Sonnet subagents to extract Markdown, LaTeX, and original problems.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "textbook_id": { "type": "string" },
                    "slices": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "label": { "type": "string" },
                                "title_hint": { "type": "string" },
                                "section_kind": {
                                    "type": "string",
                                    "enum": ["content", "front_matter", "part", "appendix", "answer_key"]
                                },
                                "start_page": { "type": "integer" },
                                "end_page": { "type": "integer" }
                            },
                            "required": ["label", "start_page", "end_page"]
                        }
                    }
                },
                "required": ["textbook_id", "slices"]
            }
        },
        {
            "name": "review_and_patch_textbook_outline",
            "description": "Apply final verified chapter/section hierarchy fixes after subagent extraction and mark textbook extraction completed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "textbook_id": { "type": "string" },
                    "updates": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "section_id": { "type": "string" },
                                "chapter_label": { "type": "string" },
                                "title": { "type": "string" },
                                "depth": { "type": "integer" },
                                "section_kind": { "type": "string" },
                                "parent_section_id": { "type": ["string", "null"] }
                            },
                            "required": ["section_id"]
                        }
                    }
                },
                "required": ["textbook_id", "updates"]
            }
        },
        {
            "name": "start_study_material_generation",
            "description": "Autonomously transition an exam scope from onboarding chat into background study-material generation once learner baseline is diagnosed.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string" },
                    "curriculum_guidance": { "type": "string" }
                },
                "required": ["exam_scope_id"]
            }
        },
        {
            "name": "inspect_exam_scope_syllabus",
            "description": "Inspect selected textbook sections, problem catalog, and learner scratchpads for curriculum planning.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string" }
                },
                "required": ["exam_scope_id"]
            }
        },
        {
            "name": "dispatch_study_unit_subagents",
            "description": "Dispatch parallel Sonnet authoring subagents to generate and persist planned study units with full untruncated textbook section context.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string" },
                    "unit_plans": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "properties": {
                                "unit_index": { "type": "integer" },
                                "title": { "type": "string" },
                                "section_ids": { "type": "array", "items": { "type": "string" } },
                                "problem_ids": { "type": "array", "items": { "type": "string" } },
                                "authoring_brief": { "type": "string" }
                            },
                            "required": ["unit_index", "title"]
                        }
                    }
                },
                "required": ["exam_scope_id", "unit_plans"]
            }
        },
        {
            "name": "finalize_exam_scope_generation",
            "description": "Verify unassigned problem attachments, record the Study Roadmap into ExamScope Scratchpad, and mark the exam scope ready.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "exam_scope_id": { "type": "string" },
                    "roadmap_summary_markdown": { "type": "string" }
                },
                "required": ["exam_scope_id", "roadmap_summary_markdown"]
            }
        }
    ])
}

async fn save_unit_revision_in_db(
    pool: &PgPool,
    unit_id: Uuid,
    change_summary: &str,
    raw_markdown: &str,
) -> anyhow::Result<Value> {
    let mut tx = pool.begin().await?;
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
    }))
}

async fn execute_tool_call(
    ctx: &McpContext,
    name: &str,
    args: &Value,
) -> anyhow::Result<(String, Vec<ImageAttachment>)> {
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

            Ok((
                json!({
                    "user_scratchpad": user_pad.content_markdown,
                    "exam_scope_scratchpad": exam_pad.map(|p| p.content_markdown),
                })
                .to_string(),
                Vec::new(),
            ))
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
            Ok((
                json!({
                    "version": updated.version,
                    "updated": true
                })
                .to_string(),
                Vec::new(),
            ))
        }
        "render_interactive_ui" => {
            let title = args
                .get("title")
                .and_then(Value::as_str)
                .unwrap_or("Interactive Widget");
            Ok((
                format!("Rendered interactive UI widget: {title}"),
                Vec::new(),
            ))
        }
        "create_study_unit_revision" => {
            let unit_id = Uuid::parse_str(
                args.get("study_unit_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing study_unit_id"))?,
            )?;
            let change_summary = args
                .get("change_summary")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing change_summary"))?;
            let raw_markdown = args
                .get("content_markdown")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing content_markdown"))?;

            let res =
                save_unit_revision_in_db(&ctx.pool, unit_id, change_summary, raw_markdown).await?;
            Ok((res.to_string(), Vec::new()))
        }
        "dispatch_note_revision_subagent" => {
            let runtime = ctx
                .runtime
                .clone()
                .ok_or_else(|| anyhow::anyhow!("runtime unavailable in MCP context"))?;
            let skills_dir = ctx
                .skills_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("skills_dir unavailable in MCP context"))?;
            let unit_id = Uuid::parse_str(
                args.get("study_unit_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing study_unit_id"))?,
            )?;
            let change_summary = args
                .get("change_summary")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing change_summary"))?;
            let rewrite_brief = args
                .get("rewrite_brief")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow::anyhow!("missing rewrite_brief"))?;

            let unit_row = sqlx::query(
                r#"
                SELECT u.exam_scope_id, u.title, r.content_markdown
                FROM study_units u
                JOIN study_unit_revisions r
                  ON r.study_unit_id = u.id AND r.revision_number = u.active_revision_number
                WHERE u.id = $1
                "#,
            )
            .bind(unit_id)
            .fetch_one(&ctx.pool)
            .await?;

            let exam_scope_id: Uuid = unit_row.try_get("exam_scope_id")?;
            let unit_title: String = unit_row.try_get("title")?;
            let current_md: String = unit_row.try_get("content_markdown")?;
            let scope = get_exam_scope(&ctx.pool, exam_scope_id).await?;
            let settings = get_user_settings(&ctx.pool, ctx.user_id).await.ok();
            let subagent_model = settings
                .as_ref()
                .map(|s| s.subagent_model.as_str())
                .filter(|m| *m != "default")
                .map(ToOwned::to_owned)
                .or_else(|| Some("sonnet".to_string()));
            let autocompact = settings.as_ref().map(|s| s.context_window_tokens as u32);

            let author_skill = load_skill(&skills_dir, "study-note-author")?;
            let ui_skill = load_skill(&skills_dir, "open-intelligent-ui")?;
            let sys = compose_system_prompt(
                "You are a dedicated Sonnet note-rewriting subagent creating an improved revision of a study unit. Return ONLY the complete revised Markdown document.",
                &[author_skill, ui_skill],
                &PromptLanguageContract {
                    output_language: OutputLanguage::from_db(&scope.output_language),
                    preserve_english_terms: scope.preserve_english_terms,
                },
                None,
                None,
            );

            let completion = runtime
                .run(AgentInvocation {
                    system_prompt: sys,
                    input: AgentPromptInput {
                        text: format!(
                            "Study Unit Title: {unit_title}\nChange Summary: {change_summary}\nRewrite Brief: {rewrite_brief}\n\n## Current Active Markdown (Preserve all `:::problem{{id=\"...\"}}` directives)\n{current_md}"
                        ),
                        images: Vec::new(),
                    },
                    json_schema: None,
                    mcp_server_url: None,
                    model: subagent_model,
                    effort: None,
                    autocompact_tokens: autocompact,
                })
                .await?;

            let res =
                save_unit_revision_in_db(&ctx.pool, unit_id, change_summary, &completion.text)
                    .await?;
            Ok((res.to_string(), Vec::new()))
        }
        "dispatch_problem_synthesis_subagent" => {
            let runtime = ctx
                .runtime
                .clone()
                .ok_or_else(|| anyhow::anyhow!("runtime unavailable in MCP context"))?;
            let skills_dir = ctx
                .skills_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("skills_dir unavailable in MCP context"))?;

            let seeds: Vec<Uuid> = args
                .get("seed_problem_ids")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().and_then(|s| Uuid::parse_str(s).ok()))
                        .collect()
                })
                .unwrap_or_default();
            let exam_scope_id = args
                .get("exam_scope_id")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(Uuid::parse_str)
                .transpose()?;
            let attach_unit_id = args
                .get("attach_to_study_unit_id")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .map(Uuid::parse_str)
                .transpose()?;
            let count = args.get("count").and_then(Value::as_u64).unwrap_or(1) as usize;
            let goal = args
                .get("variation_goal")
                .and_then(Value::as_str)
                .unwrap_or("Isomorphic practice")
                .to_string();

            let created = synthesize_problems_into_bank(
                &ctx.pool,
                &skills_dir,
                runtime,
                ctx.user_id,
                SynthesizeProblemsInput {
                    seed_problem_ids: seeds,
                    exam_scope_id,
                    attach_to_study_unit_id: attach_unit_id,
                    count,
                    variation_goal: goal,
                },
            )
            .await?;

            Ok((
                json!({
                    "synthesized_count": created.len(),
                    "problem_ids": created.iter().map(|p| p.id).collect::<Vec<_>>(),
                })
                .to_string(),
                Vec::new(),
            ))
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

            Ok((
                json!({ "promoted_count": updated.rows_affected() }).to_string(),
                Vec::new(),
            ))
        }
        "inspect_raw_pdf_pages" => {
            let storage_dir = ctx
                .storage_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("storage_dir unavailable"))?;
            let textbook_id = Uuid::parse_str(
                args.get("textbook_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing textbook_id"))?,
            )?;
            let start_page = args.get("start_page").and_then(Value::as_i64).unwrap_or(1) as i32;
            let end_page = args
                .get("end_page")
                .and_then(Value::as_i64)
                .unwrap_or(start_page as i64) as i32;
            let include_images = args
                .get("include_images")
                .and_then(Value::as_bool)
                .unwrap_or(true);

            let (meta, imgs) = inspect_raw_pdf_pages_data(
                &ctx.pool,
                &storage_dir,
                textbook_id,
                start_page,
                end_page,
                include_images,
            )
            .await?;
            Ok((meta.to_string(), imgs))
        }
        "dispatch_pdf_extraction_subagents" => {
            let storage_dir = ctx
                .storage_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("storage_dir unavailable"))?;
            let skills_dir = ctx
                .skills_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("skills_dir unavailable"))?;
            let runtime = ctx
                .runtime
                .clone()
                .ok_or_else(|| anyhow::anyhow!("runtime unavailable"))?;
            let textbook_id = Uuid::parse_str(
                args.get("textbook_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing textbook_id"))?,
            )?;
            let slices_val = args
                .get("slices")
                .cloned()
                .ok_or_else(|| anyhow::anyhow!("missing slices"))?;
            let slices: Vec<PdfSliceSpec> = serde_json::from_value(slices_val)?;

            let result = dispatch_pdf_slices_subagents(
                &ctx.pool,
                &storage_dir,
                &skills_dir,
                runtime,
                textbook_id,
                slices,
            )
            .await?;
            Ok((result.to_string(), Vec::new()))
        }
        "review_and_patch_textbook_outline" => {
            let storage_dir = ctx
                .storage_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("storage_dir unavailable"))?;
            let textbook_id = Uuid::parse_str(
                args.get("textbook_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing textbook_id"))?,
            )?;
            let updates_val = args.get("updates").cloned().unwrap_or_else(|| json!([]));
            let updates: Vec<SectionOutlinePatch> = serde_json::from_value(updates_val)?;
            let res =
                patch_textbook_outline_data(&ctx.pool, &storage_dir, textbook_id, updates).await?;
            Ok((res.to_string(), Vec::new()))
        }
        "start_study_material_generation" => {
            let skills_dir = ctx
                .skills_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("skills_dir unavailable"))?;
            let runtime = ctx
                .runtime
                .clone()
                .ok_or_else(|| anyhow::anyhow!("runtime unavailable"))?;
            let active_jobs = ctx
                .active_scope_jobs
                .clone()
                .unwrap_or_else(|| Arc::new(Mutex::new(HashSet::new())));
            let scope_id = Uuid::parse_str(
                args.get("exam_scope_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing exam_scope_id"))?,
            )?;

            if let Some(guidance) = args.get("curriculum_guidance").and_then(Value::as_str) {
                if !guidance.trim().is_empty() {
                    let _ = patch_scratchpad_section(
                        &ctx.pool,
                        ctx.user_id,
                        ScratchpadScope::ExamScope,
                        Some(scope_id),
                        "Orchestrator Guidance",
                        guidance.trim(),
                    )
                    .await;
                }
            }

            sqlx::query(
                "UPDATE exam_scopes SET generation_status = 'generating', generation_error = NULL, updated_at = NOW() WHERE id = $1",
            )
            .bind(scope_id)
            .execute(&ctx.pool)
            .await?;

            spawn_background_scope_generation(
                ctx.pool.clone(),
                skills_dir,
                runtime,
                ctx.mcp_self_url.clone(),
                active_jobs,
                scope_id,
            );

            Ok((
                json!({
                    "started": true,
                    "exam_scope_id": scope_id,
                    "generation_status": "generating"
                })
                .to_string(),
                Vec::new(),
            ))
        }
        "inspect_exam_scope_syllabus" => {
            let scope_id = Uuid::parse_str(
                args.get("exam_scope_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing exam_scope_id"))?,
            )?;
            let data = inspect_scope_syllabus_data(&ctx.pool, scope_id).await?;
            Ok((data.to_string(), Vec::new()))
        }
        "dispatch_study_unit_subagents" => {
            let skills_dir = ctx
                .skills_dir
                .clone()
                .ok_or_else(|| anyhow::anyhow!("skills_dir unavailable"))?;
            let runtime = ctx
                .runtime
                .clone()
                .ok_or_else(|| anyhow::anyhow!("runtime unavailable"))?;
            let scope_id = Uuid::parse_str(
                args.get("exam_scope_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing exam_scope_id"))?,
            )?;
            let plans_val = args
                .get("unit_plans")
                .cloned()
                .ok_or_else(|| anyhow::anyhow!("missing unit_plans"))?;
            let plans: Vec<PlannedStudyUnitSpec> = serde_json::from_value(plans_val)?;

            let digest =
                dispatch_unit_plans_subagents(&ctx.pool, &skills_dir, runtime, scope_id, plans)
                    .await?;
            Ok((digest.to_string(), Vec::new()))
        }
        "finalize_exam_scope_generation" => {
            let scope_id = Uuid::parse_str(
                args.get("exam_scope_id")
                    .and_then(Value::as_str)
                    .ok_or_else(|| anyhow::anyhow!("missing exam_scope_id"))?,
            )?;
            let roadmap = args
                .get("roadmap_summary_markdown")
                .and_then(Value::as_str)
                .unwrap_or("");
            let finalized = finalize_scope_generation_data(&ctx.pool, scope_id, roadmap).await?;
            Ok((serde_json::to_string(&finalized)?, Vec::new()))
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
            let args = params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));

            match execute_tool_call(ctx, tool_name, &args).await {
                Ok((text, images)) => {
                    let mut content_blocks = vec![json!({ "type": "text", "text": text })];
                    for img in images {
                        content_blocks.push(json!({
                            "type": "image",
                            "data": img.base64_data,
                            "mimeType": img.media_type,
                        }));
                    }
                    Some(json!({
                        "jsonrpc": "2.0",
                        "id": id_val,
                        "result": {
                            "content": content_blocks,
                            "isError": false
                        }
                    }))
                }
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
