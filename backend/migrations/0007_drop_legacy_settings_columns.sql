ALTER TABLE users
    DROP COLUMN IF EXISTS pages_per_chunk,
    DROP COLUMN IF EXISTS extraction_model,
    DROP COLUMN IF EXISTS tutor_model;
