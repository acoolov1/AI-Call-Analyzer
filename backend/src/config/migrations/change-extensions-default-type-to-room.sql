-- Change the default extension type from 'user' to 'room'.
-- Only affects rows inserted from now on that omit `type`; existing rows are untouched.
-- WiseCall-owned column; FreePBX has no equivalent concept.

ALTER TABLE extensions ALTER COLUMN type SET DEFAULT 'room';
