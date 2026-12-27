BEGIN;
-- Imported rows can have explicit IDs. Advance the sequence without reusing IDs.
LOCK TABLE reports IN SHARE ROW EXCLUSIVE MODE;
SELECT setval('reports_id_seq', GREATEST((SELECT last_value FROM reports_id_seq), COALESCE((SELECT MAX(id) FROM reports),0)),true);
CREATE UNIQUE INDEX reports_trial_run ON reports ((data->>'run')) WHERE data ? 'run';
COMMIT;
