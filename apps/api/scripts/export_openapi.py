"""Writes the API description to apps/api/openapi.json.

Run from apps/api:  python -m scripts.export_openapi
A test fails when the committed file is out of date, so run this after changing routes.
"""

import json
from pathlib import Path

from app.main import app

OPENAPI_PATH = Path(__file__).resolve().parent.parent / "openapi.json"


def render() -> str:
    return json.dumps(app.openapi(), indent=2, sort_keys=True) + "\n"


if __name__ == "__main__":
    OPENAPI_PATH.write_text(render(), encoding="utf-8")
    print(f"Wrote {OPENAPI_PATH}")
