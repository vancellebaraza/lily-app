"""CV upload: when a file was confirmed, and at most one pending CV per user.

The pending upload is a `files` row with status 'pending'. The unique index keeps it to one per
owner, so asking for a new upload link replaces the old pending one.
Run as lily_migrator (the table owner).
"""

from alembic import op

revision = "0002"
down_revision = "0001"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("ALTER TABLE files ADD COLUMN uploaded_at timestamptz")
    conn.exec_driver_sql(
        "CREATE UNIQUE INDEX files_one_pending_cv_idx ON files (owner_id) "
        "WHERE kind = 'cv' AND status = 'pending'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS files_one_pending_cv_idx")
    op.execute("ALTER TABLE files DROP COLUMN IF EXISTS uploaded_at")
