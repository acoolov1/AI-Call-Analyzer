-- Sites in call routing.
--
--   * extensions.site_id: the site an extension belongs to (NULL = the account's primary site).
--   * Main numbers belong to a site, one Main per site. An extension's calls go out with its
--     site's Main unless it or the outbound route picks another number; the primary site's
--     Main is the account default.

BEGIN;

ALTER TABLE asterisk.extensions
  ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES core.sites(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_extensions_site ON asterisk.extensions (site_id);

UPDATE asterisk.numbers n
   SET site_id = s.id
  FROM asterisk.tenants t
  JOIN core.sites s ON s.account_id = t.account_id AND s.is_primary
 WHERE n.tenant_id = t.id AND n.type = 'main' AND n.site_id IS NULL;

ALTER TABLE asterisk.numbers
  ADD CONSTRAINT numbers_main_site_check CHECK (type <> 'main' OR site_id IS NOT NULL);

DROP INDEX IF EXISTS asterisk.uq_numbers_tenant_main;
CREATE UNIQUE INDEX uq_numbers_site_main ON asterisk.numbers (site_id) WHERE type = 'main';

COMMIT;
