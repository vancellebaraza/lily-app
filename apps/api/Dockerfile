# One image, three roles: API (default command), worker, scheduler. It also runs the migrations.
# The command for each role is in docker-compose.production.yml and docs/deploy-api.md.
FROM python:3.12-slim-bookworm AS build
RUN python -m venv /opt/venv
COPY requirements.prod.lock /tmp/requirements.prod.lock
# --no-deps: install exactly what is pinned; pip check then fails the build if anything is missing.
RUN /opt/venv/bin/pip install --no-cache-dir --no-deps -r /tmp/requirements.prod.lock \
    && /opt/venv/bin/pip check \
    && /opt/venv/bin/pip uninstall --yes pip

FROM python:3.12-slim-bookworm
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
RUN groupadd --gid 10001 lily \
    && useradd --uid 10001 --gid lily --no-create-home --shell /usr/sbin/nologin lily
WORKDIR /app
COPY --from=build /opt/venv /opt/venv
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
COPY scripts ./scripts
# Celery beat writes .celerybeat-schedule here. With the sticky bit the app user can add that file
# but cannot change, rename or delete the code.
RUN chown root:lily /app && chmod 1775 /app
USER 10001:10001
EXPOSE 8010
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8010"]
