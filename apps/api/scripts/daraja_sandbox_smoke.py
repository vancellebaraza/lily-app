"""Try the Daraja provider against Safaricom's SANDBOX with your own sandbox keys.

    python -m scripts.daraja_sandbox_smoke --check                  # sign in only, sends nothing
    python -m scripts.daraja_sandbox_smoke --phone 0712345678       # sign in, push, then query

Reads the DARAJA_* variables (and PAYMENT_CALLBACK_SECRET) from the environment or apps/api/.env.
It refuses to run unless DARAJA_ENV=sandbox. It does not touch the database, and it prints no key,
passkey, token or callback address. One run sends at most one push, and never repeats it.
"""

import argparse
import asyncio
import sys

from app.config import Settings, daraja_problems
from app.integrations.payments.base import ProviderError, PushUnconfirmed
from app.integrations.payments.daraja import DarajaConfig, DarajaProvider
from app.logging_setup import mask_phone
from app.schemas.payments import normalise_phone

QUERY_EVERY_SECONDS = 5
QUERY_TIMES = 18  # about 90 seconds


async def run(provider: DarajaProvider, phone: str | None, amount: int) -> int:
    try:
        await provider.access_token()
        print("1. Sign-in (OAuth token): OK")
        if phone is None:
            print("--check: nothing else was sent.")
            return 0
        request_id = await provider.start_push(amount_kes=amount, phone=phone, reference="smoke")
    except PushUnconfirmed as exc:
        print(f"2. Push NOT CONFIRMED: {exc}. Check the phone; do not run this again blindly.")
        return 1
    except ProviderError as exc:
        print(f"FAILED: {exc}")
        return 1
    print(f"2. STK push accepted for {mask_phone(phone)}, KES {amount}.")
    print(f"   CheckoutRequestID: {request_id}")
    print("3. Asking for the result (enter the PIN on the phone, or cancel)...")
    for _ in range(QUERY_TIMES):
        await asyncio.sleep(QUERY_EVERY_SECONDS)
        try:
            status = await provider.query_status(request_id)
        except ProviderError as exc:
            print(f"   query problem: {exc}")
            continue
        print(f"   state={status.state} failure_code={status.failure_code or '-'}")
        if status.state != "pending":
            print("The query gives no receipt or amount; the app reads those from the callback.")
            return 0
    print("Still pending when the script stopped waiting.")
    return 2


def main() -> int:
    parser = argparse.ArgumentParser(description="Daraja sandbox smoke test")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--phone", help="phone to send the sandbox prompt to")
    group.add_argument("--check", action="store_true", help="only sign in")
    parser.add_argument("--amount", type=int, default=1, help="whole KES (default 1)")
    args = parser.parse_args()

    settings = Settings()
    if settings.daraja_env != "sandbox":
        print("Refusing to run: set DARAJA_ENV=sandbox. This script never uses production.")
        return 2
    problems = daraja_problems(settings)
    if problems:
        print("Not set up:\n  - " + "\n  - ".join(problems))
        return 2
    phone = None
    if args.phone:
        try:
            phone = normalise_phone(args.phone)
        except ValueError as exc:
            print(exc)
            return 2
    if args.amount < 1:
        print("--amount must be at least 1")
        return 2
    config = DarajaConfig.from_settings(settings)
    print(f"Sandbox, mode={config.mode}, shortcode={config.business_shortcode}")
    if config.mode == "till":
        print(
            "Note: the sandbox test shortcode is a Paybill; if the push is refused, use "
            "DARAJA_MODE=paybill."
        )
    return asyncio.run(run(DarajaProvider(config), phone, args.amount))


if __name__ == "__main__":
    sys.exit(main())
