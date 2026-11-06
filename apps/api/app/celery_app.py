"""Celery app and beat schedule (payment re-check, sweep and expiry).

Run a worker and the scheduler as two processes (scripts/run-worker, scripts/run-beat). The broker
is the same Redis as the rest of the app. Task code lives in app/jobs/.
"""

from typing import Any

from celery import Celery
from celery.signals import setup_logging

from app.config import get_settings
from app.logging_setup import configure_logging

settings = get_settings()

celery_app = Celery("lily", broker=settings.redis_url, include=["app.jobs.payments"])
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


@setup_logging.connect
def _use_our_logging(**_: Any) -> None:
    """Keep the JSON format that masks phones and secrets in worker logs too."""
    configure_logging(get_settings().log_level)
