-- Numbers belong to the account's PBX tenant and drive both call directions:
--   * a number routed to an extension receives inbound calls for that DID;
--   * a 'direct' number assigned to an extension is that extension's caller ID;
--   * the tenant's single 'main' number is the default caller ID for outbound routes.
-- Extensions and outbound routes pick their caller ID override from the tenant's numbers
-- instead of a free-text field. Numbers are stored in E.164 (+<country><national>).
--
-- Additive: the old columns (numbers.account_id / normalized_number,
-- extensions.outbound_cid, outbound_routes.outbound_cid) are dropped by 020 once the
-- code that reads them is gone.

BEGIN;

ALTER TABLE asterisk.numbers
  ADD COLUMN IF NOT EXISTS tenant_id uuid REFERENCES asterisk.tenants(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS label text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS extension_id uuid;

UPDATE asterisk.numbers n
   SET tenant_id = t.id
  FROM asterisk.tenants t
 WHERE t.account_id = n.account_id
   AND n.tenant_id IS NULL;

DELETE FROM asterisk.numbers WHERE tenant_id IS NULL;

ALTER TABLE asterisk.numbers ALTER COLUMN tenant_id SET NOT NULL;
ALTER TABLE asterisk.numbers ALTER COLUMN account_id DROP NOT NULL;
ALTER TABLE asterisk.numbers ALTER COLUMN normalized_number DROP NOT NULL;

UPDATE asterisk.numbers
   SET number = '+' || CASE WHEN length(regexp_replace(number, '\D', '', 'g')) = 10 THEN '1' ELSE '' END
                    || regexp_replace(number, '\D', '', 'g');

ALTER TABLE asterisk.numbers DROP CONSTRAINT IF EXISTS numbers_type_check;
UPDATE asterisk.numbers SET type = CASE type WHEN 'primary' THEN 'main' ELSE 'direct' END
 WHERE type IN ('primary', 'additional');
ALTER TABLE asterisk.numbers ALTER COLUMN type SET DEFAULT 'direct';

ALTER TABLE asterisk.numbers
  ADD CONSTRAINT numbers_type_check CHECK (type IN ('main', 'direct', 'fax', 'toll_free')),
  ADD CONSTRAINT numbers_e164_check CHECK (number ~ '^\+[1-9][0-9]{7,14}$'),
  ADD CONSTRAINT numbers_fax_unrouted_check CHECK (type <> 'fax' OR extension_id IS NULL),
  ADD CONSTRAINT numbers_tenant_id_id_key UNIQUE (tenant_id, id);

-- Composite FKs keep every reference inside one tenant.
ALTER TABLE asterisk.extensions
  ADD CONSTRAINT extensions_tenant_id_id_key UNIQUE (tenant_id, id);

ALTER TABLE asterisk.numbers
  ADD CONSTRAINT numbers_extension_fkey
  FOREIGN KEY (tenant_id, extension_id) REFERENCES asterisk.extensions(tenant_id, id);

CREATE UNIQUE INDEX uq_numbers_number ON asterisk.numbers (number);
CREATE UNIQUE INDEX uq_numbers_tenant_main ON asterisk.numbers (tenant_id) WHERE type = 'main';
CREATE UNIQUE INDEX uq_numbers_direct_extension ON asterisk.numbers (extension_id) WHERE type = 'direct';
CREATE INDEX idx_numbers_tenant ON asterisk.numbers (tenant_id);
CREATE INDEX idx_numbers_extension ON asterisk.numbers (extension_id);

ALTER TABLE asterisk.extensions
  ADD COLUMN IF NOT EXISTS outbound_number_id uuid,
  ADD CONSTRAINT extensions_outbound_number_fkey
  FOREIGN KEY (tenant_id, outbound_number_id) REFERENCES asterisk.numbers(tenant_id, id)
  ON DELETE SET NULL (outbound_number_id);

ALTER TABLE asterisk.outbound_routes
  ADD COLUMN IF NOT EXISTS outbound_number_id uuid,
  ADD CONSTRAINT outbound_routes_outbound_number_fkey
  FOREIGN KEY (tenant_id, outbound_number_id) REFERENCES asterisk.numbers(tenant_id, id)
  ON DELETE SET NULL (outbound_number_id);

-- Carry typed caller IDs over when they match one of the tenant's numbers.
UPDATE asterisk.extensions e
   SET outbound_number_id = n.id
  FROM asterisk.numbers n
 WHERE n.tenant_id = e.tenant_id
   AND n.type <> 'fax'
   AND NOT (n.type = 'direct' AND n.extension_id = e.id)
   AND n.number = '+' || CASE WHEN length(regexp_replace(e.outbound_cid, '\D', '', 'g')) = 10
                              THEN '1' ELSE '' END || regexp_replace(e.outbound_cid, '\D', '', 'g');

UPDATE asterisk.outbound_routes r
   SET outbound_number_id = n.id
  FROM asterisk.numbers n
 WHERE n.tenant_id = r.tenant_id
   AND n.type NOT IN ('fax', 'main')
   AND n.number = '+' || CASE WHEN length(regexp_replace(r.outbound_cid, '\D', '', 'g')) = 10
                              THEN '1' ELSE '' END || regexp_replace(r.outbound_cid, '\D', '', 'g');

COMMIT;
