-- Split full_name into first_name + last_name on users table.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS first_name TEXT,
  ADD COLUMN IF NOT EXISTS last_name  TEXT;

-- Backfill: take the first word as first_name, the rest as last_name.
UPDATE users
SET first_name = CASE
      WHEN full_name IS NULL OR TRIM(full_name) = '' THEN NULL
      WHEN POSITION(' ' IN TRIM(full_name)) = 0 THEN TRIM(full_name)
      ELSE LEFT(TRIM(full_name), POSITION(' ' IN TRIM(full_name)) - 1)
    END,
    last_name = CASE
      WHEN full_name IS NULL OR TRIM(full_name) = '' THEN NULL
      WHEN POSITION(' ' IN TRIM(full_name)) = 0 THEN NULL
      ELSE TRIM(SUBSTRING(TRIM(full_name) FROM POSITION(' ' IN TRIM(full_name)) + 1))
    END,
    updated_at = NOW()
WHERE full_name IS NOT NULL AND TRIM(full_name) <> '';

-- Drop the old column once backfill is confirmed.
ALTER TABLE users DROP COLUMN IF EXISTS full_name;
