"""Payments: keep every raw callback body, and allow one pending unlock payment per pair.

payment_callbacks stores what the provider posted, exactly, for dispute and debugging. Nothing in
it is ever trusted. The partial unique index means an employer cannot have two pending payments
for the same candidate, even if two requests race. Run as lily_migrator.
"""

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        """
        CREATE TABLE payment_callbacks (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            payment_id uuid REFERENCES payments(id),
            checkout_request_id text,
            raw_body text NOT NULL,
            received_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    conn.exec_driver_sql(
        "CREATE INDEX payment_callbacks_payment_idx ON payment_callbacks (payment_id)"
    )
    # Insert and read only: callbacks are never edited or deleted by the app.
    conn.exec_driver_sql("GRANT SELECT, INSERT ON payment_callbacks TO lily_app")
    conn.exec_driver_sql(
        "CREATE UNIQUE INDEX payments_one_pending_unlock_idx ON payments (user_id, target_id) "
        "WHERE target_type = 'unlock' AND status = 'pending'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS payments_one_pending_unlock_idx")
    op.execute("DROP TABLE IF EXISTS payment_callbacks")
