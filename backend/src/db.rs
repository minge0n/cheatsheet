use anyhow::Context;
use serde::{Deserialize, Serialize};
use sqlx::postgres::PgPoolOptions;
use sqlx::{PgPool, Row};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserProfile {
    pub id: Uuid,
    pub handle: String,
    pub display_name: String,
    pub ui_locale: String,
    pub theme: String,
}

pub async fn init_db(database_url: &str) -> anyhow::Result<PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(12)
        .connect(database_url)
        .await
        .context("failed to connect to PostgreSQL")?;

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .context("failed to apply database migrations")?;

    Ok(pool)
}

pub async fn ensure_default_user(pool: &PgPool) -> anyhow::Result<UserProfile> {
    let candidate_id = Uuid::new_v4();
    sqlx::query(
        r#"
        INSERT INTO users (id, handle, display_name, ui_locale, theme)
        VALUES ($1, 'default', 'Local Student', 'ko', 'system')
        ON CONFLICT (handle) DO NOTHING
        "#,
    )
    .bind(candidate_id)
    .execute(pool)
    .await?;

    let row = sqlx::query(
        r#"
        SELECT id, handle, display_name, ui_locale, theme
        FROM users
        WHERE handle = 'default'
        "#,
    )
    .fetch_one(pool)
    .await?;

    let profile = UserProfile {
        id: row.try_get("id")?,
        handle: row.try_get("handle")?,
        display_name: row.try_get("display_name")?,
        ui_locale: row.try_get("ui_locale")?,
        theme: row.try_get("theme")?,
    };

    sqlx::query(
        r#"
        INSERT INTO memory_scratchpads (id, user_id, scope_type, exam_scope_id, content_markdown)
        VALUES ($1, $2, 'user', NULL, $3)
        ON CONFLICT (user_id) WHERE scope_type = 'user' DO NOTHING
        "#,
    )
    .bind(Uuid::new_v4())
    .bind(profile.id)
    .bind("# Learner Profile\n\n## Preferences\n- Not recorded yet.\n\n## Recurring Strengths & Gaps\n- Not recorded yet.\n")
    .execute(pool)
    .await?;

    Ok(profile)
}

pub async fn update_user_preferences(
    pool: &PgPool,
    user_id: Uuid,
    ui_locale: &str,
    theme: &str,
) -> anyhow::Result<UserProfile> {
    if ui_locale != "ko" && ui_locale != "en" {
        anyhow::bail!("unsupported ui_locale: {ui_locale}");
    }
    if theme != "light" && theme != "dark" && theme != "system" {
        anyhow::bail!("unsupported theme: {theme}");
    }

    let row = sqlx::query(
        r#"
        UPDATE users
        SET ui_locale = $2, theme = $3, updated_at = NOW()
        WHERE id = $1
        RETURNING id, handle, display_name, ui_locale, theme
        "#,
    )
    .bind(user_id)
    .bind(ui_locale)
    .bind(theme)
    .fetch_one(pool)
    .await?;

    Ok(UserProfile {
        id: row.try_get("id")?,
        handle: row.try_get("handle")?,
        display_name: row.try_get("display_name")?,
        ui_locale: row.try_get("ui_locale")?,
        theme: row.try_get("theme")?,
    })
}
