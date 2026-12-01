"""Payments: record the payer phone from a callback, and remember a success callback.

payments.reported_phone and payments.phone_flag tell an admin that the callback's payer phone was
missing, masked, hashed or different. Information only. payment_callbacks.claims_success marks a
stored callback that reports success: while one exists, its payment does not expire and, if the
provider never settles it, is held for review. Rows stored before this migration keep false.
Run as lily_migrator; both tables are small. Downgrade drops the three columns.
"""

from alembic import op

revision = "0013"
down_revision = "0012"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE payments ADD COLUMN reported_phone text, ADD COLUMN phone_flag text, "
        "ADD CONSTRAINT payments_phone_flag_check "
        "CHECK (phone_flag IN ('missing','masked','hashed','different'))"
    )
    conn.exec_driver_sql(
        "ALTER TABLE payment_callbacks ADD COLUMN claims_success boolean NOT NULL DEFAULT false"
    )


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("ALTER TABLE payment_callbacks DROP COLUMN IF EXISTS claims_success")
    conn.exec_driver_sql(
        "ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_phone_flag_check, "
        "DROP COLUMN IF EXISTS phone_flag, DROP COLUMN IF EXISTS reported_phone"
    )
