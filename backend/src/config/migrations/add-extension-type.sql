-- Add type column to extensions table
ALTER TABLE extensions ADD COLUMN IF NOT EXISTS type VARCHAR(20) NOT NULL DEFAULT 'user';

-- Auto-detect: extensions with a user_extensions row = 'user', others = 'department'
UPDATE extensions e
SET type = CASE
  WHEN EXISTS (SELECT 1 FROM user_extensions ue WHERE ue.extension_id = e.id) THEN 'user'
  ELSE 'department'
END;
