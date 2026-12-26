-- A browser's grant survives changing course rounds. Its lifetime always
-- follows the database wall clock, even if a demonstration is paused.
CREATE TABLE core.course_device (
  id uuid PRIMARY KEY,
  token_hash char(64) NOT NULL UNIQUE,
  request_code char(10) NOT NULL UNIQUE,
  source_hash char(64) NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT statement_timestamp(),
  approved_at timestamptz,
  expires_at timestamptz,
  revoked_at timestamptz,
  CHECK ((approved_at IS NULL) = (expires_at IS NULL)),
  CHECK (approved_at >= requested_at AND approved_at < requested_at + interval '10 minutes'),
  CHECK (expires_at > approved_at AND expires_at <= approved_at + interval '720 hours'),
  CHECK (revoked_at >= requested_at)
);
CREATE INDEX course_device_recent ON core.course_device(requested_at);
-- Only the database operator can approve or revoke. In particular a course
-- administrator has no API, insert privilege or update privilege to grant access.
REVOKE INSERT, UPDATE, DELETE ON core.course_device FROM studyroom_core;
GRANT SELECT, INSERT(id, token_hash, request_code, source_hash) ON core.course_device TO studyroom_core;
