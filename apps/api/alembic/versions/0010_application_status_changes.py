"""Record who changed an application's status, and when.

applications.status_changed_by / status_changed_at are null until an employer moves the status.
The two are set together or not at all. No new grants: lily_app already has table-level
SELECT and UPDATE on applications. Run as lily_migrator.
"""

from alembic import op

revision = "0010"
down_revision = "0009"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE applications "
        "ADD COLUMN status_changed_by uuid REFERENCES users(id), "
        "ADD COLUMN status_changed_at timestamptz, "
        "ADD CONSTRAINT applications_status_change_pair "
        "CHECK ((status_changed_by IS NULL) = (status_changed_at IS NULL))"
    )
    # The foreign key is looked up when a user is removed.
    conn.exec_driver_sql(
        "CREATE INDEX applications_status_changed_by_idx ON applications (status_changed_by) "
        "WHERE status_changed_by IS NOT NULL"
    )


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("DROP INDEX IF EXISTS applications_status_changed_by_idx")
    conn.exec_driver_sql(
        "ALTER TABLE applications DROP CONSTRAINT IF EXISTS applications_status_change_pair, "
        "DROP COLUMN IF EXISTS status_changed_at, DROP COLUMN IF EXISTS status_changed_by"
    )
