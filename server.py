"""ROVA SHOP launcher.

Usage:
    python server.py                     Start the storefront + admin server.
    python server.py --port 9000         Use another port.
    python server.py --host 0.0.0.0      Listen on the local network.
    python server.py --set-password X    Reset the admin password.

Render:
    Build command : pip install -r requirements.txt
    Start command : python server.py
    The server binds to 0.0.0.0 and uses the PORT environment variable automatically.
"""
import argparse
import os
import sys
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
if str(BASE_DIR) not in sys.path:
    sys.path.insert(0, str(BASE_DIR))

from rova_backend.db import init_db, set_admin_password  # noqa: E402


def main(argv=None):
    parser = argparse.ArgumentParser(description="ROVA SHOP storefront and admin server")
    default_host = os.environ.get("ROVA_HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")
    default_port = int(os.environ.get("PORT") or os.environ.get("ROVA_PORT") or "8099")
    parser.add_argument("--host", default=default_host)
    parser.add_argument("--port", type=int, default=default_port)
    parser.add_argument("--set-password", metavar="PASSWORD", help="reset the admin password and exit")
    parser.add_argument("--no-init", action="store_true", help="skip database initialisation")
    args = parser.parse_args(argv)

    if args.set_password is not None:
        if len(args.set_password) < 8:
            print("Password must be at least 8 characters.")
            return 1
        set_admin_password(args.set_password)
        return 0

    if not args.no_init:
        init_db()

    from rova_backend.http import run

    run(host=args.host, port=args.port)
    return 0


if __name__ == "__main__":
    sys.exit(main())
