use crate::agent_runtime::{AgentInvocation, AgentPromptInput, AgentRuntime, ImageAttachment};
use crate::db::get_user_settings;
use crate::exam_scopes::get_exam_scope;
use crate::scratchpad::{ScratchpadScope, get_or_create_scratchpad, patch_scratchpad_section};
use crate::skills::{OutputLanguage, PromptLanguageContract, compose_system_prompt, load_skill};
use crate::study::{create_study_chat_session, list_chat_sessions};
use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{PgPool, Row};
use std::path::Path;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct UploadedSolutionImage {
    pub filename: String,
    pub mime_type: String,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AttemptImageView {
    pub id: Uuid,
    pub display_order: i32,
    pub url_path: String,
    pub mime_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProblemAttemptView {
    pub id: Uuid,
    pub problem_id: Uuid,
    pub submitted_answer_markdown: String,
    pub transcribed_solution_markdown: String,
    pub score: f64,
    pub max_score: f64,
    pub verdict: String,
    pub feedback_markdown: String,
    pub weak_concepts: Vec<String>,
    pub chat_session_id: Uuid,
    pub feedback_message_id: Uuid,
    pub images: Vec<AttemptImageView>,
}

#[derive(Debug, Deserialize)]
struct GraderOutputPayload {
    transcribed_solution_markdown: String,
    verdict: String,
    score: f64,
    feedback_markdown: String,
    #[serde(default)]
    weak_concepts: Vec<String>,
}

fn grader_json_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "transcribed_solution_markdown": { "type": "string" },
            "verdict": {
                "type": "string",
                "enum": ["correct", "partially_correct", "incorrect"]
            },
            "score": { "type": "number" },
            "feedback_markdown": { "type": "string" },
            "weak_concepts": {
                "type": "array",
                "items": { "type": "string" }
            }
        },
        "required": ["transcribed_solution_markdown", "verdict", "score", "feedback_markdown", "weak_concepts"]
    })
}

pub async fn submit_problem_attempt_and_grade(
    pool: &PgPool,
    storage_dir: &Path,
    skills_dir: &Path,
    runtime: Arc<dyn AgentRuntime>,
    user_id: Uuid,
    problem_id: Uuid,
    submitted_answer_markdown: &str,
    images: Vec<UploadedSolutionImage>,
    target_chat_session_id: Option<Uuid>,
) -> anyhow::Result<ProblemAttemptView> {
    let prob_row = sqlx::query(
        r#"
        SELECT exam_scope_id, problem_type, prompt_markdown, choices_json,
               reference_solution_markdown, grading_rubric_markdown, concept_tags
        FROM problems
        WHERE id = $1
        "#,
    )
    .bind(problem_id)
    .fetch_one(pool)
    .await?;

    let exam_scope_id: Option<Uuid> = prob_row.try_get("exam_scope_id")?;
    let prompt_markdown: String = prob_row.try_get("prompt_markdown")?;
    let choices_json: Value = prob_row.try_get("choices_json")?;
    let ref_solution: String = prob_row.try_get("reference_solution_markdown")?;
    let rubric: String = prob_row.try_get("grading_rubric_markdown")?;
    let concept_tags: Value = prob_row.try_get("concept_tags")?;

    let (output_lang, preserve_en, resolved_scope_id) = if let Some(sid) = exam_scope_id {
        let scope = get_exam_scope(pool, sid).await?;
        (
            OutputLanguage::from_db(&scope.output_language),
            scope.preserve_english_terms,
            Some(sid),
        )
    } else {
        (OutputLanguage::Ko, true, None)
    };

    let chat_session_id = if let Some(explicit_chat) = target_chat_session_id {
        explicit_chat
    } else if let Some(sid) = resolved_scope_id {
        let existing = list_chat_sessions(pool, sid, Some("study")).await?;
        if let Some(first) = existing.first() {
            first.id
        } else {
            create_study_chat_session(pool, user_id, sid, "AI Grading & Tutor")
                .await?
                .id
        }
    } else {
        let fallback_scope = sqlx::query_scalar::<_, Uuid>(
            "SELECT id FROM exam_scopes WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1",
        )
        .bind(user_id)
        .fetch_optional(pool)
        .await?;
        if let Some(sid) = fallback_scope {
            create_study_chat_session(pool, user_id, sid, "Problem Bank Grading")
                .await?
                .id
        } else {
            let sid = Uuid::new_v4();
            sqlx::query(
                "INSERT INTO exam_scopes (id, user_id, title, output_language, onboarding_completed, generation_status) VALUES ($1, $2, 'Problem Bank Practice', 'ko', TRUE, 'ready')",
            )
            .bind(sid)
            .bind(user_id)
            .execute(pool)
            .await?;
            create_study_chat_session(pool, user_id, sid, "Problem Bank Grading")
                .await?
                .id
        }
    };

    let attempt_id = Uuid::new_v4();
    let attempt_dir = storage_dir.join("attempts").join(attempt_id.to_string());
    if !images.is_empty() {
        tokio::fs::create_dir_all(&attempt_dir).await?;
    }

    let mut saved_images: Vec<(Uuid, i32, String, String, String)> =
        Vec::with_capacity(images.len());
    let mut attachments: Vec<ImageAttachment> = Vec::with_capacity(images.len());

    for (idx, img) in images.iter().enumerate() {
        let img_id = Uuid::new_v4();
        let ext = Path::new(&img.filename)
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or("png");
        let stored_filename = format!("page_{:02}_{}.{}", idx + 1, img_id, ext);
        let full_path = attempt_dir.join(&stored_filename);
        tokio::fs::write(&full_path, &img.bytes).await?;

        let url_path = format!("/api/storage/attempts/{attempt_id}/{stored_filename}");
        saved_images.push((
            img_id,
            idx as i32,
            full_path.to_string_lossy().to_string(),
            url_path,
            img.mime_type.clone(),
        ));

        attachments.push(ImageAttachment {
            media_type: img.mime_type.clone(),
            base64_data: base64::engine::general_purpose::STANDARD.encode(&img.bytes),
        });
    }

    let grader_skill = load_skill(skills_dir, "solution-grader")?;
    let user_pad = get_or_create_scratchpad(pool, user_id, ScratchpadScope::User, None).await?;
    let exam_pad = if let Some(sid) = resolved_scope_id {
        Some(get_or_create_scratchpad(pool, user_id, ScratchpadScope::ExamScope, Some(sid)).await?)
    } else {
        None
    };

    let system_prompt = compose_system_prompt(
        "You are an exacting yet supportive academic solution grader. Inspect every uploaded solution photo in order alongside the student's typed answer.",
        &[grader_skill],
        &PromptLanguageContract {
            output_language: output_lang,
            preserve_english_terms: preserve_en,
        },
        Some(&user_pad.content_markdown),
        exam_pad.as_ref().map(|p| p.content_markdown.as_str()),
    );

    let prompt_text = format!(
        "Grade this student's submission.\n\n## Problem Statement\n{prompt_markdown}\nChoices: {choices_json}\nConcept Tags: {concept_tags}\n\n## Reference Solution\n{ref_solution}\n\n## Grading Rubric\n{rubric}\n\n## Student Typed Input\n{}\n\nUploaded Handwritten Photos Count: {}",
        if submitted_answer_markdown.trim().is_empty() {
            "(No typed answer; see attached handwritten photos)"
        } else {
            submitted_answer_markdown.trim()
        },
        attachments.len()
    );

    let user_settings = get_user_settings(pool, user_id).await.ok();
    let main_model = user_settings
        .as_ref()
        .map(|s| s.main_model.as_str())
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
                images: attachments,
            },
            json_schema: Some(grader_json_schema()),
            mcp_server_url: None,
            model: main_model,
            effort: None,
            autocompact_tokens: autocompact,
        })
        .await?;

    let graded: GraderOutputPayload = if let Some(val) = completion.structured_output {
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

    let normalized_verdict = match graded.verdict.as_str() {
        "correct" => "correct",
        "partially_correct" => "partially_correct",
        _ => "incorrect",
    };

    let user_submission_summary = if output_lang == OutputLanguage::En {
        format!(
            "**Submitted Solution** ({} photo(s))\n\n{}",
            saved_images.len(),
            submitted_answer_markdown.trim()
        )
    } else {
        format!(
            "**답안 제출** (풀이 사진 {}장 첨부)\n\n{}",
            saved_images.len(),
            submitted_answer_markdown.trim()
        )
    };

    let feedback_message_id = Uuid::new_v4();
    let mut tx = pool.begin().await?;

    sqlx::query(
        r#"
        INSERT INTO chat_messages (id, chat_session_id, role, content_markdown, related_problem_id)
        VALUES ($1, $2, 'user', $3, $4)
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(chat_session_id)
    .bind(&user_submission_summary)
    .bind(problem_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO chat_messages (id, chat_session_id, role, content_markdown, related_problem_id)
        VALUES ($1, $2, 'assistant', $3, $4)
        "#,
    )
    .bind(feedback_message_id)
    .bind(chat_session_id)
    .bind(&graded.feedback_markdown)
    .bind(problem_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        r#"
        INSERT INTO problem_attempts (
            id, problem_id, user_id, submitted_answer_markdown, transcribed_solution_markdown,
            score, max_score, verdict, feedback_markdown, weak_concepts_json,
            chat_session_id, feedback_message_id
        )
        VALUES ($1, $2, $3, $4, $5, $6, 100.00, $7, $8, $9, $10, $11)
        "#,
    )
    .bind(attempt_id)
    .bind(problem_id)
    .bind(user_id)
    .bind(submitted_answer_markdown.trim())
    .bind(&graded.transcribed_solution_markdown)
    .bind(graded.score)
    .bind(normalized_verdict)
    .bind(&graded.feedback_markdown)
    .bind(serde_json::to_value(&graded.weak_concepts)?)
    .bind(chat_session_id)
    .bind(feedback_message_id)
    .execute(&mut *tx)
    .await?;

    let mut image_views = Vec::with_capacity(saved_images.len());
    for (img_id, order, disk_path, url_path, mime) in saved_images {
        sqlx::query(
            r#"
            INSERT INTO problem_attempt_images (id, attempt_id, display_order, file_path, mime_type)
            VALUES ($1, $2, $3, $4, $5)
            "#,
        )
        .bind(img_id)
        .bind(attempt_id)
        .bind(order)
        .bind(&disk_path)
        .bind(&mime)
        .execute(&mut *tx)
        .await?;

        image_views.push(AttemptImageView {
            id: img_id,
            display_order: order,
            url_path,
            mime_type: mime,
        });
    }

    if let Some(sid) = resolved_scope_id {
        for weak_tag in &graded.weak_concepts {
            let reason = if output_lang == OutputLanguage::En {
                format!("Recommended to reinforce weak concept: {weak_tag}")
            } else {
                format!("오답 취약 개념 보강 추천: {weak_tag}")
            };

            sqlx::query(
                r#"
                UPDATE problems p
                SET is_recommended = TRUE,
                    recommendation_reason = $3,
                    updated_at = NOW()
                WHERE p.exam_scope_id = $1
                  AND p.id <> $4
                  AND p.is_recommended = FALSE
                  AND EXISTS (
                      SELECT 1
                      FROM jsonb_array_elements_text(p.concept_tags) AS elem(val)
                      WHERE LOWER(elem.val) LIKE '%' || LOWER($2) || '%'
                  )
                "#,
            )
            .bind(sid)
            .bind(weak_tag)
            .bind(&reason)
            .bind(problem_id)
            .execute(&mut *tx)
            .await?;
        }
    }

    tx.commit().await?;

    if !graded.weak_concepts.is_empty() {
        if let Some(sid) = resolved_scope_id {
            let existing =
                get_or_create_scratchpad(pool, user_id, ScratchpadScope::ExamScope, Some(sid))
                    .await?;
            let bullets: String = graded
                .weak_concepts
                .iter()
                .map(|c| format!("- {c}"))
                .collect::<Vec<_>>()
                .join("\n");
            let combined = format!("{}\n{}", existing.content_markdown, bullets);
            let _ = patch_scratchpad_section(
                pool,
                user_id,
                ScratchpadScope::ExamScope,
                Some(sid),
                "Weak Concepts",
                &bullets,
            )
            .await;
            let _ = combined;
        }
    }

    Ok(ProblemAttemptView {
        id: attempt_id,
        problem_id,
        submitted_answer_markdown: submitted_answer_markdown.trim().to_string(),
        transcribed_solution_markdown: graded.transcribed_solution_markdown,
        score: graded.score,
        max_score: 100.0,
        verdict: normalized_verdict.to_string(),
        feedback_markdown: graded.feedback_markdown,
        weak_concepts: graded.weak_concepts,
        chat_session_id,
        feedback_message_id,
        images: image_views,
    })
}

pub async fn list_problem_attempts(
    pool: &PgPool,
    problem_id: Uuid,
) -> anyhow::Result<Vec<ProblemAttemptView>> {
    let rows = sqlx::query(
        r#"
        SELECT id, problem_id, submitted_answer_markdown, transcribed_solution_markdown,
               CAST(COALESCE(score, 0) AS DOUBLE PRECISION) AS score_f64,
               CAST(max_score AS DOUBLE PRECISION) AS max_score_f64,
               verdict, feedback_markdown, weak_concepts_json,
               chat_session_id, feedback_message_id
        FROM problem_attempts
        WHERE problem_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(problem_id)
    .fetch_all(pool)
    .await?;

    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let attempt_id: Uuid = row.try_get("id")?;
        let img_rows = sqlx::query(
            "SELECT id, display_order, file_path, mime_type FROM problem_attempt_images WHERE attempt_id = $1 ORDER BY display_order ASC",
        )
        .bind(attempt_id)
        .fetch_all(pool)
        .await?;

        let mut images = Vec::with_capacity(img_rows.len());
        for ir in img_rows {
            let disk_path: String = ir.try_get("file_path")?;
            let filename = Path::new(&disk_path)
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_default();
            images.push(AttemptImageView {
                id: ir.try_get("id")?,
                display_order: ir.try_get("display_order")?,
                url_path: format!("/api/storage/attempts/{attempt_id}/{filename}"),
                mime_type: ir.try_get("mime_type")?,
            });
        }

        let weak_val: Value = row.try_get("weak_concepts_json")?;
        let weak_concepts: Vec<String> = serde_json::from_value(weak_val).unwrap_or_default();

        out.push(ProblemAttemptView {
            id: attempt_id,
            problem_id: row.try_get("problem_id")?,
            submitted_answer_markdown: row.try_get("submitted_answer_markdown")?,
            transcribed_solution_markdown: row.try_get("transcribed_solution_markdown")?,
            score: row.try_get("score_f64")?,
            max_score: row.try_get("max_score_f64")?,
            verdict: row.try_get("verdict")?,
            feedback_markdown: row.try_get("feedback_markdown")?,
            weak_concepts,
            chat_session_id: row
                .try_get::<Option<Uuid>, _>("chat_session_id")?
                .unwrap_or_else(Uuid::nil),
            feedback_message_id: row
                .try_get::<Option<Uuid>, _>("feedback_message_id")?
                .unwrap_or_else(Uuid::nil),
            images,
        });
    }

    Ok(out)
}
