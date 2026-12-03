"""Creates a superadmin. This is the ONLY way a superadmin account is made: no API route can.

Run on the server from apps/api:  python -m scripts.create_superadmin
It asks for the email, name, phone and password (typed, not shown). For automation set
SUPERADMIN_EMAIL, SUPERADMIN_NAME, SUPERADMIN_PHONE and SUPERADMIN_PASSWORD instead. It connects
as lily_migrator, so it needs MIGRATOR_DATABASE_URL. The audit log records superadmin.create.
"""

import asyncio
import sys

from scripts.create_admin import _ask, create_admin


def main() -> int:
    email = _ask("SUPERADMIN_EMAIL", "Superadmin email: ")
    name = _ask("SUPERADMIN_NAME", "Full name: ")
    phone = _ask("SUPERADMIN_PHONE", "Phone (254XXXXXXXXX): ")
    password = _ask("SUPERADMIN_PASSWORD", "Password (12+ characters): ", secret=True)
    try:
        result = asyncio.run(create_admin(email, name, phone, password, role="superadmin"))
    except ValueError as exc:
        print(f"Not created: {exc}")
        return 1
    print(
        "Superadmin created."
        if result == "created"
        else "An account with that email already exists."
    )
    return 0 if result == "created" else 1


if __name__ == "__main__":
    sys.exit(main())
