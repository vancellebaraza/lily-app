"""Payments: a needs_review status, and indexes for the admin payments list.

needs_review is for money the provider confirms but that does not match what we expected (wrong
amount, no receipt, a receipt already used by another payment). Such a payment is never unlocked
automatically: fulfil_payment() now refuses it, whoever calls it. A person decides what to do.

Columns: review_reason (why), reported_amount_kes and reported_receipt (what the provider said, kept
apart from mpesa_receipt, which means "confirmed and fulfilled"). A unique index on mpesa_receipt
means one provider receipt can only ever pay for one payment.

Run as lily_migrator. The payments table is small; the constraint swap and the index builds take a
brief lock on it. Downgrade turns needs_review rows into expired (old code re-checks them against the
provider and still refuses a mismatch, so nothing is unlocked by going back).
"""

from alembic import op

revision = "0006"
down_revision = "0005"

_FULFIL_NEW = """
CREATE OR REPLACE FUNCTION fulfil_payment(p_checkout_request_id text, p_receipt text)
RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE pay payments%ROWTYPE;
BEGIN
    SELECT * INTO pay FROM payments
    WHERE checkout_request_id = p_checkout_request_id FOR UPDATE;
    IF NOT FOUND THEN RETURN 'not_found'; END IF;
    IF pay.status = 'paid' THEN RETURN 'already_paid'; END IF;
    IF pay.status = 'failed' THEN RETURN 'failed'; END IF;
    -- Money that did not match what we expected is never delivered automatically.
    IF pay.status = 'needs_review' THEN RETURN 'needs_review'; END IF;

    PERFORM set_config('lily.fulfilling', 'on', true);
    UPDATE payments
       SET status = 'paid', mpesa_receipt = p_receipt, paid_at = now(), updated_at = now()
     WHERE id = pay.id;

    IF pay.target_type = 'unlock' THEN
        INSERT INTO unlocks (employer_id, seeker_id, payment_id)
        VALUES (pay.user_id, pay.target_id, pay.id)
        ON CONFLICT (employer_id, seeker_id) DO NOTHING;
    ELSIF pay.target_type = 'course' THEN
        INSERT INTO enrollments (user_id, course_id, payment_id)
        VALUES (pay.user_id, pay.target_id, pay.id)
        ON CONFLICT (user_id, course_id) DO NOTHING;
    END IF;

    INSERT INTO notifications (user_id, type, title, body)
    VALUES (pay.user_id, 'payment_paid', 'Payment received',
            'Your payment of KES ' || pay.amount_kes || ' was received.');
    PERFORM set_config('lily.fulfilling', 'off', true);
    RETURN 'fulfilled';
END $$
"""

# The function exactly as migration 0001 created it.
_FULFIL_OLD = _FULFIL_NEW.replace(
    "    -- Money that did not match what we expected is never delivered automatically.\n"
    "    IF pay.status = 'needs_review' THEN RETURN 'needs_review'; END IF;\n",
    "",
)


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("ALTER TABLE payments DROP CONSTRAINT payments_status_check")
    conn.exec_driver_sql(
        "ALTER TABLE payments ADD CONSTRAINT payments_status_check "
        "CHECK (status IN ('pending','paid','failed','expired','needs_review'))"
    )
    conn.exec_driver_sql(
        "ALTER TABLE payments ADD COLUMN review_reason text, "
        "ADD COLUMN reported_amount_kes integer, ADD COLUMN reported_receipt text"
    )
    conn.exec_driver_sql(
        "ALTER TABLE payments ADD CONSTRAINT payments_review_reason_check "
        "CHECK (status <> 'needs_review' OR review_reason IS NOT NULL)"
    )
    conn.exec_driver_sql(_FULFIL_NEW)
    conn.exec_driver_sql(
        "CREATE UNIQUE INDEX payments_receipt_unique_idx ON payments (mpesa_receipt) "
        "WHERE mpesa_receipt IS NOT NULL"
    )
    # Admin list: newest first, with or without a status filter. Keyset on (created_at, id).
    conn.exec_driver_sql(
        "CREATE INDEX payments_status_created_idx ON payments (status, created_at DESC, id DESC)"
    )
    conn.exec_driver_sql("CREATE INDEX payments_created_idx ON payments (created_at DESC, id DESC)")


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("DROP INDEX IF EXISTS payments_created_idx")
    conn.exec_driver_sql("DROP INDEX IF EXISTS payments_status_created_idx")
    conn.exec_driver_sql("DROP INDEX IF EXISTS payments_receipt_unique_idx")
    conn.exec_driver_sql(_FULFIL_OLD)
    conn.exec_driver_sql("ALTER TABLE payments DROP CONSTRAINT payments_review_reason_check")
    conn.exec_driver_sql("UPDATE payments SET status = 'expired' WHERE status = 'needs_review'")
    conn.exec_driver_sql(
        "ALTER TABLE payments DROP COLUMN review_reason, DROP COLUMN reported_amount_kes, "
        "DROP COLUMN reported_receipt"
    )
    conn.exec_driver_sql("ALTER TABLE payments DROP CONSTRAINT payments_status_check")
    conn.exec_driver_sql(
        "ALTER TABLE payments ADD CONSTRAINT payments_status_check "
        "CHECK (status IN ('pending','paid','failed','expired'))"
    )
