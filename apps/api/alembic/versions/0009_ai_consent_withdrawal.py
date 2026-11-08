"""Seekers can withdraw AI consent.

seeker_profiles.ai_consent_withdrawn_at records when. Withdrawing clears ai_consent_at and
ai_consent_version (so every AI route is refused again) and deletes the cached employer summaries
about the seeker, which needs DELETE on ai_summary_cache. Run as lily_migrator.
"""

from alembic import op

revision = "0009"
down_revision = "0008"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "ALTER TABLE seeker_profiles ADD COLUMN ai_consent_withdrawn_at timestamptz"
    )
    conn.exec_driver_sql("GRANT DELETE ON ai_summary_cache TO lily_app")


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("REVOKE DELETE ON ai_summary_cache FROM lily_app")
    conn.exec_driver_sql(
        "ALTER TABLE seeker_profiles DROP COLUMN IF EXISTS ai_consent_withdrawn_at"
    )
