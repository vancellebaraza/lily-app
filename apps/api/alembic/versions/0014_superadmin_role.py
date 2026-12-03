"""Superadmin role, removable admins, and a guard so the app can never make a superadmin.

- users.role may be 'superadmin'. Superadmins are made only by scripts.create_superadmin, which
  connects as lily_migrator.
- users.removed_at: a superadmin removed this admin. A removed account is also inactive (CHECK),
  and the row stays, so approvals it decided and audit_log entries keep their author.
- Trigger: lily_app (the API's login) cannot insert a superadmin, change a role to or from
  superadmin, or disable or remove a superadmin. The API code refuses these too; this is the
  second wall.
- audit_log gets an index on its target, to answer "what was done to this account".

audit_log itself already exists (0001); superadmin actions and approvals write to it.
Run as lily_migrator. Downgrade turns any superadmin into an admin (and signs them out) before
putting the old role CHECK back, then drops the column, trigger and index.
"""

from alembic import op

revision = "0014"
down_revision = "0013"

GUARD = """
CREATE FUNCTION guard_superadmin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF current_user = 'lily_app' AND (
        (TG_OP = 'INSERT' AND NEW.role = 'superadmin')
        OR (TG_OP = 'UPDATE' AND (NEW.role = 'superadmin') <> (OLD.role = 'superadmin'))
        OR (TG_OP = 'UPDATE' AND OLD.role = 'superadmin' AND (
            NEW.is_active IS DISTINCT FROM OLD.is_active
            OR NEW.removed_at IS DISTINCT FROM OLD.removed_at))
    ) THEN
        RAISE EXCEPTION 'superadmin accounts are managed only by the server script'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END
$$
"""


def upgrade() -> None:
    conn = op.get_bind()
    for sql in (
        "ALTER TABLE users DROP CONSTRAINT users_role_check",
        "ALTER TABLE users ADD CONSTRAINT users_role_check "
        "CHECK (role IN ('seeker','employer','admin','superadmin'))",
        "ALTER TABLE users ADD COLUMN removed_at timestamptz, "
        "ADD CONSTRAINT users_removed_is_inactive CHECK (removed_at IS NULL OR NOT is_active)",
        GUARD,
        "CREATE TRIGGER users_guard_superadmin BEFORE INSERT OR UPDATE ON users "
        "FOR EACH ROW EXECUTE FUNCTION guard_superadmin()",
        "CREATE INDEX audit_log_target_idx ON audit_log (target_type, target_id)",
        "GRANT SELECT (removed_at) ON users TO lily_readonly",
    ):
        conn.exec_driver_sql(sql)


def downgrade() -> None:
    conn = op.get_bind()
    for sql in (
        "DROP INDEX IF EXISTS audit_log_target_idx",
        "DROP TRIGGER IF EXISTS users_guard_superadmin ON users",
        "DROP FUNCTION IF EXISTS guard_superadmin()",
        "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE role = 'superadmin')",
        "UPDATE users SET role = 'admin' WHERE role = 'superadmin'",
        "ALTER TABLE users DROP CONSTRAINT users_role_check",
        "ALTER TABLE users ADD CONSTRAINT users_role_check "
        "CHECK (role IN ('seeker','employer','admin'))",
        "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_removed_is_inactive, "
        "DROP COLUMN IF EXISTS removed_at",
    ):
        conn.exec_driver_sql(sql)
