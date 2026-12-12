ALTER TABLE users
    ADD COLUMN IF NOT EXISTS main_model TEXT NOT NULL DEFAULT 'opus'
        CHECK (main_model IN ('default', 'opus', 'sonnet', 'haiku')),
    ADD COLUMN IF NOT EXISTS subagent_model TEXT NOT NULL DEFAULT 'sonnet'
        CHECK (subagent_model IN ('default', 'opus', 'sonnet', 'haiku')),
    ADD COLUMN IF NOT EXISTS context_window_tokens INTEGER NOT NULL DEFAULT 800000
        CHECK (context_window_tokens BETWEEN 100000 AND 1000000);

ALTER TABLE textbook_sections
    ADD COLUMN IF NOT EXISTS raw_slice_pdf_path TEXT;
