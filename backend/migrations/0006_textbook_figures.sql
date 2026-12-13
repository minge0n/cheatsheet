CREATE TABLE IF NOT EXISTS textbook_figures (
    id UUID PRIMARY KEY,
    textbook_id UUID NOT NULL REFERENCES textbooks(id) ON DELETE CASCADE,
    section_id UUID REFERENCES textbook_sections(id) ON DELETE SET NULL,
    problem_id UUID REFERENCES problems(id) ON DELETE SET NULL,
    page_number INTEGER NOT NULL,
    figure_key TEXT NOT NULL DEFAULT '',
    figure_label TEXT NOT NULL DEFAULT '',
    caption_markdown TEXT NOT NULL DEFAULT '',
    bbox_json JSONB NOT NULL DEFAULT '[0,0,1000,1000]'::jsonb,
    image_path TEXT NOT NULL,
    url_path TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_textbook_figures_textbook
    ON textbook_figures(textbook_id, page_number);
