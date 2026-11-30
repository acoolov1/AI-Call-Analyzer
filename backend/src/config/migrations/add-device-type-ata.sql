-- Add type, make, login, ata_ports columns to devices table
ALTER TABLE devices ADD COLUMN IF NOT EXISTS type TEXT NOT NULL DEFAULT 'phone';
ALTER TABLE devices ADD COLUMN IF NOT EXISTS make TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS login TEXT;
ALTER TABLE devices ADD COLUMN IF NOT EXISTS ata_ports JSONB;

-- Backfill existing rows as phone/Yealink
UPDATE devices SET make = 'Yealink' WHERE make IS NULL;
