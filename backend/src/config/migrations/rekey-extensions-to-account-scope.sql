-- Phase 2: Re-key extensions from user-scoped to account-scoped
-- Changes UNIQUE(user_id, ext_number) → UNIQUE(account_id, ext_number)
-- Creates user_extensions assignment table
-- Updates device_extensions FK to use extension_id instead of (user_id, ext_number)

BEGIN;

-- Step 1: Ensure every extension has an account_id
UPDATE extensions e
SET account_id = u.account_id, site_id = COALESCE(e.site_id, u.site_id)
FROM users u
WHERE e.user_id = u.id AND e.account_id IS NULL AND u.account_id IS NOT NULL;

-- Step 2: Create the user_extensions assignment table
CREATE TABLE IF NOT EXISTS user_extensions (
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  extension_id UUID NOT NULL REFERENCES extensions(id) ON DELETE CASCADE,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, extension_id)
);

CREATE INDEX IF NOT EXISTS idx_user_extensions_extension ON user_extensions(extension_id);
CREATE INDEX IF NOT EXISTS idx_user_extensions_user ON user_extensions(user_id);

-- Step 3: Backfill user_extensions from current extensions.user_id
INSERT INTO user_extensions (user_id, extension_id, is_primary, created_at)
SELECT user_id, id, true, NOW()
FROM extensions
WHERE user_id IS NOT NULL
ON CONFLICT (user_id, extension_id) DO NOTHING;

-- Step 4: Deduplicate extensions with same (account_id, ext_number)
-- Keep the row with the most recent updated_at; merge assignments
WITH ranked AS (
  SELECT id, account_id, ext_number, user_id,
         ROW_NUMBER() OVER (
           PARTITION BY account_id, ext_number
           ORDER BY updated_at DESC NULLS LAST, created_at DESC NULLS LAST
         ) AS rn
  FROM extensions
  WHERE account_id IS NOT NULL
),
survivors AS (
  SELECT id AS survivor_id, account_id, ext_number
  FROM ranked WHERE rn = 1
),
duplicates AS (
  SELECT r.id AS dup_id, r.user_id AS dup_user_id, s.survivor_id
  FROM ranked r
  JOIN survivors s ON s.account_id = r.account_id AND s.ext_number = r.ext_number
  WHERE r.rn > 1
),
reassign AS (
  INSERT INTO user_extensions (user_id, extension_id, is_primary, created_at)
  SELECT d.dup_user_id, d.survivor_id, false, NOW()
  FROM duplicates d
  WHERE d.dup_user_id IS NOT NULL
  ON CONFLICT (user_id, extension_id) DO NOTHING
  RETURNING *
)
DELETE FROM extensions
WHERE id IN (SELECT dup_id FROM duplicates);

-- Step 5: Add extension_id column to device_extensions and backfill
ALTER TABLE device_extensions ADD COLUMN IF NOT EXISTS extension_id UUID REFERENCES extensions(id) ON DELETE CASCADE;

UPDATE device_extensions de
SET extension_id = e.id
FROM extensions e
WHERE de.user_id = e.user_id AND de.ext_number = e.ext_number
  AND de.extension_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_device_extensions_extension_id ON device_extensions(extension_id);

-- Step 6: Drop the old unique constraint and FK, add new ones
ALTER TABLE device_extensions DROP CONSTRAINT IF EXISTS device_extensions_ext2_fkey;

ALTER TABLE extensions DROP CONSTRAINT IF EXISTS extensions_user_id_ext_number_key;
DROP INDEX IF EXISTS idx_extensions_user_ext_number_unique;
DROP INDEX IF EXISTS idx_extensions_user_ext;

-- Make account_id NOT NULL
ALTER TABLE extensions ALTER COLUMN account_id SET NOT NULL;

-- New unique constraint: one extension per account
ALTER TABLE extensions ADD CONSTRAINT extensions_account_ext_number_key
  UNIQUE (account_id, ext_number);

CREATE INDEX IF NOT EXISTS idx_extensions_account_ext_number
  ON extensions(account_id, ext_number);

-- Make user_id nullable (keep as soft reference for transition)
ALTER TABLE extensions ALTER COLUMN user_id DROP NOT NULL;

-- Update the account_id FK from SET NULL to CASCADE (extensions belong to accounts now)
ALTER TABLE extensions DROP CONSTRAINT IF EXISTS extensions_account_id_fkey;
ALTER TABLE extensions ADD CONSTRAINT extensions_account_id_fkey
  FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;

COMMIT;
