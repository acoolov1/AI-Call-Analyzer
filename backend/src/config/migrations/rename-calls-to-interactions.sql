-- Rename calls -> interactions, call_metadata -> interaction_metadata
ALTER TABLE calls RENAME TO interactions;
ALTER TABLE call_metadata RENAME TO interaction_metadata;
