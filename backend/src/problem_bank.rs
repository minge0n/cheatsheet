use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime};
use crate::db::get_user_settings;
use crate::exam_scopes::get_exam_scope;
use crate::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProblemView {
    pub id: Uuid,
    pub origin: String,
    pub textbook_id: Option<Uuid>,
    pub exam_scope_id: Option<Uuid>,
    pub study_unit_id: Option<Uuid>,
    pub parent_problem_id: Option<Uuid>,
    pub display_order: i32,
    pub problem_type: String,
    pub difficulty: String,
    pub prompt_markdown: String,
    pub choices: Vec<String>,
    pub reference_solution_markdown: String,
    pub grading_rubric_markdown: String,
    pub concept_tags: Vec<String>,
    pub is_recommended: bool,
    pub recommendation_reason: Option<String>,
    pub in_problem_bank: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SynthesizeProblemsInput {
    pub seed_problem_ids: Vec<Uuid>,
    pub exam_scope_id: Option<Uuid>,
    pub attach_to_study_unit_id: Option<Uuid>,
    pub count: usize,
    pub variation_goal: String,
}

#[derive(Debug, Clone, Default)]
pub struct ProblemBankFilter {
    pub page: usize,
    pub page_size: usize,
    pub query: Option<String>,
    pub difficulty: Option<String>,
    pub textbook_id: Option<Uuid>,
    pub origin: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SynthesizedBatchPayload {
    problems: Vec<SynthesizedProblemItem>,
}

#[derive(Debug, Deserialize)]
struct SynthesizedProblemItem {
    problem_type: String,
    #[serde(default = "default_medium")]
    difficulty: String,
    prompt_markdown: String,
    #[serde(default)]
    choices: Vec<String>,
    reference_solution_markdown: String,
    grading_rubric_markdown: String,
    #[serde(default)]
    concept_tags: Vec<String>,
}

fn default_medium() -> String {
    "medium".to_string()
}

fn map_problem_row(row: &sqlx::postgres::PgRow) -> anyhow::Result<ProblemView> {
    let choices_val: Value = row.try_get("choices_json")?;
    let tags_val: Value = row.try_get("concept_tags")?;

    Ok(ProblemView {
        id: row.try_get("id")?,
        origin: row.try_get("origin")?,
        textbook_id: row.try_get("textbook_id")?,
        exam_scope_id: row.try_get("exam_scope_id")?,
        study_unit_id: row.try_get("study_unit_id")?,
        parent_problem_id: row.try_get("parent_problem_id")?,
        display_order: row.try_get("display_order")?,
        problem_type: row.try_get("problem_type")?,
        difficulty: row.try_get("difficulty")?,
        prompt_markdown: row.try_get("prompt_markdown")?,
        choices: serde_json::from_value(choices_val).unwrap_or_default(),
        reference_solution_markdown: row.try_get("reference_solution_markdown")?,
        grading_rubric_markdown: row.try_get("grading_rubric_markdown")?,
        concept_tags: serde_json::from_value(tags_val).unwrap_or_default(),
        is_recommended: row.try_get("is_recommended")?,
        recommendation_reason: row.try_get("recommendation_reason")?,
        in_problem_bank: row.try_get("in_problem_bank")?,
    })
}

pub async fn list_problems(
    pool: &PgPool,
    user_id: Uuid,
    exam_scope_id: Option<Uuid>,
    only_problem_bank: bool,
) -> anyhow::Result<Vec<ProblemView>> {
    let rows = if let Some(sid) = exam_scope_id {
        sqlx::query(
            r#"
            SELECT id, origin, textbook_id, exam_scope_id, study_unit_id, parent_problem_id,
                   display_order, problem_type, difficulty, prompt_markdown, choices_json,
                   reference_solution_markdown, grading_rubric_markdown, concept_tags,
                   is_recommended, recommendation_reason, in_problem_bank
            FROM problems
            WHERE user_id = $1 AND exam_scope_id = $2
            ORDER BY display_order ASC, created_at ASC
            "#,
        )
        .bind(user_id)
        .bind(sid)
        .fetch_all(pool)
        .await?
    } else if only_problem_bank {
        sqlx::query(
            r#"
            SELECT id, origin, textbook_id, exam_scope_id, study_unit_id, parent_problem_id,
                   display_order, problem_type, difficulty, prompt_markdown, choices_json,
                   reference_solution_markdown, grading_rubric_markdown, concept_tags,
                   is_recommended, recommendation_reason, in_problem_bank
            FROM problems
            WHERE user_id = $1 AND in_problem_bank = TRUE
            ORDER BY created_at DESC
            "#,
        )
        .bind(user_id)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query(
            r#"
            SELECT id, origin, textbook_id, exam_scope_id, study_unit_id, parent_problem_id,
                   display_order, problem_type, difficulty, prompt_markdown, choices_json,
                   reference_solution_markdown, grading_rubric_markdown, concept_tags,
                   is_recommended, recommendation_reason, in_problem_bank
            FROM problems
            WHERE user_id = $1
            ORDER BY created_at DESC
            "#,
        )
        .bind(user_id)
        .fetch_all(pool)
        .await?
    };

    rows.iter().map(map_problem_row).collect()
}

pub async fn list_problem_bank_paginated(
    pool: &PgPool,
    user_id: Uuid,
    filter: &ProblemBankFilter,
) -> anyhow::Result<(Vec<ProblemView>, i64)> {
    let page = filter.page.max(1);
    let page_size = filter.page_size.clamp(1, 100);
    let offset = ((page - 1) * page_size) as i64;
    let limit = page_size as i64;

    let clean_diff = filter
        .difficulty
        .as_deref()
        .map(str::trim)
        .filter(|d| *d == "easy" || *d == "medium" || *d == "hard")
        .map(ToOwned::to_owned);
    let clean_origin = filter
        .origin
        .as_deref()
        .map(str::trim)
        .filter(|o| *o == "textbook_extracted" || *o == "ai_generated")
        .map(ToOwned::to_owned);
    let clean_query = filter
        .query
        .as_deref()
        .map(str::trim)
        .filter(|q| !q.is_empty())
        .map(ToOwned::to_owned);

    let total: i64 = sqlx::query_scalar(
        r#"
        SELECT COUNT(*)
        FROM problems
        WHERE user_id = $1
          AND in_problem_bank = TRUE
          AND ($2::TEXT IS NULL OR difficulty = $2)
          AND ($3::UUID IS NULL OR textbook_id = $3)
          AND ($4::TEXT IS NULL OR origin = $4)
          AND (
              $5::TEXT IS NULL
              OR prompt_markdown ILIKE '%' || $5 || '%'
              OR concept_tags::TEXT ILIKE '%' || $5 || '%'
          )
        "#,
    )
    .bind(user_id)
    .bind(clean_diff.as_deref())
    .bind(filter.textbook_id)
    .bind(clean_origin.as_deref())
    .bind(clean_query.as_deref())
    .fetch_one(pool)
    .await?;

    let rows = sqlx::query(
        r#"
        SELECT id, origin, textbook_id, exam_scope_id, study_unit_id, parent_problem_id,
               display_order, problem_type, difficulty, prompt_markdown, choices_json,
               reference_solution_markdown, grading_rubric_markdown, concept_tags,
               is_recommended, recommendation_reason, in_problem_bank
        FROM problems
        WHERE user_id = $1
          AND in_problem_bank = TRUE
          AND ($2::TEXT IS NULL OR difficulty = $2)
          AND ($3::UUID IS NULL OR textbook_id = $3)
          AND ($4::TEXT IS NULL OR origin = $4)
          AND (
              $5::TEXT IS NULL
              OR prompt_markdown ILIKE '%' || $5 || '%'
              OR concept_tags::TEXT ILIKE '%' || $5 || '%'
          )
        ORDER BY
            CASE WHEN origin = 'ai_generated' THEN 0 ELSE 1 END ASC,
            display_order ASC,
            created_at DESC
        LIMIT $6 OFFSET $7
        "#,
    )
    .bind(user_id)
    .bind(clean_diff.as_deref())
    .bind(filter.textbook_id)
    .bind(clean_origin.as_deref())
    .bind(clean_query.as_deref())
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;

    let items = rows
        .iter()
        .map(map_problem_row)
        .collect::<anyhow::Result<Vec<_>>>()?;

    Ok((items, total))
}

fn synthesizer_json_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "problems": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "problem_type": {
                            "type": "string",
                            "enum": ["multiple_choice", "short_answer", "descriptive", "derivation"]
                        },
                        "difficulty": {
                            "type": "string",
                            "enum": ["easy", "medium", "hard"]
                        },
                        "prompt_markdown": { "type": "string" },
                        "choices": { "type": "array", "items": { "type": "string" } },
                        "reference_solution_markdown": { "type": "string" },
                        "grading_rubric_markdown": { "type": "string" },
                        "concept_tags": { "type": "array", "items": { "type": "string" } }
                    },
                    "required": [
                        "problem_type",
                        "difficulty",
                        "prompt_markdown",
                        "reference_solution_markdown",
                        "grading_rubric_markdown",
                        "concept_tags"
                    ]
                }
            }
        },
        "required": ["problems"]
    })
}

pub async fn synthesize_problems_into_bank(
    pool: &PgPool,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    user_id: Uuid,
    input: SynthesizeProblemsInput,
) -> anyhow::Result<Vec<ProblemView>> {
    let mut seed_descriptions = String::new();
    let first_seed = input.seed_problem_ids.first().copied();

    for sid in &input.seed_problem_ids {
        if let Some(row) = sqlx::query(
            "SELECT problem_type, difficulty, prompt_markdown, reference_solution_markdown, concept_tags FROM problems WHERE id = $1",
        )
        .bind(sid)
        .fetch_optional(pool)
        .await?
        {
            let ptype: String = row.try_get("problem_type")?;
            let diff: String = row.try_get("difficulty")?;
            let prompt_md: String = row.try_get("prompt_markdown")?;
            let sol_md: String = row.try_get("reference_solution_markdown")?;
            let tags: Value = row.try_get("concept_tags")?;
            seed_descriptions.push_str(&format!(
                "### Seed Problem `{sid}` ({ptype}, {diff}, tags: {tags})\nPrompt:\n{prompt_md}\n\nReference Solution:\n{sol_md}\n\n"
            ));
        }
    }

    let user_settings = get_user_settings(pool, user_id).await.ok();
    let (output_lang, preserve_en) = if let Some(scope_id) = input.exam_scope_id {
        let scope = get_exam_scope(pool, scope_id).await?;
        (
            OutputLanguage::from_db(&scope.output_language),
            scope.preserve_english_terms,
        )
    } else if let Some(settings) = &user_settings {
        (
            OutputLanguage::from_db(&settings.default_output_language),
            settings.default_preserve_english_terms,
        )
    } else {
        (OutputLanguage::Ko, true)
    };

    let synth_skill = load_skill(skills_dir, "problem-synthesizer")?;
    let system_prompt = compose_system_prompt(
        "You are an academic exam problem author creating verified practice problems for the Problem Bank.",
        &[synth_skill],
        &PromptLanguageContract {
            output_language: output_lang,
            preserve_english_terms: preserve_en,
        },
        None,
        None,
    );

    let count = input.count.clamp(1, 10);
    let prompt_text = format!(
        "Generate exactly {count} new practice problem(s) for the Problem Bank.\nVariation Goal / Learner Request: {}\n\n## Seed Problems\n{}",
        input.variation_goal, seed_descriptions
    );

    let subagent_model = user_settings
        .as_ref()
        .map(|s| s.subagent_model.as_str())
        .filter(|m| *m != "default")
        .map(ToOwned::to_owned);
    let autocompact = user_settings
        .as_ref()
        .map(|s| s.context_window_tokens as u32);

    let completion = runtime
        .run(AgentInvocation {
            system_prompt,
            input: AgentPromptInput {
                text: prompt_text,
                images: Vec::new(),
            },
            json_schema: Some(synthesizer_json_schema()),
            mcp_server_url: None,
            model: subagent_model,
            effort: None,
            autocompact_tokens: autocompact,
        })
        .await?;

    let batch: SynthesizedBatchPayload = if let Some(val) = completion.structured_output {
        serde_json::from_value(val)?
    } else {
        let trimmed = completion.text.trim();
        let slice = if let (Some(s), Some(e)) = (trimmed.find('{'), trimmed.rfind('}')) {
            &trimmed[s..=e]
        } else {
            trimmed
        };
        serde_json::from_str(slice)?
    };

    let mut tx = pool.begin().await?;
    let next_order: i32 = sqlx::query_scalar(
        "SELECT COALESCE(MAX(display_order), -1) + 1 FROM problems WHERE user_id = $1",
    )
    .bind(user_id)
    .fetch_one(&mut *tx)
    .await?;

    let mut created = Vec::with_capacity(batch.problems.len());
    let mut appended_directives = String::new();

    for (offset, item) in batch.problems.into_iter().enumerate() {
        let new_id = Uuid::new_v4();
        let ptype = match item.problem_type.as_str() {
            "multiple_choice" => "multiple_choice",
            "short_answer" => "short_answer",
            "derivation" => "derivation",
            _ => "descriptive",
        };
        let diff = match item.difficulty.as_str() {
            "easy" => "easy",
            "hard" => "hard",
            _ => "medium",
        };

        let rec_reason = if output_lang == OutputLanguage::En {
            Some("AI-synthesized practice problem".to_string())
        } else {
            Some("AI 맞춤 생성 연습문제".to_string())
        };

        let row = sqlx::query(
            r#"
            INSERT INTO problems (
                id, user_id, origin, exam_scope_id, study_unit_id, parent_problem_id,
                display_order, problem_type, difficulty, prompt_markdown, choices_json,
                reference_solution_markdown, grading_rubric_markdown, concept_tags,
                is_recommended, recommendation_reason, in_problem_bank
            )
            VALUES ($1, $2, 'ai_generated', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, TRUE, $14, TRUE)
            RETURNING id, origin, textbook_id, exam_scope_id, study_unit_id, parent_problem_id,
                      display_order, problem_type, difficulty, prompt_markdown, choices_json,
                      reference_solution_markdown, grading_rubric_markdown, concept_tags,
                      is_recommended, recommendation_reason, in_problem_bank
            "#,
        )
        .bind(new_id)
        .bind(user_id)
        .bind(input.exam_scope_id)
        .bind(input.attach_to_study_unit_id)
        .bind(first_seed)
        .bind(next_order + offset as i32)
        .bind(ptype)
        .bind(diff)
        .bind(&item.prompt_markdown)
        .bind(serde_json::to_value(&item.choices)?)
        .bind(&item.reference_solution_markdown)
        .bind(&item.grading_rubric_markdown)
        .bind(serde_json::to_value(&item.concept_tags)?)
        .bind(&rec_reason)
        .fetch_one(&mut *tx)
        .await?;

        appended_directives.push_str(&format!("\n\n:::problem{{id=\"{new_id}\"}}\n:::"));
        created.push(map_problem_row(&row)?);
    }

    if let Some(unit_id) = input.attach_to_study_unit_id {
        if !appended_directives.is_empty() {
            sqlx::query(
                r#"
                UPDATE study_unit_revisions r
                SET content_markdown = r.content_markdown || $2
                FROM study_units u
                WHERE u.id = $1
                  AND r.study_unit_id = u.id
                  AND r.revision_number = u.active_revision_number
                "#,
            )
            .bind(unit_id)
            .bind(&appended_directives)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;

    Ok(created)
}
