-- A ring group number can be any digits (e.g. 0), not just 3 to 6.

ALTER TABLE asterisk.ring_groups
  DROP CONSTRAINT ring_groups_number_check,
  ADD CONSTRAINT ring_groups_number_check CHECK (number ~ '^[0-9]+$');
