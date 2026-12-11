-- Shared numbers: lines like Sales or Support that route anywhere, as many per site as needed.

BEGIN;

ALTER TABLE asterisk.numbers
  DROP CONSTRAINT numbers_type_check,
  ADD CONSTRAINT numbers_type_check CHECK (type IN ('main', 'shared', 'direct', 'fax', 'toll_free'));

COMMIT;
