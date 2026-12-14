-- Ring groups: a number in the tenant's internal dialplan that rings several extensions, all
-- at once or one by one, then sends unanswered calls to a destination. A ring group is also a
-- destination itself, for numbers, inbound routes and other ring groups.
--
--   * Group numbers share the dial plan with extensions (the API keeps them distinct).
--   * Every reference carries tenant_id, so a group can only use its own tenant's extensions
--     and groups.
--   * Inbound routes point at a group by its number in dest_value, like they do extensions.

BEGIN;

CREATE TABLE asterisk.ring_groups (
  id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               uuid NOT NULL REFERENCES asterisk.tenants(id) ON DELETE CASCADE,
  number                  text NOT NULL CHECK (number ~ '^[0-9]{3,6}$'),
  name                    text NOT NULL,
  site_id                 uuid REFERENCES core.sites(id) ON DELETE SET NULL,
  strategy                text NOT NULL DEFAULT 'ring_all' CHECK (strategy IN ('ring_all', 'hunt')),
  ring_time               integer NOT NULL DEFAULT 20 CHECK (ring_time BETWEEN 5 AND 120),
  cid_prefix              text NOT NULL DEFAULT '',
  skip_busy               boolean NOT NULL DEFAULT false,
  noanswer_dest_type      text NOT NULL DEFAULT 'hangup'
                            CHECK (noanswer_dest_type IN ('extension', 'ring_group', 'hangup')),
  noanswer_extension_id   uuid,
  noanswer_ring_group_id  uuid,
  created_at              timestamptz NOT NULL DEFAULT NOW(),
  updated_at              timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, number),
  UNIQUE (tenant_id, id),
  FOREIGN KEY (tenant_id, noanswer_extension_id) REFERENCES asterisk.extensions (tenant_id, id),
  FOREIGN KEY (tenant_id, noanswer_ring_group_id) REFERENCES asterisk.ring_groups (tenant_id, id),
  CONSTRAINT ring_groups_noanswer_extension_check
    CHECK ((noanswer_dest_type = 'extension') = (noanswer_extension_id IS NOT NULL)),
  CONSTRAINT ring_groups_noanswer_ring_group_check
    CHECK ((noanswer_dest_type = 'ring_group') = (noanswer_ring_group_id IS NOT NULL)),
  CONSTRAINT ring_groups_noanswer_not_self_check CHECK (noanswer_ring_group_id IS DISTINCT FROM id)
);
CREATE INDEX idx_ring_groups_noanswer_extension ON asterisk.ring_groups (noanswer_extension_id);
CREATE INDEX idx_ring_groups_noanswer_ring_group ON asterisk.ring_groups (noanswer_ring_group_id);

CREATE TABLE asterisk.ring_group_members (
  tenant_id      uuid NOT NULL,
  ring_group_id  uuid NOT NULL,
  extension_id   uuid NOT NULL,
  position       integer NOT NULL,
  PRIMARY KEY (ring_group_id, extension_id),
  UNIQUE (ring_group_id, position),
  FOREIGN KEY (tenant_id, ring_group_id) REFERENCES asterisk.ring_groups (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, extension_id) REFERENCES asterisk.extensions (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX idx_ring_group_members_extension ON asterisk.ring_group_members (extension_id);

ALTER TABLE asterisk.numbers
  ADD COLUMN ring_group_id uuid,
  ADD CONSTRAINT numbers_ring_group_fkey
    FOREIGN KEY (tenant_id, ring_group_id) REFERENCES asterisk.ring_groups (tenant_id, id);
CREATE INDEX idx_numbers_ring_group ON asterisk.numbers (ring_group_id);

ALTER TABLE asterisk.numbers
  DROP CONSTRAINT numbers_dest_type_check,
  DROP CONSTRAINT numbers_owned_dest_check,
  ADD CONSTRAINT numbers_dest_type_check CHECK (dest_type IN ('extension', 'ring_group', 'hangup')),
  ADD CONSTRAINT numbers_dest_ring_group_check
    CHECK ((dest_type IS NOT DISTINCT FROM 'ring_group') = (ring_group_id IS NOT NULL)),
  ADD CONSTRAINT numbers_owned_dest_check
    CHECK (type NOT IN ('direct', 'fax') OR dest_type IS NULL OR dest_type = 'extension');

ALTER TABLE asterisk.inbound_routes
  DROP CONSTRAINT inbound_routes_dest_type_chk,
  ADD CONSTRAINT inbound_routes_dest_type_chk CHECK (dest_type IN ('extension', 'ring_group', 'hangup'));

COMMIT;
