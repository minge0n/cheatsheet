ALTER TABLE users
    ADD COLUMN IF NOT EXISTS extraction_concurrency INTEGER NOT NULL DEFAULT 6
        CHECK (extraction_concurrency BETWEEN 1 AND 16),
    ADD COLUMN IF NOT EXISTS pages_per_chunk INTEGER NOT NULL DEFAULT 8
        CHECK (pages_per_chunk BETWEEN 1 AND 30),
    ADD COLUMN IF NOT EXISTS extraction_model TEXT NOT NULL DEFAULT 'sonnet'
        CHECK (extraction_model IN ('default', 'sonnet', 'opus', 'haiku')),
    ADD COLUMN IF NOT EXISTS tutor_model TEXT NOT NULL DEFAULT 'default'
        CHECK (tutor_model IN ('default', 'sonnet', 'opus', 'haiku')),
    ADD COLUMN IF NOT EXISTS default_output_language TEXT NOT NULL DEFAULT 'ko'
        CHECK (default_output_language IN ('ko', 'en')),
    ADD COLUMN IF NOT EXISTS default_preserve_english_terms BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS textbook_chunk_results (
    textbook_id UUID NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    start_page INTEGER,
    end_page INTEGER,
    payload_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (textbook_id, chunk_index)
);
