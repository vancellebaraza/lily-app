"""Let an admin resolve a payment held in needs_review.

New columns on payments, all null until an admin decides: resolution ('confirmed' or 'rejected'),
resolved_by, resolved_at and resolution_note (5 to 500 characters). They are set together or not at
all, and only on a payment that was held (review_reason is set).

The status words do not change. A confirmed payment becomes 'paid' through fulfil_payment(), like
any success. A rejected payment becomes 'failed' (failure_reason 'rejected_by_admin') so it no longer
blocks a new attempt and can never unlock; resolution = 'rejected' is what tells the admin the money
may need to be returned by hand.

fulfil_payment() still refuses a needs_review payment, except one an admin has confirmed. Run as
lily_migrator; the payments table is small. Downgrade restores the function of migration 0006 and
drops the columns (confirmed payments stay paid; rejected ones stay failed).
"""

from alembic import op

revision = "0011"
down_revision = "0010"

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
    -- Money that did not match what we expected is delivered only after an admin confirmed it.
    IF pay.status = 'needs_review' AND pay.resolution IS DISTINCT FROM 'confirmed' THEN
        RETURN 'needs_review';
    END IF;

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

# The function exactly as migration 0006 created it.
_FULFIL_OLD = _FULFIL_NEW.replace(
    "    IF pay.status = 'needs_review' AND pay.resolution IS DISTINCT FROM 'confirmed' THEN\n"
    "        RETURN 'needs_review';\n"
    "    END IF;\n",
    "    IF pay.status = 'needs_review' THEN RETURN 'needs_review'; END IF;\n",
).replace("delivered only after an admin confirmed it", "never delivered automatically")


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE payments "
        "ADD COLUMN resolution text, "
        "ADD COLUMN resolved_by uuid REFERENCES users(id), "
        "ADD COLUMN resolved_at timestamptz, "
        "ADD COLUMN resolution_note text, "
        "ADD CONSTRAINT payments_resolution_check CHECK (resolution IN ('confirmed','rejected')), "
        "ADD CONSTRAINT payments_resolution_set CHECK ("
        "(resolution IS NULL) = (resolved_by IS NULL) "
        "AND (resolution IS NULL) = (resolved_at IS NULL) "
        "AND (resolution IS NULL) = (resolution_note IS NULL)), "
        "ADD CONSTRAINT payments_resolution_note_len "
        "CHECK (resolution_note IS NULL OR char_length(resolution_note) BETWEEN 5 AND 500), "
        "ADD CONSTRAINT payments_resolution_was_held "
        "CHECK (resolution IS NULL OR review_reason IS NOT NULL)"
    )
    conn.exec_driver_sql(
        "CREATE INDEX payments_resolved_by_idx ON payments (resolved_by) "
        "WHERE resolved_by IS NOT NULL"
    )
    conn.exec_driver_sql(_FULFIL_NEW)


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(_FULFIL_OLD)
    conn.exec_driver_sql("DROP INDEX IF EXISTS payments_resolved_by_idx")
    conn.exec_driver_sql(
        "ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_resolution_was_held, "
        "DROP CONSTRAINT IF EXISTS payments_resolution_note_len, "
        "DROP CONSTRAINT IF EXISTS payments_resolution_set, "
        "DROP CONSTRAINT IF EXISTS payments_resolution_check, "
        "DROP COLUMN IF EXISTS resolution_note, DROP COLUMN IF EXISTS resolved_at, "
        "DROP COLUMN IF EXISTS resolved_by, DROP COLUMN IF EXISTS resolution"
    )
