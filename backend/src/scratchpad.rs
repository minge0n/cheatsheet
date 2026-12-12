use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScratchpadScope {
    User,
    ExamScope,
}

impl ScratchpadScope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::User => "user",
            Self::ExamScope => "exam_scope",
        }
    }

    pub fn from_db(raw: &str) -> Result<Self, ScratchpadError> {
        match raw {
            "user" => Ok(Self::User),
            "exam_scope" => Ok(Self::ExamScope),
            other => Err(ScratchpadError::InvalidInput(format!(
                "unknown scratchpad scope: {other}"
            ))),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ScratchpadDocument {
    pub id: Uuid,
    pub user_id: Uuid,
    pub scope_type: ScratchpadScope,
    pub exam_scope_id: Option<Uuid>,
    pub content_markdown: String,
    pub version: i32,
}

#[derive(Debug, thiserror::Error)]
pub enum ScratchpadError {
    #[error("version conflict: expected {expected}, actual {actual}")]
    VersionConflict { expected: i32, actual: i32 },
    #[error("database error: {0}")]
    Database(#[from] sqlx::Error),
    #[error("{0}")]
    InvalidInput(String),
}

fn map_row(row: &sqlx::postgres::PgRow) -> Result<ScratchpadDocument, ScratchpadError> {
    let raw_scope: String = row.try_get("scope_type")?;
    Ok(ScratchpadDocument {
        id: row.try_get("id")?,
        user_id: row.try_get("user_id")?,
        scope_type: ScratchpadScope::from_db(&raw_scope)?,
        exam_scope_id: row.try_get("exam_scope_id")?,
        content_markdown: row.try_get("content_markdown")?,
        version: row.try_get("version")?,
    })
}

pub async fn get_or_create_scratchpad(
    pool: &PgPool,
    user_id: Uuid,
    scope: ScratchpadScope,
    exam_scope_id: Option<Uuid>,
) -> Result<ScratchpadDocument, ScratchpadError> {
    match scope {
        ScratchpadScope::User => {
            sqlx::query(
                r#"
                INSERT INTO memory_scratchpads (id, user_id, scope_type, exam_scope_id, content_markdown)
                VALUES ($1, $2, 'user', NULL, $3)
                ON CONFLICT (user_id) WHERE scope_type = 'user' DO NOTHING
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(user_id)
            .bind("# Learner Profile\n\n## Preferences\n- None yet.\n\n## Recurring Gaps\n- None yet.\n")
            .execute(pool)
            .await?;

            let row = sqlx::query(
                r#"
                SELECT id, user_id, scope_type, exam_scope_id, content_markdown, version
                FROM memory_scratchpads
                WHERE user_id = $1 AND scope_type = 'user'
                "#,
            )
            .bind(user_id)
            .fetch_one(pool)
            .await?;

            map_row(&row)
        }
        ScratchpadScope::ExamScope => {
            let scope_id = exam_scope_id.ok_or_else(|| {
                ScratchpadError::InvalidInput(
                    "exam_scope_id required for exam_scope scratchpad".to_string(),
                )
            })?;

            sqlx::query(
                r#"
                INSERT INTO memory_scratchpads (id, user_id, scope_type, exam_scope_id, content_markdown)
                VALUES ($1, $2, 'exam_scope', $3, $4)
                ON CONFLICT (exam_scope_id) WHERE scope_type = 'exam_scope' DO NOTHING
                "#,
            )
            .bind(Uuid::new_v4())
            .bind(user_id)
            .bind(scope_id)
            .bind("# Exam Scope Memory\n\n## Diagnostic Baseline\n- Pending onboarding.\n\n## Weak Concepts\n- None recorded yet.\n\n## Study Priorities\n- Cover core syllabus concepts and problems.\n")
            .execute(pool)
            .await?;

            let row = sqlx::query(
                r#"
                SELECT id, user_id, scope_type, exam_scope_id, content_markdown, version
                FROM memory_scratchpads
                WHERE exam_scope_id = $1 AND scope_type = 'exam_scope'
                "#,
            )
            .bind(scope_id)
            .fetch_one(pool)
            .await?;

            map_row(&row)
        }
    }
}

pub async fn replace_scratchpad(
    pool: &PgPool,
    scratchpad_id: Uuid,
    expected_version: i32,
    new_markdown: &str,
) -> Result<ScratchpadDocument, ScratchpadError> {
    let maybe_row = sqlx::query(
        r#"
        UPDATE memory_scratchpads
        SET content_markdown = $1, version = version + 1, updated_at = NOW()
        WHERE id = $2 AND version = $3
        RETURNING id, user_id, scope_type, exam_scope_id, content_markdown, version
        "#,
    )
    .bind(new_markdown)
    .bind(scratchpad_id)
    .bind(expected_version)
    .fetch_optional(pool)
    .await?;

    if let Some(row) = maybe_row {
        return map_row(&row);
    }

    let actual: i32 = sqlx::query_scalar("SELECT version FROM memory_scratchpads WHERE id = $1")
        .bind(scratchpad_id)
        .fetch_one(pool)
        .await?;

    Err(ScratchpadError::VersionConflict {
        expected: expected_version,
        actual,
    })
}

pub fn upsert_markdown_section(doc: &str, section_heading: &str, section_body: &str) -> String {
    let clean_heading = section_heading.trim().trim_start_matches('#').trim();
    let target_header = format!("## {clean_heading}");

    let lines: Vec<&str> = doc.lines().collect();
    let mut start_idx = None;
    let mut end_idx = lines.len();

    for (idx, line) in lines.iter().enumerate() {
        let trimmed = line.trim();
        if let Some(rest) = trimmed.strip_prefix("## ") {
            if start_idx.is_none() {
                if rest.trim().eq_ignore_ascii_case(clean_heading) {
                    start_idx = Some(idx);
                }
            } else {
                end_idx = idx;
                break;
            }
        }
    }

    let replacement_block = format!("{target_header}\n{}", section_body.trim());

    if let Some(s_idx) = start_idx {
        let mut out = Vec::new();
        if s_idx > 0 {
            out.push(lines[..s_idx].join("\n"));
        }
        out.push(replacement_block);
        if end_idx < lines.len() {
            out.push(format!("\n{}", lines[end_idx..].join("\n")));
        }
        let mut joined = out.join("\n");
        if !joined.ends_with('\n') {
            joined.push('\n');
        }
        return joined;
    }

    let mut base = doc.trim_end().to_string();
    if !base.is_empty() {
        base.push_str("\n\n");
    }
    base.push_str(&replacement_block);
    base.push('\n');
    base
}

pub async fn patch_scratchpad_section(
    pool: &PgPool,
    user_id: Uuid,
    scope: ScratchpadScope,
    exam_scope_id: Option<Uuid>,
    section_heading: &str,
    section_body: &str,
) -> Result<ScratchpadDocument, ScratchpadError> {
    for _ in 0..4 {
        let current = get_or_create_scratchpad(pool, user_id, scope, exam_scope_id).await?;
        let merged =
            upsert_markdown_section(&current.content_markdown, section_heading, section_body);
        match replace_scratchpad(pool, current.id, current.version, &merged).await {
            Ok(updated) => return Ok(updated),
            Err(ScratchpadError::VersionConflict { .. }) => continue,
            Err(other) => return Err(other),
        }
    }

    let latest = get_or_create_scratchpad(pool, user_id, scope, exam_scope_id).await?;
    Err(ScratchpadError::VersionConflict {
        expected: latest.version - 1,
        actual: latest.version,
    })
}
