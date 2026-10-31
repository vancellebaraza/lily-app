-- Runs once, the first time the lily-postgres volume is created (as lily_admin).
-- Creates the three application logins. Table grants are applied by Alembic.
-- Passwords here are development-only; production roles are created by the operator.
CREATE ROLE lily_migrator LOGIN PASSWORD 'lily_migrator_dev';
CREATE ROLE lily_app LOGIN PASSWORD 'lily_app_dev';
CREATE ROLE lily_readonly LOGIN PASSWORD 'lily_readonly_dev';

ALTER DATABASE lily OWNER TO lily_migrator;
REVOKE ALL ON DATABASE lily FROM PUBLIC;
GRANT CONNECT ON DATABASE lily TO lily_app, lily_readonly;

CREATE DATABASE lily_test OWNER lily_migrator;
REVOKE ALL ON DATABASE lily_test FROM PUBLIC;
GRANT CONNECT ON DATABASE lily_test TO lily_app, lily_readonly;

\connect lily
ALTER SCHEMA public OWNER TO lily_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO lily_app, lily_readonly;

\connect lily_test
ALTER SCHEMA public OWNER TO lily_migrator;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO lily_app, lily_readonly;
