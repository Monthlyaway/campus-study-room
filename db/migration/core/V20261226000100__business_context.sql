-- The reserved zero round contains every pre-existing object. PostgreSQL
-- evaluates this policy on reads AND writes by the non-owner runtime roles.
-- The fixed permission dictionary and real-time rate limits are global.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['department','app_user','role','user_role','role_permission',
    'campus','building','room','seat','user_role_scope','opening_rule','system_config',
    'config_revision','booking_guard','reservation','violation','room_application',
    'approval_step','approval_action','resource_claim','resource_source_state',
    'processed_command','room_checkin_code','notification','audit_event','idempotency_record',
    'scheduled_task'] LOOP
    EXECUTE format('ALTER TABLE core.%I ADD COLUMN round_id uuid NOT NULL DEFAULT session.current_round()',t);
    EXECUTE format('ALTER TABLE core.%I ENABLE ROW LEVEL SECURITY',t);
    EXECUTE format('CREATE POLICY current_round ON core.%I USING (round_id = (SELECT session.current_round()))',t);
    EXECUTE format('CREATE INDEX ON core.%I(round_id)',t);
  END LOOP;
  FOREACH t IN ARRAY ARRAY['department','role','campus','building','room'] LOOP
    EXECUTE format('ALTER TABLE core.%I DROP CONSTRAINT %I, ADD UNIQUE(round_id,code)',t,t||'_code_key');
  END LOOP;
END $$;
ALTER TABLE core.app_user DROP CONSTRAINT app_user_username_key, DROP CONSTRAINT app_user_school_no_key,
  ADD UNIQUE(round_id,username), ADD UNIQUE(round_id,school_no);
ALTER TABLE core.system_config DROP CONSTRAINT system_config_pkey, ADD PRIMARY KEY(round_id,key);
ALTER TABLE core.config_revision DROP CONSTRAINT config_revision_pkey, ADD PRIMARY KEY(round_id,id);

CREATE TABLE core.course_directory (
  original_id uuid PRIMARY KEY REFERENCES core.app_user,
  code text UNIQUE NOT NULL,
  name text NOT NULL,
  password_hash text NOT NULL CHECK (left(password_hash,8)='{course}')
);
REVOKE ALL ON core.course_directory FROM studyroom_core;
CREATE TABLE core.course_round (
  id uuid PRIMARY KEY, previous_id uuid UNIQUE NOT NULL, opened_at timestamptz NOT NULL DEFAULT now(),
  opened_by uuid, device text NOT NULL, last_time timestamptz NOT NULL
);
REVOKE ALL ON core.course_round FROM studyroom_core;
CREATE TABLE core.course_person (
  user_id uuid PRIMARY KEY REFERENCES core.app_user, code text NOT NULL,
  round_id uuid NOT NULL DEFAULT session.current_round() REFERENCES core.course_round,
  UNIQUE(round_id,code)
);
ALTER TABLE core.course_person ENABLE ROW LEVEL SECURITY;
CREATE POLICY current_round ON core.course_person USING (round_id = (SELECT session.current_round()));
REVOKE INSERT,UPDATE,DELETE ON core.course_person FROM studyroom_core;

-- One atomic handoff. The old data stays intact. Only pre-enrolled accounts
-- and reference permissions are used as inputs, never a participant's edits.
CREATE FUNCTION core.open_course(expected uuid, actor uuid, device_id text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  base CONSTANT uuid := '00000000-0000-0000-0000-000000000000';
  fresh uuid := gen_random_uuid();
  initial_time timestamptz := (date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') + interval '8 hours') AT TIME ZONE 'Asia/Shanghai';
  main uuid := gen_random_uuid();
  lib uuid := gen_random_uuid();
BEGIN
  IF NOT pg_try_advisory_xact_lock(80722026) THEN RAISE EXCEPTION 'In-flight business requests'; END IF;
  IF expected IS DISTINCT FROM session.current_round()
     OR (expected = base AND session_user = 'studyroom_core')
     OR (expected <> base AND NOT EXISTS (SELECT 1 FROM core.course_person WHERE user_id=actor AND round_id=expected))
     OR (SELECT count(*) FROM core.course_directory) <> 11 THEN
    RAISE EXCEPTION 'Invalid classroom state';
  END IF;
  UPDATE core.course_round SET last_time = (SELECT business_time FROM session.business_context)
    WHERE id=expected;
  INSERT INTO core.course_round(id,previous_id,opened_by,device,last_time)
    VALUES(fresh,expected,actor,device_id,initial_time);
  UPDATE session.business_context SET round_id=fresh,business_time=initial_time,revision=revision+1;

  INSERT INTO core.department(id,code,name)
    VALUES(gen_random_uuid(),'SYSTEM','校务中心'),(gen_random_uuid(),'COURSE-CS','计算机学院'),(gen_random_uuid(),'COURSE-ART','人文学院');
  INSERT INTO core.role(id,code,name)
    SELECT gen_random_uuid(),code,name FROM core.role WHERE round_id=base AND code IN
      ('STUDENT','ROOM_APPLICANT','DEPT_APPROVER','SPACE_APPROVER','ROOM_ADMIN','PROPERTY_DISPATCHER',
       'PROPERTY_ADMIN','REPAIRER','OPERATOR','SYSTEM_ADMIN');
  INSERT INTO core.role_permission(role_id,permission_id)
    SELECT n.id,p.permission_id FROM core.role o JOIN core.role_permission p ON p.role_id=o.id
    JOIN core.role n ON n.code=o.code AND n.round_id=fresh WHERE o.round_id=base;
  INSERT INTO core.app_user(id,username,school_no,display_name,password_hash,email,department_id)
    SELECT gen_random_uuid(),u.username,u.school_no,m.name,m.password_hash,u.email,d.id
    FROM core.course_directory m JOIN core.app_user u ON u.id=m.original_id
    JOIN core.department od ON od.id=u.department_id
    JOIN core.department d ON d.code=od.code AND d.round_id=fresh WHERE u.enabled AND u.round_id=base;
  INSERT INTO core.course_person(user_id,code)
    SELECT n.id,m.code FROM core.course_directory m JOIN core.app_user u ON u.id=m.original_id
    JOIN core.app_user n ON n.username=u.username AND n.round_id=fresh;
  IF (SELECT count(*) FROM core.course_person WHERE round_id=fresh)<>11 THEN
    RAISE EXCEPTION 'Incomplete course roster';
  END IF;
  INSERT INTO core.booking_guard(user_id) SELECT user_id FROM core.course_person WHERE round_id=fresh;
  INSERT INTO core.campus(id,code,name) VALUES(main,'MAIN','主校区');
  INSERT INTO core.building(id,campus_id,code,name) VALUES(lib,main,'LIB','图书馆');
  INSERT INTO core.room(id,building_id,code,name,department_id)
    VALUES(gen_random_uuid(),lib,'302','302 教室',NULL),
      (gen_random_uuid(),lib,'303','303 教室',(SELECT id FROM core.department WHERE round_id=fresh AND code='COURSE-CS')),
      (gen_random_uuid(),lib,'305','305 教室',(SELECT id FROM core.department WHERE round_id=fresh AND code='COURSE-ART'));
  INSERT INTO core.opening_rule(id,room_id,weekday,start_minute,end_minute)
    SELECT gen_random_uuid(),r.id,n,480,1320 FROM core.room r CROSS JOIN generate_series(1,7) n WHERE round_id=fresh;
  INSERT INTO core.seat(id,room_id,code,has_power)
    SELECT gen_random_uuid(),r.id,chr(65+(n-1)/6)||lpad(((n-1)%6+1)::text,2,'0'),(n-1)%6 IN (0,1,4,5)
    FROM core.room r CROSS JOIN generate_series(1,24) n WHERE round_id=fresh;
  INSERT INTO core.user_role(id,user_id,role_id)
    SELECT gen_random_uuid(),p.user_id,r.id FROM core.course_person p JOIN core.role r
    ON r.code=CASE WHEN p.code='STUDENT2' THEN 'STUDENT' ELSE p.code END
    OR (p.code='ROOM_APPLICANT' AND r.code='STUDENT')
    WHERE r.round_id=fresh AND p.round_id=fresh;
  INSERT INTO core.user_role_scope(id,user_role_id,scope_type,department_id,room_id)
    SELECT gen_random_uuid(),b.id,CASE WHEN r.code='SYSTEM_ADMIN' THEN 'ALL'
      WHEN r.code='DEPT_APPROVER' THEN 'DEPARTMENT'
      WHEN r.code IN ('STUDENT','ROOM_APPLICANT','REPAIRER') THEN 'SELF' ELSE 'ROOM' END,d.id,s.id
    FROM core.user_role b JOIN core.role r ON b.role_id=r.id
    LEFT JOIN core.department d ON r.code='DEPT_APPROVER' AND d.code<>'SYSTEM' AND d.round_id=fresh
    LEFT JOIN core.room s ON r.code IN ('ROOM_ADMIN','SPACE_APPROVER','PROPERTY_ADMIN','OPERATOR','PROPERTY_DISPATCHER') AND s.round_id=fresh
    WHERE b.round_id=fresh;
  IF (SELECT count(*) FROM core.user_role WHERE round_id=fresh)<>12 THEN RAISE EXCEPTION 'Incomplete course roles'; END IF;
  INSERT INTO core.system_config(key,value_json) VALUES('M1_MAX_DURATION_HOURS','4'),('M2_MAX_DURATION_HOURS','8');
  INSERT INTO core.config_revision(id,version) VALUES(1,0);
  RETURN fresh;
END $$;
REVOKE ALL ON FUNCTION core.open_course(uuid,uuid,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION core.open_course(uuid,uuid,text) TO studyroom_core;
