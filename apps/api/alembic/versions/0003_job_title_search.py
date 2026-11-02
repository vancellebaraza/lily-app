"""Full-text search on job titles for the public job board.

A GIN index over the same expression the board query uses. Run as lily_migrator.
"""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade() -> None:
    op.get_bind().exec_driver_sql(
        "CREATE INDEX jobs_title_fts_idx ON jobs USING gin (to_tsvector('english', title))"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS jobs_title_fts_idx")
