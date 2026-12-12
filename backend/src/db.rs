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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UserSettings {
    pub ui_locale: String,
    pub theme: String,
    pub default_output_language: String,
    pub default_preserve_english_terms: bool,
    pub extraction_concurrency: i32,
    pub pages_per_chunk: i32,
    pub extraction_model: String,
    pub tutor_model: String,
}

pub async fn get_user_settings(pool: &PgPool, user_id: Uuid) -> anyhow::Result<UserSettings> {
    let row = sqlx::query(
        r#"
        SELECT ui_locale, theme, default_output_language, default_preserve_english_terms,
               extraction_concurrency, pages_per_chunk, extraction_model, tutor_model
        FROM users
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    Ok(UserSettings {
        ui_locale: row.try_get("ui_locale")?,
        theme: row.try_get("theme")?,
        default_output_language: row.try_get("default_output_language")?,
        default_preserve_english_terms: row.try_get("default_preserve_english_terms")?,
        extraction_concurrency: row.try_get("extraction_concurrency")?,
        pages_per_chunk: row.try_get("pages_per_chunk")?,
        extraction_model: row.try_get("extraction_model")?,
        tutor_model: row.try_get("tutor_model")?,
    })
}

fn validate_model_choice(raw: &str) -> anyhow::Result<&str> {
    match raw {
        "default" | "sonnet" | "opus" | "haiku" => Ok(raw),
        other => anyhow::bail!("unsupported model setting: {other}"),
    }
}

pub async fn update_user_settings(
    pool: &PgPool,
    user_id: Uuid,
    settings: &UserSettings,
) -> anyhow::Result<UserSettings> {
    if settings.ui_locale != "ko" && settings.ui_locale != "en" {
        anyhow::bail!("unsupported ui_locale: {}", settings.ui_locale);
    }
    if settings.default_output_language != "ko" && settings.default_output_language != "en" {
        anyhow::bail!(
            "unsupported default_output_language: {}",
            settings.default_output_language
        );
    }
    if settings.theme != "light" && settings.theme != "dark" && settings.theme != "system" {
        anyhow::bail!("unsupported theme: {}", settings.theme);
    }
    let concurrency = settings.extraction_concurrency.clamp(1, 16);
    let pages_per_chunk = settings.pages_per_chunk.clamp(1, 30);
    let extraction_model = validate_model_choice(settings.extraction_model.trim())?;
    let tutor_model = validate_model_choice(settings.tutor_model.trim())?;

    sqlx::query(
        r#"
        UPDATE users
        SET ui_locale = $2,
            theme = $3,
            default_output_language = $4,
            default_preserve_english_terms = $5,
            extraction_concurrency = $6,
            pages_per_chunk = $7,
            extraction_model = $8,
            tutor_model = $9,
            updated_at = NOW()
        WHERE id = $1
        "#,
    )
    .bind(user_id)
    .bind(&settings.ui_locale)
    .bind(&settings.theme)
    .bind(&settings.default_output_language)
    .bind(settings.default_preserve_english_terms)
    .bind(concurrency)
    .bind(pages_per_chunk)
    .bind(extraction_model)
    .bind(tutor_model)
    .execute(pool)
    .await?;

    get_user_settings(pool, user_id).await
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
