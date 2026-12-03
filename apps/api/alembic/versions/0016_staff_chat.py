"""Staff chat: the superadmin messages one admin (a direct thread) or every admin at once.

- chat_threads: kind 'direct' (admin_id set, one per admin: UNIQUE) or 'all_admins' (admin_id
  NULL, exactly one: a unique partial index). The all_admins thread is created here.
- chat_messages: body 1 to 2000 characters. Never changed or deleted by the app.
- chat_reads: when each user last read each thread, for unread counts.
- Grants: lily_app may read and add rows in all three, and change only last_read_at in
  chat_reads; nothing in chat_messages can be changed or deleted by it. lily_readonly reads all.

Run as lily_migrator. The tables are new, so nothing existing is locked. Downgrade drops them.
"""

from alembic import op

revision = "0016"
down_revision = "0015"


def upgrade() -> None:
    conn = op.get_bind()
    for sql in (
        """
        CREATE TABLE chat_threads (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            kind text NOT NULL CHECK (kind IN ('direct', 'all_admins')),
            admin_id uuid UNIQUE REFERENCES users(id),
            created_at timestamptz NOT NULL DEFAULT now(),
            CONSTRAINT chat_threads_admin_only_direct CHECK ((kind = 'direct') = (admin_id IS NOT NULL))
        )
        """,
        "CREATE UNIQUE INDEX chat_threads_one_all_admins ON chat_threads (kind) "
        "WHERE kind = 'all_admins'",
        "INSERT INTO chat_threads (kind) VALUES ('all_admins')",
        """
        CREATE TABLE chat_messages (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            thread_id uuid NOT NULL REFERENCES chat_threads(id),
            sender_id uuid NOT NULL REFERENCES users(id),
            body text NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
            created_at timestamptz NOT NULL DEFAULT now()
        )
        """,
        "CREATE INDEX chat_messages_thread_idx ON chat_messages (thread_id, created_at DESC, id DESC)",
        "CREATE INDEX chat_messages_sender_idx ON chat_messages (sender_id, created_at)",
        """
        CREATE TABLE chat_reads (
            thread_id uuid NOT NULL REFERENCES chat_threads(id),
            user_id uuid NOT NULL REFERENCES users(id),
            last_read_at timestamptz NOT NULL DEFAULT now(),
            PRIMARY KEY (thread_id, user_id)
        )
        """,
        "GRANT SELECT, INSERT ON chat_threads, chat_messages, chat_reads TO lily_app",
        "GRANT UPDATE (last_read_at) ON chat_reads TO lily_app",
        "GRANT SELECT ON chat_threads, chat_messages, chat_reads TO lily_readonly",
    ):
        conn.exec_driver_sql(sql)


def downgrade() -> None:
    conn = op.get_bind()
    for table in ("chat_reads", "chat_messages", "chat_threads"):
        conn.exec_driver_sql(f"DROP TABLE IF EXISTS {table}")
