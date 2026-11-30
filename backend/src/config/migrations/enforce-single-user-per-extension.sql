-- Enforce a single assigned user per extension.
-- Keeps the preferred row if duplicates somehow exist:
-- 1) primary assignment first
-- 2) earliest created row
-- 3) lowest user_id for deterministic tie-breaking

WITH ranked AS (
  SELECT
    ctid,
    ROW_NUMBER() OVER (
      PARTITION BY extension_id
      ORDER BY is_primary DESC, created_at ASC, user_id ASC
    ) AS rn
  FROM user_extensions
),
dedupe AS (
  DELETE FROM user_extensions ue
  USING ranked r
  WHERE ue.ctid = r.ctid
    AND r.rn > 1
)
UPDATE user_extensions
SET is_primary = true,
    updated_at = NOW()
WHERE is_primary IS DISTINCT FROM true;

CREATE UNIQUE INDEX IF NOT EXISTS idx_user_extensions_one_user_per_extension
  ON user_extensions(extension_id);
