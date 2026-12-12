CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    ui_locale TEXT NOT NULL DEFAULT 'ko' CHECK (ui_locale IN ('ko', 'en')),
    theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS textbooks (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    source_filename TEXT NOT NULL,
    source_format TEXT NOT NULL CHECK (source_format IN ('pdf', 'markdown', 'text')),
    file_path TEXT NOT NULL,
    extracted_markdown_path TEXT,
    extraction_status TEXT NOT NULL DEFAULT 'pending' CHECK (extraction_status IN ('pending', 'processing', 'completed', 'failed')),
    total_chunks INTEGER NOT NULL DEFAULT 0,
    completed_chunks INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS textbook_sections (
    id UUID PRIMARY KEY,
    textbook_id UUID NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
    section_index INTEGER NOT NULL,
    chapter_label TEXT NOT NULL,
    title TEXT NOT NULL,
    start_page INTEGER,
    end_page INTEGER,
    content_markdown TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (textbook_id, section_index)
);

CREATE TABLE IF NOT EXISTS exam_scopes (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    output_language TEXT NOT NULL DEFAULT 'ko' CHECK (output_language IN ('ko', 'en')),
    preserve_english_terms BOOLEAN NOT NULL DEFAULT TRUE,
    onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
    generation_status TEXT NOT NULL DEFAULT 'draft' CHECK (generation_status IN ('draft', 'onboarding', 'generating', 'ready', 'failed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exam_scope_sources (
    id UUID PRIMARY KEY,
    exam_scope_id UUID NOT NULL REFERENCES exam_scopes(id) ON DELETE CASCADE,
    textbook_id UUID NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
    section_id UUID REFERENCES textbook_sections(id) ON DELETE SET NULL,
    start_page INTEGER,
    end_page INTEGER,
    note TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memory_scratchpads (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope_type TEXT NOT NULL CHECK (scope_type IN ('user', 'exam_scope')),
    exam_scope_id UUID REFERENCES exam_scopes(id) ON DELETE CASCADE,
    content_markdown TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT memory_scratchpads_scope_check CHECK (
        (scope_type = 'user' AND exam_scope_id IS NULL) OR
        (scope_type = 'exam_scope' AND exam_scope_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_scratchpads_user_global
    ON memory_scratchpads (user_id)
    WHERE scope_type = 'user';

CREATE UNIQUE INDEX IF NOT EXISTS idx_memory_scratchpads_exam_scope
    ON memory_scratchpads (exam_scope_id)
    WHERE scope_type = 'exam_scope';

CREATE TABLE IF NOT EXISTS study_units (
    id UUID PRIMARY KEY,
    exam_scope_id UUID NOT NULL REFERENCES exam_scopes(id) ON DELETE CASCADE,
    unit_index INTEGER NOT NULL,
    title TEXT NOT NULL,
    active_revision_number INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (exam_scope_id, unit_index)
);

CREATE TABLE IF NOT EXISTS study_unit_revisions (
    id UUID PRIMARY KEY,
    study_unit_id UUID NOT NULL REFERENCES study_units(id) ON DELETE CASCADE,
    revision_number INTEGER NOT NULL,
    change_summary TEXT NOT NULL,
    content_markdown TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (study_unit_id, revision_number)
);

CREATE TABLE IF NOT EXISTS problems (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    origin TEXT NOT NULL CHECK (origin IN ('textbook_extracted', 'ai_generated')),
    textbook_id UUID REFERENCES textbooks(id) ON DELETE SET NULL,
    textbook_section_id UUID REFERENCES textbook_sections(id) ON DELETE SET NULL,
    exam_scope_id UUID REFERENCES exam_scopes(id) ON DELETE SET NULL,
    study_unit_id UUID REFERENCES study_units(id) ON DELETE SET NULL,
    parent_problem_id UUID REFERENCES problems(id) ON DELETE SET NULL,
    display_order INTEGER NOT NULL DEFAULT 0,
    problem_type TEXT NOT NULL CHECK (problem_type IN ('multiple_choice', 'short_answer', 'descriptive', 'derivation')),
    difficulty TEXT NOT NULL DEFAULT 'medium' CHECK (difficulty IN ('easy', 'medium', 'hard')),
    prompt_markdown TEXT NOT NULL,
    choices_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    reference_solution_markdown TEXT NOT NULL DEFAULT '',
    grading_rubric_markdown TEXT NOT NULL DEFAULT '',
    concept_tags JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_recommended BOOLEAN NOT NULL DEFAULT FALSE,
    recommendation_reason TEXT,
    in_problem_bank BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_sessions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    exam_scope_id UUID NOT NULL REFERENCES exam_scopes(id) ON DELETE CASCADE,
    session_kind TEXT NOT NULL CHECK (session_kind IN ('onboarding', 'study')),
    title TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id UUID PRIMARY KEY,
    chat_session_id UUID NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content_markdown TEXT NOT NULL,
    selection_context_json JSONB,
    interactive_ui_json JSONB,
    related_problem_id UUID REFERENCES problems(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS problem_attempts (
    id UUID PRIMARY KEY,
    problem_id UUID NOT NULL REFERENCES problems(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    submitted_answer_markdown TEXT NOT NULL DEFAULT '',
    transcribed_solution_markdown TEXT NOT NULL DEFAULT '',
    score NUMERIC(5, 2),
    max_score NUMERIC(5, 2) NOT NULL DEFAULT 100.00,
    verdict TEXT NOT NULL DEFAULT 'pending' CHECK (verdict IN ('pending', 'correct', 'partially_correct', 'incorrect')),
    feedback_markdown TEXT NOT NULL DEFAULT '',
    weak_concepts_json JSONB NOT NULL DEFAULT '[]'::jsonb,
    chat_session_id UUID REFERENCES chat_sessions(id) ON DELETE SET NULL,
    feedback_message_id UUID REFERENCES chat_messages(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS problem_attempt_images (
    id UUID PRIMARY KEY,
    attempt_id UUID NOT NULL REFERENCES problem_attempts(id) ON DELETE CASCADE,
    display_order INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (attempt_id, display_order)
);
