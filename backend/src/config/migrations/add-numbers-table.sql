-- Local number inventory with account/site tenancy only.

CREATE TABLE IF NOT EXISTS numbers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id UUID REFERENCES sites(id) ON DELETE SET NULL,
  number TEXT NOT NULL,
  normalized_number TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'additional' CHECK (type IN ('primary', 'additional')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_numbers_account_normalized
  ON numbers(account_id, normalized_number);

CREATE INDEX IF NOT EXISTS idx_numbers_account_id
  ON numbers(account_id);

CREATE INDEX IF NOT EXISTS idx_numbers_site_id
  ON numbers(site_id);
