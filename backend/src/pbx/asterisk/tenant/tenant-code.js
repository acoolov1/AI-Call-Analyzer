import { asteriskQuery } from '../../../config/asterisk-database.js';

/**
 * Mint the next globally-unique tenant code from the DB sequence.
 * Codes start at 1001 and are used to build the tenant identity:
 *   tenant_code   -> 1001
 *   context_prefix-> t1001-
 *   tenant_id_tag -> t1001
 *   domain        -> t1001.<server base_domain>   (e.g. t1001.pbx.wisecall.co)
 */
export async function mintTenantCode() {
  const res = await asteriskQuery(`SELECT nextval('tenant_code_seq')::int AS code`);
  return res.rows[0].code;
}

export function buildTenantIdentity(code, baseDomain) {
  return {
    tenantCode: code,
    contextPrefix: `t${code}-`,
    tenantIdTag: `t${code}`,
    domain: `t${code}.${baseDomain}`,
  };
}
