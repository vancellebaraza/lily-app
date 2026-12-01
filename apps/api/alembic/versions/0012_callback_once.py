"""Payment callbacks: keep one accepted callback per request.

A callback is now stored only for a request we created, and only the first time. `accepted` marks
those rows and the partial unique index makes a second one impossible, even for two requests that
race. Rows stored before this migration keep accepted = false: they stay for the record and are
never used as evidence. Run as lily_migrator; the table is small and the index build locks it only
briefly. Downgrade drops the index and the column.
"""

from alembic import op

revision = "0012"
down_revision = "0011"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE payment_callbacks ADD COLUMN accepted boolean NOT NULL DEFAULT false"
    )
    conn.exec_driver_sql(
        "CREATE UNIQUE INDEX payment_callbacks_accepted_idx "
        "ON payment_callbacks (checkout_request_id) WHERE accepted"
    )


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("DROP INDEX IF EXISTS payment_callbacks_accepted_idx")
    conn.exec_driver_sql("ALTER TABLE payment_callbacks DROP COLUMN IF EXISTS accepted")
