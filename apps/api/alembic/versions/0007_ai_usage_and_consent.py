"""AI helper: usage log and the seeker's consent.

ai_usage has one row per AI request: who, which feature, which model, tokens, estimated cost in
US dollars and the prompt version. status 'ok' counts against the seeker's monthly limit; 'failed'
(our side failed: provider error, unusable output) never does, but its cost still counts towards the
global budget. The app login can only read and insert rows; usage is never edited.

Consent: the time (and wording version) at which the seeker agreed to AI use, on their profile.
Run as lily_migrator.
"""

from alembic import op

revision = "0007"
down_revision = "0006"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        """
        CREATE TABLE ai_usage (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            user_id uuid NOT NULL REFERENCES users(id),
            feature text NOT NULL CHECK (feature IN ('cv_review','cv_rewrite','cv_create')),
            model text NOT NULL,
            input_tokens integer NOT NULL DEFAULT 0 CHECK (input_tokens >= 0),
            output_tokens integer NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
            cost_usd numeric(12,6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
            prompt_version text NOT NULL,
            status text NOT NULL CHECK (status IN ('ok','failed')),
            attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
            error_code text,
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """
    )
    conn.exec_driver_sql(
        "CREATE INDEX ai_usage_user_feature_idx ON ai_usage (user_id, feature, created_at)"
    )
    conn.exec_driver_sql("CREATE INDEX ai_usage_created_idx ON ai_usage (created_at)")
    conn.exec_driver_sql("GRANT SELECT, INSERT ON ai_usage TO lily_app")
    conn.exec_driver_sql(
        "ALTER TABLE seeker_profiles ADD COLUMN ai_consent_at timestamptz, "
        "ADD COLUMN ai_consent_version text, "
        "ADD CONSTRAINT seeker_ai_consent_pair_check "
        "CHECK ((ai_consent_at IS NULL) = (ai_consent_version IS NULL))"
    )


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE seeker_profiles DROP CONSTRAINT IF EXISTS seeker_ai_consent_pair_check, "
        "DROP COLUMN IF EXISTS ai_consent_version, DROP COLUMN IF EXISTS ai_consent_at"
    )
    conn.exec_driver_sql("DROP TABLE IF EXISTS ai_usage")
