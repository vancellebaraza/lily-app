"""Announcements: notices that admins and superadmins write and job seekers read.

- announcements: title (1 to 120 characters), body (1 to 2000), author, created_at, and removed_at
  for a soft remove. audience is fixed to 'seekers' for now (CHECK), so a later audience is a new
  value rather than a new table.
- announcement_reads: one row per (announcement, seeker) once read. Primary key on both, so
  "mark as read" twice is harmless.
- Grants: lily_app may read and add announcements and change only removed_at (soft remove); it
  may read and add reads, never change or delete them. lily_readonly reads both.

Run as lily_migrator. Both tables are new, so nothing existing is locked. Downgrade drops them.
"""

from alembic import op

revision = "0015"
down_revision = "0014"


def upgrade() -> None:
    conn = op.get_bind()
    for sql in (
        """
        CREATE TABLE announcements (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            author_id uuid NOT NULL REFERENCES users(id),
            audience text NOT NULL DEFAULT 'seekers' CHECK (audience = 'seekers'),
            title text NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
            body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
            created_at timestamptz NOT NULL DEFAULT now(),
            removed_at timestamptz
        )
        """,
        "CREATE INDEX announcements_live_idx ON announcements (created_at DESC, id DESC) "
        "WHERE removed_at IS NULL",
        "CREATE INDEX announcements_author_idx ON announcements (author_id, created_at)",
        """
        CREATE TABLE announcement_reads (
            announcement_id uuid NOT NULL REFERENCES announcements(id) ON DELETE CASCADE,
            user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            read_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (announcement_id, user_id)
        )
        """,
        "CREATE INDEX announcement_reads_user_idx ON announcement_reads (user_id)",
        "GRANT SELECT, INSERT, UPDATE (removed_at) ON announcements TO lily_app",
        "GRANT SELECT, INSERT ON announcement_reads TO lily_app",
        "GRANT SELECT ON announcements, announcement_reads TO lily_readonly",
    ):
        conn.exec_driver_sql(sql)


def downgrade() -> None:
    conn = op.get_bind()
    conn.exec_driver_sql("DROP TABLE IF EXISTS announcement_reads")
    conn.exec_driver_sql("DROP TABLE IF EXISTS announcements")
