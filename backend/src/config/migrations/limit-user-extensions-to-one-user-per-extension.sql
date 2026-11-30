-- Enforce one assigned user per extension.
-- A user may still have multiple extensions.

BEGIN;

WITH ranked AS (
  SELECT
    user_id,
    extension_id,
    ROW_NUMBER() OVER (
      PARTITION BY extension_id
      ORDER BY is_primary DESC, updated_at DESC NULLS LAST, created_at DESC NULLS LAST, user_id ASC
    ) AS rn
  FROM user_extensions
),
deduped AS (
  DELETE FROM user_extensions ue
  USING ranked r
  WHERE ue.user_id = r.user_id
    AND ue.extension_id = r.extension_id
    AND r.rn > 1
  RETURNING ue.extension_id
)
UPDATE user_extensions
SET is_primary = true,
    updated_at = NOW()
WHERE is_primary <> true
   OR extension_id IN (SELECT extension_id FROM deduped);

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_extensions_one_user_per_extension
  ON user_extensions(extension_id);

COMMIT;
