const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Returns true when the value is a syntactically valid UUID string.
 * Used to guard database lookups (Postgres `uuid` columns) against
 * non-UUID inputs such as the admin "account:<accountId>" scope sentinel,
 * which would otherwise raise a 22P02 invalid-input error.
 */
export function isValidUuid(value: unknown): boolean {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}
