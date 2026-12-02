"""Round-trip check against the real R2 bucket: upload, read back through a presigned link, delete.

Run from apps/api with the venv active:  python -m scripts.check_r2
Reads R2_* values from the environment or apps/api/.env. Never prints secrets.
"""

import sys
import uuid

import httpx

from app.config import get_settings
from app.integrations.storage.real import R2Storage


def main() -> int:
    s = get_settings()
    if s.is_production:  # production and staging
        print(f"Refusing to run the check against {s.app_env}.")
        return 2
    if s.r2_bucket != "lily-dev":
        print(f"R2_BUCKET is '{s.r2_bucket}'. This check only runs against lily-dev.")
        return 2
    try:
        storage = R2Storage(
            s.r2_account_id, s.r2_access_key_id, s.r2_secret_access_key, s.r2_bucket
        )
    except RuntimeError as exc:
        print(f"FAIL: {exc}")
        return 1

    key = f"healthcheck/{uuid.uuid4().hex}.txt"
    body = b"lily r2 check"
    try:
        put_url = storage.presign_put(key, "text/plain", len(body), expires=60)
        r = httpx.put(put_url, content=body, headers={"Content-Type": "text/plain"}, timeout=20)
        r.raise_for_status()
        print("1/3 uploaded through presigned PUT")

        r = httpx.get(storage.presign_get(key, expires=60), timeout=20)
        r.raise_for_status()
        if r.content != body:
            print("FAIL: downloaded bytes differ from what was uploaded")
            return 1
        print("2/3 read back through presigned GET, bytes match")
    except Exception as exc:
        print(f"FAIL: {type(exc).__name__}: {exc}")
        return 1
    finally:
        try:
            storage.delete(key)
            print("3/3 deleted test object")
        except Exception as exc:
            print(f"WARNING: could not delete {key}: {type(exc).__name__}")
    print("R2 OK")
    return 0


if __name__ == "__main__":
    sys.exit(main())
