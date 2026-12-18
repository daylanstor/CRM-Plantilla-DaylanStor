-- La revisión manual ("Revisar ahora") no debe bloquear la nocturna del mismo día.
ALTER TABLE assistant_review_runs ADD COLUMN IF NOT EXISTS nightly_at timestamptz;
UPDATE assistant_review_runs SET nightly_at = created_at WHERE nightly_at IS NULL AND created_at >= (review_date::timestamp + interval '22 hours') AT TIME ZONE 'America/Lima';
