"""Searchable profiles: the completeness threshold, and a backfill of existing profiles.

A seeker profile is searchable (status 'approved') when its completeness reaches
settings.searchable_min_completeness. Hidden profiles are never touched.
Run as lily_migrator.
"""

from alembic import op

revision = "0004"
down_revision = "0003"


def upgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql(
        "INSERT INTO settings (key, value) VALUES ('searchable_min_completeness', '60'::jsonb) "
        "ON CONFLICT (key) DO NOTHING"
    )
    conn.exec_driver_sql(
        "UPDATE seeker_profiles SET status = 'approved' WHERE status = 'draft' AND completeness >= "
        "(SELECT (value #>> '{}')::int FROM settings WHERE key = 'searchable_min_completeness')"
    )


def downgrade() -> None:
    op.execute("UPDATE seeker_profiles SET status = 'draft' WHERE status = 'approved'")
    op.execute("DELETE FROM settings WHERE key = 'searchable_min_completeness'")
