ALTER TABLE textbook_sections
    ADD COLUMN IF NOT EXISTS depth INTEGER NOT NULL DEFAULT 1
        CHECK (depth BETWEEN 0 AND 4),
    ADD COLUMN IF NOT EXISTS parent_section_id UUID REFERENCES textbook_sections(id) ON DELETE CASCADE,
    ADD COLUMN IF NOT EXISTS section_kind TEXT NOT NULL DEFAULT 'content'
        CHECK (section_kind IN ('content', 'front_matter', 'part', 'appendix', 'answer_key'));
