"""Celery app and beat schedule (payment re-check, sweep and expiry).

Run a worker and the scheduler as two processes (scripts/run-worker, scripts/run-beat). The broker
is the same Redis as the rest of the app. Task code lives in app/jobs/.
"""

import tempfile
from pathlib import Path
from typing import Any

from celery import Celery
from celery.signals import after_task_publish, setup_logging

from app.config import get_settings
from app.logging_setup import configure_logging

settings = get_settings()

celery_app = Celery(
    "lily", broker=settings.redis_url, include=["app.jobs.payments", "app.jobs.emails"]
)
celery_app.conf.update(
    timezone="UTC",
    enable_utc=True,
    task_ignore_result=True,  # nothing reads results; the database holds the truth
    task_acks_late=True,  # a job lost with a crashed worker runs again (all jobs are idempotent)
    worker_prefetch_multiplier=1,
    broker_connection_retry_on_startup=True,
    beat_schedule={
        "payments-sweep-pending": {"task": "payments.sweep", "schedule": 60.0},
        "payments-expire-stale": {"task": "payments.expire", "schedule": 60.0},
    },
)


# The scheduler's healthcheck reads this file's age (docker-compose.production.yml).
HEARTBEAT_FILE = Path(tempfile.gettempdir()) / "lily-beat-heartbeat"


@after_task_publish.connect
def _mark_published(**_: Any) -> None:
    """Runs in whichever process sent a task. In the scheduler it proves tasks reach Redis."""
    HEARTBEAT_FILE.touch()


@setup_logging.connect
def _use_our_logging(**_: Any) -> None:
    """Keep the JSON format that masks phones and secrets in worker logs too."""
    configure_logging(get_settings().log_level)
