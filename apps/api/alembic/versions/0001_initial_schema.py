"""Whole schema, grants, and the two security-critical SQL functions.

Statements run one by one because asyncpg does not accept several commands in one call.
Run as lily_migrator (the table owner).
"""

from alembic import op

revision = "0001"
down_revision = None

# --- tables -----------------------------------------------------------------------------

TABLES = [
    """
    CREATE TABLE users (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        -- keyed hash of the lower-cased email: the login lookup and uniqueness check.
        email_hash char(64) NOT NULL UNIQUE,
        -- Seekers keep email and phone ONLY in seeker_contacts; these stay NULL for them.
        email text,
        phone text,
        password_hash text NOT NULL,
        full_name text NOT NULL CHECK (length(full_name) BETWEEN 1 AND 200),
        role text NOT NULL CHECK (role IN ('seeker','employer','admin')),
        email_verified boolean NOT NULL DEFAULT false,
        approval_status text CHECK (approval_status IN ('pending','approved','rejected')),
        approval_reason text,
        approval_decided_by uuid REFERENCES users(id),
        approval_decided_at timestamptz,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT users_approval_only_employers CHECK (
            (role = 'employer' AND approval_status IS NOT NULL)
            OR (role <> 'employer' AND approval_status IS NULL)
        ),
        CONSTRAINT users_contact_location CHECK (
            (role = 'seeker' AND email IS NULL AND phone IS NULL)
            OR (role <> 'seeker' AND email IS NOT NULL AND phone IS NOT NULL)
        ),
        CONSTRAINT users_phone_format CHECK (phone IS NULL OR phone ~ '^254[0-9]{9}$')
    )
    """,
    "CREATE UNIQUE INDEX users_email_unique ON users (lower(email)) WHERE email IS NOT NULL",
    "CREATE INDEX users_role_approval_idx ON users (role, approval_status)",
    "CREATE INDEX users_approval_decided_by_idx ON users (approval_decided_by)",
    """
    CREATE TABLE sessions (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash char(64) NOT NULL UNIQUE,
        created_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        last_seen_at timestamptz NOT NULL DEFAULT now(),
        user_agent text,
        CHECK (expires_at > created_at)
    )
    """,
    "CREATE INDEX sessions_user_idx ON sessions (user_id)",
    "CREATE INDEX sessions_expires_idx ON sessions (expires_at)",
    """
    CREATE TABLE password_resets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash char(64) NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX password_resets_user_idx ON password_resets (user_id)",
    """
    CREATE TABLE email_verifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        token_hash char(64) NOT NULL UNIQUE,
        expires_at timestamptz NOT NULL,
        used_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX email_verifications_user_idx ON email_verifications (user_id)",
    """
    CREATE TABLE seeker_profiles (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        headline text NOT NULL DEFAULT '' CHECK (length(headline) <= 200),
        summary text NOT NULL DEFAULT '' CHECK (length(summary) <= 5000),
        location text NOT NULL DEFAULT '',
        expected_salary integer CHECK (expected_salary IS NULL OR expected_salary >= 0),
        availability text NOT NULL DEFAULT 'now' CHECK (availability IN ('now','1_month','3_months')),
        completeness integer NOT NULL DEFAULT 0 CHECK (completeness BETWEEN 0 AND 100),
        years_experience numeric(4,1) NOT NULL DEFAULT 0 CHECK (years_experience >= 0),
        -- 'approved' profiles are searchable. The service sets it once the profile is complete enough.
        status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','hidden')),
        -- lower-cased skill names, kept in step with seeker_skills, for the GIN search index.
        skill_names text[] NOT NULL DEFAULT '{}',
        cv_file_id uuid,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX seeker_profiles_skills_gin ON seeker_profiles USING GIN (skill_names)",
    "CREATE INDEX seeker_profiles_search_idx ON seeker_profiles (status, availability, location)",
    """
    CREATE TABLE seeker_contacts (
        seeker_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        email text NOT NULL,
        phone text NOT NULL CHECK (phone ~ '^254[0-9]{9}$'),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE skills (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL CHECK (name = lower(btrim(name)) AND length(name) BETWEEN 1 AND 80),
        UNIQUE (name)
    )
    """,
    """
    CREATE TABLE seeker_skills (
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        skill_id uuid NOT NULL REFERENCES skills(id),
        years numeric(4,1) NOT NULL DEFAULT 0 CHECK (years BETWEEN 0 AND 60),
        PRIMARY KEY (seeker_id, skill_id)
    )
    """,
    "CREATE INDEX seeker_skills_skill_idx ON seeker_skills (skill_id)",
    """
    CREATE TABLE experiences (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        company text NOT NULL,
        title text NOT NULL,
        start_date date NOT NULL,
        end_date date,
        description text NOT NULL DEFAULT '',
        CHECK (end_date IS NULL OR end_date >= start_date)
    )
    """,
    "CREATE INDEX experiences_seeker_idx ON experiences (seeker_id)",
    """
    CREATE TABLE education (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        school text NOT NULL,
        qualification text NOT NULL,
        start_date date,
        end_date date,
        CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)
    )
    """,
    "CREATE INDEX education_seeker_idx ON education (seeker_id)",
    """
    CREATE TABLE files (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('cv','course_video','other')),
        object_key text NOT NULL UNIQUE,
        filename text NOT NULL,
        content_type text NOT NULL,
        size_bytes bigint NOT NULL CHECK (size_bytes > 0),
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','ready')),
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX files_owner_idx ON files (owner_id)",
    "ALTER TABLE seeker_profiles ADD CONSTRAINT seeker_profiles_cv_fk "
    "FOREIGN KEY (cv_file_id) REFERENCES files(id) ON DELETE SET NULL",
    "CREATE INDEX seeker_profiles_cv_idx ON seeker_profiles (cv_file_id)",
    """
    CREATE TABLE employer_profiles (
        user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        company_name text NOT NULL DEFAULT '',
        industry text NOT NULL DEFAULT '',
        size text NOT NULL DEFAULT '',
        location text NOT NULL DEFAULT '',
        website text NOT NULL DEFAULT '',
        description text NOT NULL DEFAULT '',
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    CREATE TABLE jobs (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        employer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
        description text NOT NULL DEFAULT '',
        min_experience_years numeric(4,1) NOT NULL DEFAULT 0 CHECK (min_experience_years >= 0),
        location text NOT NULL DEFAULT '',
        salary_max integer CHECK (salary_max IS NULL OR salary_max >= 0),
        status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','open','closed')),
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX jobs_employer_idx ON jobs (employer_id)",
    "CREATE INDEX jobs_open_idx ON jobs (status, created_at DESC, id)",
    """
    CREATE TABLE job_skills (
        job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        skill_id uuid NOT NULL REFERENCES skills(id),
        min_years numeric(4,1) NOT NULL DEFAULT 0 CHECK (min_years BETWEEN 0 AND 60),
        PRIMARY KEY (job_id, skill_id)
    )
    """,
    "CREATE INDEX job_skills_skill_idx ON job_skills (skill_id)",
    """
    CREATE TABLE applications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        status text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','reviewed','rejected')),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (job_id, seeker_id)
    )
    """,
    "CREATE INDEX applications_seeker_idx ON applications (seeker_id, created_at DESC)",
    """
    CREATE TABLE courses (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        title text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
        description text NOT NULL DEFAULT '',
        price_kes integer NOT NULL CHECK (price_kes >= 0),
        published boolean NOT NULL DEFAULT false,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX courses_published_idx ON courses (published, created_at DESC, id)",
    """
    CREATE TABLE lessons (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title text NOT NULL,
        position integer NOT NULL CHECK (position >= 1),
        video_file_id uuid REFERENCES files(id) ON DELETE SET NULL,
        duration_seconds integer CHECK (duration_seconds IS NULL OR duration_seconds >= 0),
        UNIQUE (course_id, position)
    )
    """,
    "CREATE INDEX lessons_video_idx ON lessons (video_file_id)",
    """
    CREATE TABLE payments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id),
        target_type text NOT NULL CHECK (target_type IN ('unlock','course')),
        target_id uuid NOT NULL,
        amount_kes integer NOT NULL CHECK (amount_kes > 0),
        phone text NOT NULL CHECK (phone ~ '^254[0-9]{9}$'),
        status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','failed','expired')),
        checkout_request_id text NOT NULL UNIQUE,
        mpesa_receipt text,
        failure_reason text,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        expires_at timestamptz NOT NULL,
        last_queried_at timestamptz,
        paid_at timestamptz,
        CHECK ((status = 'paid') = (paid_at IS NOT NULL))
    )
    """,
    "CREATE INDEX payments_user_idx ON payments (user_id, created_at DESC)",
    "CREATE INDEX payments_pending_idx ON payments (status, created_at) WHERE status = 'pending'",
    """
    CREATE TABLE unlocks (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        employer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        payment_id uuid NOT NULL REFERENCES payments(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (employer_id, seeker_id)
    )
    """,
    "CREATE INDEX unlocks_seeker_idx ON unlocks (seeker_id)",
    "CREATE INDEX unlocks_payment_idx ON unlocks (payment_id)",
    """
    CREATE TABLE enrollments (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        payment_id uuid REFERENCES payments(id),
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (user_id, course_id)
    )
    """,
    "CREATE INDEX enrollments_course_idx ON enrollments (course_id)",
    "CREATE INDEX enrollments_payment_idx ON enrollments (payment_id)",
    """
    CREATE TABLE live_classes (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        course_id uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
        title text NOT NULL,
        starts_at timestamptz NOT NULL,
        duration_minutes integer NOT NULL CHECK (duration_minutes BETWEEN 1 AND 600),
        provider_ref text,
        status text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','ended','cancelled'))
    )
    """,
    "CREATE INDEX live_classes_course_idx ON live_classes (course_id, starts_at)",
    """
    CREATE TABLE conversations (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        employer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        seeker_id uuid NOT NULL REFERENCES seeker_profiles(user_id) ON DELETE CASCADE,
        created_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE (employer_id, seeker_id)
    )
    """,
    "CREATE INDEX conversations_seeker_idx ON conversations (seeker_id)",
    """
    CREATE TABLE conversation_members (
        conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        PRIMARY KEY (conversation_id, user_id)
    )
    """,
    "CREATE INDEX conversation_members_user_idx ON conversation_members (user_id)",
    """
    CREATE TABLE messages (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        sender_id uuid NOT NULL REFERENCES users(id),
        body text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
        sent_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX messages_conversation_idx ON messages (conversation_id, sent_at DESC, id DESC)",
    "CREATE INDEX messages_sender_idx ON messages (sender_id)",
    """
    CREATE TABLE notifications (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        type text NOT NULL,
        title text NOT NULL,
        body text NOT NULL DEFAULT '',
        read_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC, id DESC)",
    """
    CREATE TABLE audit_log (
        id bigserial PRIMARY KEY,
        actor_id uuid REFERENCES users(id) ON DELETE SET NULL,
        action text NOT NULL,
        target_type text,
        target_id text,
        meta jsonb NOT NULL DEFAULT '{}'::jsonb,
        created_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    "CREATE INDEX audit_log_actor_idx ON audit_log (actor_id)",
    "CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC, id DESC)",
    """
    CREATE TABLE settings (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
    )
    """,
    """
    INSERT INTO settings (key, value) VALUES
      ('scoring_weights',
       '{"skills":40,"experience":25,"location":15,"salary":10,"quality":10}'::jsonb),
      ('unlock_price_kes', '500'::jsonb)
    """,
]

# --- functions and guards ---------------------------------------------------------------

FUNCTIONS = [
    # The only way contact details leave the database. A user may read their own.
    # Every employer view is written to audit_log here, so it cannot be skipped.
    """
    CREATE FUNCTION get_unlocked_contact(p_employer_id uuid, p_seeker_id uuid)
    RETURNS TABLE (email text, phone text)
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    BEGIN
        IF p_employer_id = p_seeker_id THEN
            RETURN QUERY SELECT c.email, c.phone FROM seeker_contacts c
                         WHERE c.seeker_id = p_seeker_id;
        ELSIF EXISTS (SELECT 1 FROM unlocks u
                      WHERE u.employer_id = p_employer_id AND u.seeker_id = p_seeker_id) THEN
            INSERT INTO audit_log (actor_id, action, target_type, target_id)
            VALUES (p_employer_id, 'contact.view', 'seeker', p_seeker_id::text);
            RETURN QUERY SELECT c.email, c.phone FROM seeker_contacts c
                         WHERE c.seeker_id = p_seeker_id;
        END IF;
    END $$
    """,
    # Writes a seeker's private contact row. Nothing can read it back except the function above.
    """
    CREATE FUNCTION upsert_seeker_contact(p_seeker_id uuid, p_email text, p_phone text)
    RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    BEGIN
        IF NOT EXISTS (SELECT 1 FROM users WHERE id = p_seeker_id AND role = 'seeker') THEN
            RAISE EXCEPTION 'not a seeker';
        END IF;
        INSERT INTO seeker_contacts (seeker_id, email, phone)
        VALUES (p_seeker_id, p_email, p_phone)
        ON CONFLICT (seeker_id) DO UPDATE
            SET email = EXCLUDED.email, phone = EXCLUDED.phone, updated_at = now();
    END $$
    """,
    # Turns a confirmed payment into an unlock or enrollment. Safe to call many times.
    """
    CREATE FUNCTION fulfil_payment(p_checkout_request_id text, p_receipt text)
    RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
    DECLARE pay payments%ROWTYPE;
    BEGIN
        SELECT * INTO pay FROM payments
        WHERE checkout_request_id = p_checkout_request_id FOR UPDATE;
        IF NOT FOUND THEN RETURN 'not_found'; END IF;
        IF pay.status = 'paid' THEN RETURN 'already_paid'; END IF;
        IF pay.status = 'failed' THEN RETURN 'failed'; END IF;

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
    """,
    # Nobody but fulfil_payment may move a payment to 'paid', or move it back out.
    """
    CREATE FUNCTION payments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
        IF NEW.status = 'paid'
           AND (TG_OP = 'INSERT' OR OLD.status <> 'paid')
           AND coalesce(current_setting('lily.fulfilling', true), '') <> 'on' THEN
            RAISE EXCEPTION 'payments can only be marked paid by fulfil_payment()';
        END IF;
        IF TG_OP = 'UPDATE' AND OLD.status = 'paid' AND (
               NEW.status <> 'paid' OR NEW.amount_kes <> OLD.amount_kes
               OR NEW.target_id <> OLD.target_id OR NEW.user_id <> OLD.user_id) THEN
            RAISE EXCEPTION 'a paid payment cannot be changed';
        END IF;
        RETURN NEW;
    END $$
    """,
    "CREATE TRIGGER payments_guard_trg BEFORE INSERT OR UPDATE ON payments "
    "FOR EACH ROW EXECUTE FUNCTION payments_guard()",
]

# --- grants -----------------------------------------------------------------------------

# Tables lily_app may read and write freely. Everything else is listed explicitly below.
APP_FULL = [
    "users",
    "sessions",
    "password_resets",
    "email_verifications",
    "seeker_profiles",
    "skills",
    "seeker_skills",
    "experiences",
    "education",
    "files",
    "employer_profiles",
    "jobs",
    "job_skills",
    "applications",
    "courses",
    "lessons",
    "live_classes",
    "conversations",
    "conversation_members",
    "messages",
    "notifications",
    "settings",
]

GRANTS = [
    "REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, lily_app, lily_readonly",
    "REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC",
    "GRANT USAGE ON SCHEMA public TO lily_app, lily_readonly",
    *[f"GRANT SELECT, INSERT, UPDATE, DELETE ON {t} TO lily_app" for t in APP_FULL],
    # Payments are never deleted; paid status is guarded by the trigger.
    "GRANT SELECT, INSERT, UPDATE ON payments TO lily_app",
    # Unlocks and enrollments are created only by fulfil_payment().
    "GRANT SELECT ON unlocks, enrollments TO lily_app",
    # The audit log is append-only. There is NO grant at all on seeker_contacts.
    "GRANT SELECT, INSERT ON audit_log TO lily_app",
    "GRANT USAGE, SELECT ON SEQUENCE audit_log_id_seq TO lily_app",
    "GRANT EXECUTE ON FUNCTION get_unlocked_contact(uuid, uuid) TO lily_app",
    "GRANT EXECUTE ON FUNCTION upsert_seeker_contact(uuid, text, text) TO lily_app",
    "GRANT EXECUTE ON FUNCTION fulfil_payment(text, text) TO lily_app",
    # Read-only reporting login: no contacts, no credential or token tables.
    "GRANT SELECT ON seeker_profiles, skills, seeker_skills, experiences, education, "
    "employer_profiles, jobs, job_skills, applications, courses, lessons, live_classes, "
    "payments, unlocks, enrollments, audit_log, settings TO lily_readonly",
    "GRANT SELECT (id, role, email_verified, approval_status, is_active, created_at) "
    "ON users TO lily_readonly",
]

TABLE_NAMES = [
    "users",
    "sessions",
    "password_resets",
    "email_verifications",
    "seeker_profiles",
    "seeker_contacts",
    "skills",
    "seeker_skills",
    "experiences",
    "education",
    "files",
    "employer_profiles",
    "jobs",
    "job_skills",
    "applications",
    "unlocks",
    "payments",
    "courses",
    "lessons",
    "enrollments",
    "live_classes",
    "conversations",
    "conversation_members",
    "messages",
    "notifications",
    "audit_log",
    "settings",
]


def upgrade() -> None:
    conn = op.get_bind()
    for statement in [*TABLES, *FUNCTIONS, *GRANTS]:
        conn.exec_driver_sql(statement)


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS payments_guard_trg ON payments")
    for fn in (
        "get_unlocked_contact(uuid, uuid)",
        "upsert_seeker_contact(uuid, text, text)",
        "fulfil_payment(text, text)",
        "payments_guard()",
    ):
        op.execute(f"DROP FUNCTION IF EXISTS {fn}")
    for table in reversed(TABLE_NAMES):
        op.execute(f"DROP TABLE IF EXISTS {table} CASCADE")
