-- Includes background deliveries, retries, and idempotent responses.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['repair_order','repair_history','repair_acceptance','repair_rating',
      'outbox_command','scheduled_task','audit_event','idempotency_record'] LOOP
    EXECUTE format('ALTER TABLE repair.%I ADD COLUMN round_id uuid NOT NULL DEFAULT session.current_round()',t);
    EXECUTE format('ALTER TABLE repair.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY current_round ON repair.%I USING (round_id = (SELECT session.current_round()))',t);
    EXECUTE format('CREATE INDEX ON repair.%I(round_id)',t);
  END LOOP;
END $$;
-- Core may ask about pending handoffs but cannot read repair business tables.
CREATE FUNCTION session.handoffs_pending() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS
  'SELECT EXISTS (SELECT 1 FROM repair.outbox_command WHERE round_id=session.current_round() AND status<>''DONE'')';
REVOKE ALL ON FUNCTION session.handoffs_pending() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION session.handoffs_pending() TO studyroom_core;
