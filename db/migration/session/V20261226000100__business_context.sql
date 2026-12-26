-- Only the core service can change the shared clock. No service can open a
-- classroom instance by itself. An empty installation uses real time.
CREATE TABLE session.business_context (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  round_id uuid NOT NULL DEFAULT '00000000-0000-0000-0000-000000000000',
  business_time timestamptz,
  revision bigint NOT NULL DEFAULT 0,
  CHECK ((business_time IS NULL) = (round_id = '00000000-0000-0000-0000-000000000000'))
);
INSERT INTO session.business_context DEFAULT VALUES;
REVOKE ALL ON session.business_context FROM studyroom_repair, studyroom_core;
GRANT SELECT ON session.business_context TO studyroom_repair, studyroom_core;
GRANT UPDATE(business_time,revision) ON session.business_context TO studyroom_core;
CREATE FUNCTION session.current_round() RETURNS uuid LANGUAGE sql STABLE AS
  'SELECT round_id FROM session.business_context WHERE singleton';
