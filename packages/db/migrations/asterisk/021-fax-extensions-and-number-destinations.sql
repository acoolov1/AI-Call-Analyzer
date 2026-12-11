-- Fax extensions, and numbers with the same destinations as inbound routes.
--
--   * extensions.type gains 'fax' (a fax machine, usually on an ATA port).
--   * numbers.dest_type: where inbound calls go ('extension' | 'hangup'), NULL = not routed.
--     extension_id is set exactly when dest_type = 'extension'.
--   * An extension owns at most one number: a Direct number, or a Fax number for a fax
--     extension. Owned numbers can only point at their extension (never hangup).

BEGIN;

ALTER TABLE asterisk.extensions DROP CONSTRAINT asterisk_extensions_type_check;
ALTER TABLE asterisk.extensions
  ADD CONSTRAINT asterisk_extensions_type_check
  CHECK (type IN ('user', 'department', 'common_area', 'room', 'fax'));

ALTER TABLE asterisk.numbers ADD COLUMN IF NOT EXISTS dest_type text;
UPDATE asterisk.numbers SET dest_type = 'extension' WHERE extension_id IS NOT NULL;

ALTER TABLE asterisk.numbers DROP CONSTRAINT IF EXISTS numbers_fax_unrouted_check;
ALTER TABLE asterisk.numbers
  ADD CONSTRAINT numbers_dest_type_check CHECK (dest_type IN ('extension', 'hangup')),
  ADD CONSTRAINT numbers_dest_extension_check
    CHECK ((dest_type IS NOT DISTINCT FROM 'extension') = (extension_id IS NOT NULL)),
  ADD CONSTRAINT numbers_owned_dest_check
    CHECK (type NOT IN ('direct', 'fax') OR dest_type IS DISTINCT FROM 'hangup');

DROP INDEX IF EXISTS asterisk.uq_numbers_direct_extension;
CREATE UNIQUE INDEX uq_numbers_extension_owned
  ON asterisk.numbers (extension_id) WHERE type IN ('direct', 'fax');

COMMIT;
