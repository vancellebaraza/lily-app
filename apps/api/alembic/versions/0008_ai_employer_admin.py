"""AI helper for employers and admins: usage by role, new features, and the summary cache.

ai_usage gets the role of the user who made the request and three more feature names.
ai_summary_cache holds the last AI summary of a candidate for an employer and one of that
employer's jobs; input_hash is a hash of exactly the text that was sent, so a changed profile or
job makes the stored summary stale. Run as lily_migrator.
"""

from alembic import op

revision = "0008"
down_revision = "0007"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE ai_usage ADD COLUMN user_role text NOT NULL DEFAULT 'seeker' "
        "CHECK (user_role IN ('seeker','employer','admin'))"
    )
    conn.exec_driver_sql("ALTER TABLE ai_usage ALTER COLUMN user_role DROP DEFAULT")
    conn.exec_driver_sql("ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check")
    conn.exec_driver_sql(
        "ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check CHECK (feature IN "
        "('cv_review','cv_rewrite','cv_create','job_draft','candidate_summary','employer_summary'))"
    )
    conn.exec_driver_sql(
        """
        CREATE TABLE ai_summary_cache (
            employer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            seeker_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            job_id uuid NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
            input_hash text NOT NULL,
            prompt_version text NOT NULL,
            summary jsonb NOT NULL,
            created_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (employer_id, seeker_id, job_id)
        )
        """
    )
    conn.exec_driver_sql("CREATE INDEX ai_summary_cache_seeker_idx ON ai_summary_cache (seeker_id)")
    conn.exec_driver_sql("GRANT SELECT, INSERT, UPDATE ON ai_summary_cache TO lily_app")


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("DROP TABLE IF EXISTS ai_summary_cache")
    conn.exec_driver_sql(
        "DELETE FROM ai_usage WHERE feature IN ('job_draft','candidate_summary','employer_summary')"
    )
    conn.exec_driver_sql("ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_feature_check")
    conn.exec_driver_sql(
        "ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_feature_check "
        "CHECK (feature IN ('cv_review','cv_rewrite','cv_create'))"
    )
    conn.exec_driver_sql("ALTER TABLE ai_usage DROP COLUMN IF EXISTS user_role")
