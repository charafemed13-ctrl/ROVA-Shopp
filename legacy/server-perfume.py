#!/usr/bin/env python3
"""ROVA — storefront server + admin API.

Python standard library only (no pip install). Serves the existing static
site, exposes a small JSON API, and stores everything in SQLite.

Run:
    python server.py                     # http://127.0.0.1:8099
    python server.py --host 0.0.0.0 --port 8080
    python server.py --set-password "MyNewPassword!"   # reset admin login

The database lives in server/rova.db and is never served over HTTP.
"""

import argparse
import base64
import cgi
import csv
import hashlib
import hmac
import io
import json
import mimetypes
import os
import re
import secrets
import sqlite3
import sys
import traceback
import unicodedata
import urllib.parse
from datetime import datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent
SERVER_DIR = BASE_DIR / "server"
DB_PATH = Path(os.environ.get("ROVA_DB", SERVER_DIR / "rova.db"))
ALGERIA_PATH = BASE_DIR / "data" / "algeria.js"
DELIVERY_PATH = BASE_DIR / "data" / "delivery.js"

COOKIE_NAME = "rova_admin"
SESSION_TTL = 12 * 3600          # 12 hours
MAX_BODY = 64 * 1024
MAX_QTY = 10
LOGIN_WINDOW = 15 * 60
LOGIN_MAX = 8
PBKDF2_ITERATIONS = 260_000

STATUSES = ["pending", "confirmed", "preparing", "shipped", "delivered", "cancelled"]
ACTIVE_STATUSES = {"pending", "confirmed", "preparing", "shipped"}
STATUS_LABELS = {
    "pending":   {"ar": "قيد الانتظار", "fr": "En attente"},
    "confirmed": {"ar": "مؤكد",         "fr": "Confirmée"},
    "preparing": {"ar": "قيد التحضير",  "fr": "En préparation"},
    "shipped":   {"ar": "تم الشحن",     "fr": "Expédiée"},
    "delivered": {"ar": "تم التسليم",   "fr": "Livrée"},
    "cancelled": {"ar": "ملغى",         "fr": "Annulée"},
}

# --------------------------------------------------------------------------- db


def db():
    con = sqlite3.connect(str(DB_PATH), timeout=15)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA busy_timeout = 15000")
    return con


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str():
    return datetime.now().strftime("%Y-%m-%d")


def init_db():
    SERVER_DIR.mkdir(parents=True, exist_ok=True)
    con = db()
    con.execute("PRAGMA journal_mode = WAL")
    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS products (
            id            INTEGER PRIMARY KEY,
            slug          TEXT UNIQUE NOT NULL,
            name_ar       TEXT NOT NULL,
            name_fr       TEXT NOT NULL,
            price         INTEGER NOT NULL CHECK (price >= 0),
            initial_stock INTEGER NOT NULL DEFAULT 0 CHECK (initial_stock >= 0),
            sold          INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
            reserved      INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
            low_stock     INTEGER NOT NULL DEFAULT 5 CHECK (low_stock >= 0),
            active        INTEGER NOT NULL DEFAULT 1,
            sort          INTEGER NOT NULL DEFAULT 0,
            updated_at    TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS orders (
            id            INTEGER PRIMARY KEY,
            ref           TEXT UNIQUE NOT NULL,
            customer_name TEXT NOT NULL,
            email         TEXT NOT NULL,
            phone         TEXT NOT NULL,
            wilaya_code   TEXT NOT NULL,
            wilaya_name   TEXT NOT NULL,
            wilaya_name_ar TEXT NOT NULL,
            commune       TEXT NOT NULL,
            commune_fr    TEXT NOT NULL,
            delivery_type TEXT NOT NULL CHECK (delivery_type IN ('home', 'desk')),
            address       TEXT NOT NULL DEFAULT '',
            notes         TEXT NOT NULL DEFAULT '',
            subtotal      INTEGER NOT NULL,
            delivery_fee  INTEGER NOT NULL,
            total         INTEGER NOT NULL,
            status        TEXT NOT NULL DEFAULT 'pending',
            lang          TEXT NOT NULL DEFAULT 'ar',
            ip            TEXT NOT NULL DEFAULT '',
            created_at    TEXT NOT NULL,
            updated_at    TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS order_items (
            id         INTEGER PRIMARY KEY,
            order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
            product_id INTEGER NOT NULL REFERENCES products(id),
            color      TEXT NOT NULL,
            qty        INTEGER NOT NULL CHECK (qty > 0),
            unit_price INTEGER NOT NULL,
            line_total INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS stock_movements (
            id            INTEGER PRIMARY KEY,
            product_id    INTEGER NOT NULL REFERENCES products(id),
            order_id      INTEGER REFERENCES orders(id),
            kind          TEXT NOT NULL,
            qty           INTEGER NOT NULL,
            initial_after INTEGER NOT NULL,
            sold_after    INTEGER NOT NULL,
            reserved_after INTEGER NOT NULL,
            note          TEXT NOT NULL DEFAULT '',
            created_at    TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
            key   TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS admin_users (
            id            INTEGER PRIMARY KEY,
            username      TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            created_at    TEXT NOT NULL,
            updated_at    TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sessions (
            token_hash TEXT PRIMARY KEY,
            csrf       TEXT NOT NULL,
            created_at TEXT NOT NULL,
            expires_at TEXT NOT NULL,
            ip         TEXT NOT NULL DEFAULT ''
        );

        CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
        CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
        CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
        CREATE INDEX IF NOT EXISTS idx_items_product ON order_items(product_id);
        CREATE INDEX IF NOT EXISTS idx_moves_product ON stock_movements(product_id);
        """
    )
    now = now_str()
    for slug, name_ar, name_fr, sort in (
        ("noir", "ROVA نوار", "ROVA Noir", 1),
        ("blanc", "ROVA بلان", "ROVA Blanc", 2),
    ):
        con.execute(
            """INSERT OR IGNORE INTO products
               (slug, name_ar, name_fr, price, initial_stock, sold, reserved,
                low_stock, active, sort, updated_at)
               VALUES (?, ?, ?, 4000, 100, 0, 0, 5, 1, ?, ?)""",
            (slug, name_ar, name_fr, sort, now),
        )
    con.execute("INSERT OR IGNORE INTO settings (key, value) VALUES ('pair_discount', '1000')")

    # --- migrations for the extended admin / CMS features -----------------
    def _add_column(table, column, ddl):
        cols = [r[1] for r in con.execute("PRAGMA table_info(" + table + ")").fetchall()]
        if column not in cols:
            con.execute("ALTER TABLE " + table + " ADD COLUMN " + column + " " + ddl)

    _add_column("products", "description_ar", "TEXT NOT NULL DEFAULT ''")
    _add_column("products", "description_fr", "TEXT NOT NULL DEFAULT ''")
    _add_column("products", "promo_price", "INTEGER")
    _add_column("products", "category", "TEXT NOT NULL DEFAULT 'perfume'")
    _add_column("products", "variant_color", "TEXT NOT NULL DEFAULT ''")
    _add_column("products", "image", "TEXT NOT NULL DEFAULT ''")
    _add_column("products", "created_at", "TEXT NOT NULL DEFAULT ''")
    con.execute("UPDATE products SET created_at = COALESCE(NULLIF(created_at, ''), updated_at) WHERE created_at = '' OR created_at IS NULL")

    con.executescript(
        """
        CREATE TABLE IF NOT EXISTS site_settings (
            key        TEXT PRIMARY KEY,
            value      TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL
        );
        """
    )

    (BASE_DIR / "uploads").mkdir(parents=True, exist_ok=True)

    now = now_str()
    site_defaults = {
        "brand_name": "ROVA",
        "logo_url": "",
        "primary_color": "#0b0b0c",
        "accent_color": "#c8ab79",
        "whatsapp": "213665638290",
        "phone_display": "+213 665 638 290",
        "email": "charafemed13@gmail.com",
        "instagram": "ROVA_Parfume",
        "facebook": "",
        "footer_text_ar": "ROVA علامة عطور جزائرية تصنع توقيعاً هادئاً.",
        "footer_text_fr": "ROVA, une signature olfactive algérienne.",
        "copyright": "© 2026 ROVA. Tous droits réservés.",
        "hero_eyebrow_ar": "مجموعة 2026",
        "hero_eyebrow_fr": "Collection 2026",
        "hero_title1_ar": "عطرُ الحضور",
        "hero_title1_fr": "Le parfum de la présence",
        "hero_title2_ar": "بين النور والعتمة",
        "hero_title2_fr": "Entre lumière et ombre",
        "hero_text_ar": "زجاجتان، شخصيتان، وأثرٌ واحد لا يُنسى.",
        "hero_text_fr": "Deux flacons, deux personnalités, une empreinte inoubliable.",
        "hero_image": "",
        "promo_banner_ar": "",
        "promo_banner_fr": "",
        "featured_products": "noir,blanc",
    }
    for key, value in site_defaults.items():
        con.execute(
            "INSERT OR IGNORE INTO site_settings (key, value, updated_at) VALUES (?, ?, ?)",
            (key, value, now),
        )

    con.commit()
    con.close()


# ---------------------------------------------------------------------- pricing

def load_algeria():
    """Return {code: {'fr':..,'ar':..,'communes':{folded: canonical_fr}}}."""
    with open(ALGERIA_PATH, encoding="utf-8") as fh:
        raw = fh.read()
    raw = raw[raw.index("{"):].rstrip().rstrip(";")
    data = json.loads(raw)
    out = {}
    for w in data["wilayas"]:
        communes = {}
        for c in w["communes"]:
            communes[fold(c["fr"])] = c["fr"]
        out[w["code"]] = {"fr": w["fr"], "ar": w["ar"], "communes": communes}
    return out


def load_delivery():
    with open(DELIVERY_PATH, encoding="utf-8") as fh:
        raw = fh.read()
    raw = re.sub(r"/\*.*?\*/", "", raw, flags=re.S)
    raw = re.sub(r"//[^\n]*", "", raw)
    raw = raw[raw.index("{"):].rstrip().rstrip(";")
    return json.loads(raw)


def fold(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(ch for ch in value if not unicodedata.combining(ch))
    return re.sub(r"\s+", " ", value).strip().casefold()


ALGERIA = load_algeria()
DELIVERY = load_delivery()


def delivery_fee(code, kind):
    if not DELIVERY.get("enabled", True):
        return 0
    row = DELIVERY["fees"].get(code)
    if not row:
        return int(DELIVERY.get("fallback", {}).get(kind, 0))
    return int(row.get(kind, 0))


def pair_discount(con):
    row = con.execute("SELECT value FROM settings WHERE key = 'pair_discount'").fetchone()
    try:
        return max(0, int(row["value"]))
    except Exception:
        return 1000


def line_total(qty, unit, discount):
    pair = max(0, unit * 2 - discount)
    return (qty // 2) * pair + (qty % 2) * unit


# ------------------------------------------------------------------------ auth

def b64(raw):
    return base64.b64encode(raw).decode("ascii")


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return "pbkdf2_sha256${}${}${}".format(PBKDF2_ITERATIONS, b64(salt), b64(digest))


def verify_password(password, stored):
    try:
        algo, iterations, salt_b64, digest_b64 = stored.split("$")
        if algo != "pbkdf2_sha256":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), base64.b64decode(salt_b64), int(iterations)
        )
        return hmac.compare_digest(digest, base64.b64decode(digest_b64))
    except Exception:
        return False


def set_admin_password(password):
    if len(password) < 8:
        raise SystemExit("Password must be at least 8 characters.")
    init_db()
    con = db()
    now = now_str()
    existing = con.execute("SELECT id FROM admin_users WHERE username = 'admin'").fetchone()
    if existing:
        con.execute(
            "UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(password), now, existing["id"]),
        )
    else:
        con.execute(
            "INSERT INTO admin_users (username, password_hash, created_at, updated_at) VALUES ('admin', ?, ?, ?)",
            (hash_password(password), now, now),
        )
    con.execute("DELETE FROM sessions")
    con.commit()
    con.close()


def ensure_admin():
    con = db()
    row = con.execute("SELECT id FROM admin_users LIMIT 1").fetchone()
    con.close()
    if row:
        return None
    password = os.environ.get("ROVA_ADMIN_PASSWORD") or secrets.token_urlsafe(12)
    set_admin_password(password)
    return password


def token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


# ------------------------------------------------------------------------ http

class ApiError(Exception):
    def __init__(self, status, code, extra=None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.extra = extra or {}


LOGIN_ATTEMPTS = {}


def login_allowed(ip):
    now = datetime.now()
    stamps = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < timedelta(seconds=LOGIN_WINDOW)]
    LOGIN_ATTEMPTS[ip] = stamps
    return len(stamps) < LOGIN_MAX


def login_failed(ip):
    LOGIN_ATTEMPTS.setdefault(ip, []).append(datetime.now())


class App(BaseHTTPRequestHandler):
    server_version = "ROVA/1.0"
    protocol_version = "HTTP/1.1"

    # ------------------------------------------------------------------ utils
    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (datetime.now().strftime("%H:%M:%S"), fmt % args))

    def send_bytes(self, body, status=200, ctype="application/octet-stream", headers=None):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("X-Frame-Options", "DENY")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, obj, status=200, headers=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        hdrs = {"Cache-Control": "no-store"}
        hdrs.update(headers or {})
        self.send_bytes(body, status, "application/json; charset=utf-8", hdrs)

    def redirect(self, location):
        self.send_response(302)
        self.send_header("Location", location)
        self.send_header("Content-Length", "0")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "invalid_body")
        if length <= 0 or length > MAX_BODY:
            raise ApiError(400, "invalid_body")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise ApiError(400, "invalid_json")
        if not isinstance(data, dict):
            raise ApiError(400, "invalid_json")
        return data

    def client_ip(self):
        forwarded = self.headers.get("X-Forwarded-For")
        if forwarded:
            return forwarded.split(",")[0].strip()
        return self.client_address[0] if self.client_address else ""

    def cookie_token(self):
        raw = self.headers.get("Cookie")
        if not raw:
            return None
        try:
            jar = SimpleCookie()
            jar.load(raw)
            morsel = jar.get(COOKIE_NAME)
            return morsel.value if morsel else None
        except Exception:
            return None

    def session(self):
        token = self.cookie_token()
        if not token:
            return None
        con = db()
        try:
            row = con.execute(
                "SELECT * FROM sessions WHERE token_hash = ?", (token_hash(token),)
            ).fetchone()
        finally:
            con.close()
        if not row:
            return None
        if row["expires_at"] < now_str():
            con = db()
            con.execute("DELETE FROM sessions WHERE token_hash = ?", (row["token_hash"],))
            con.commit()
            con.close()
            return None
        return row

    def require_admin(self, mutating=False):
        sess = self.session()
        if not sess:
            raise ApiError(401, "unauthorized")
        if mutating:
            csrf = self.headers.get("X-CSRF-Token") or ""
            if not hmac.compare_digest(csrf, sess["csrf"]):
                raise ApiError(403, "csrf")
            origin = self.headers.get("Origin")
            if origin:
                host = self.headers.get("Host") or ""
                if urllib.parse.urlsplit(origin).netloc != host:
                    raise ApiError(403, "origin")
        return sess

    def is_https(self):
        return (self.headers.get("X-Forwarded-Proto") or "").lower() == "https"

    def session_cookie(self, token):
        parts = [
            "{}={}".format(COOKIE_NAME, token),
            "Path=/",
            "HttpOnly",
            "SameSite=Strict",
            "Max-Age={}".format(SESSION_TTL),
        ]
        if self.is_https():
            parts.append("Secure")
        return "; ".join(parts)

    def clear_cookie(self):
        return "{}={}; Path=/; HttpOnly; SameSite=Strict; Max-Age=0".format(COOKIE_NAME, "")

    # ------------------------------------------------------------- GET / HEAD
    def do_GET(self):
        self.dispatch("GET")

    def do_HEAD(self):
        self.dispatch("HEAD")

    def do_POST(self):
        self.dispatch("POST")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def do_DELETE(self):
        self.dispatch("DELETE")

    def dispatch(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(parsed.path)
        query = urllib.parse.parse_qs(parsed.query)
        try:
            if path == "/api" or path.startswith("/api/"):
                self.handle_api(method, path, query)
            elif method in ("GET", "HEAD"):
                self.serve_static(path)
            else:
                raise ApiError(405, "method_not_allowed")
        except ApiError as exc:
            payload = {"error": exc.code}
            payload.update(exc.extra)
            self.send_json(payload, exc.status)
        except BrokenPipeError:
            pass
        except Exception:
            traceback.print_exc()
            try:
                self.send_json({"error": "server_error"}, 500)
            except Exception:
                pass

    # ------------------------------------------------------------------- API
    def handle_api(self, method, path, query):
        if path == "/api/health" and method == "GET":
            return self.send_json({"ok": True, "time": now_str()})

        if path == "/api/public/config" and method == "GET":
            return self.public_config()

        if path == "/api/orders" and method == "POST":
            return self.create_order()

        if path == "/api/admin/login" and method == "POST":
            return self.admin_login()

        if path == "/api/admin/logout" and method == "POST":
            self.require_admin(mutating=True)
            con = db()
            con.execute("DELETE FROM sessions WHERE token_hash = ?", (self.session()["token_hash"],))
            con.commit()
            con.close()
            return self.send_json({"ok": True}, headers={"Set-Cookie": self.clear_cookie()})

        if path == "/api/admin/session" and method == "GET":
            sess = self.require_admin()
            return self.send_json({"ok": True, "csrf": sess["csrf"], "expires": sess["expires_at"]})

        if path == "/api/admin/overview" and method == "GET":
            self.require_admin()
            return self.overview()

        if path == "/api/admin/orders" and method == "GET":
            self.require_admin()
            return self.list_orders(query)

        if path == "/api/admin/orders.csv" and method == "GET":
            self.require_admin()
            return self.orders_csv(query)

        match = re.fullmatch(r"/api/admin/orders/(\d+)", path)
        if match and method == "GET":
            self.require_admin()
            return self.get_order(int(match.group(1)))

        if match and method == "PATCH":
            self.require_admin(mutating=True)
            return self.update_order_status(int(match.group(1)))

        if path == "/api/admin/products" and method == "GET":
            self.require_admin()
            return self.list_products()

        if path == "/api/admin/products" and method == "POST":
            self.require_admin(mutating=True)
            return self.create_product()

        match = re.fullmatch(r"/api/admin/products/(\d+)", path)
        if match and method == "PATCH":
            self.require_admin(mutating=True)
            return self.update_product(int(match.group(1)))

        if match and method == "DELETE":
            self.require_admin(mutating=True)
            return self.delete_product(int(match.group(1)))

        match = re.fullmatch(r"/api/admin/products/(\d+)/stock", path)
        if match and method == "POST":
            self.require_admin(mutating=True)
            return self.adjust_stock(int(match.group(1)))

        if path == "/api/admin/upload" and method == "POST":
            self.require_admin(mutating=True)
            return self.upload_file()

        if path == "/api/public/site" and method == "GET":
            return self.public_site()

        if path == "/api/admin/site" and method == "GET":
            self.require_admin()
            return self.admin_site()

        if path == "/api/admin/site" and method == "PATCH":
            self.require_admin(mutating=True)
            return self.update_site()

        if path == "/api/admin/customers" and method == "GET":
            self.require_admin()
            return self.list_customers()

        if path == "/api/admin/stock-movements" and method == "GET":
            self.require_admin()
            return self.stock_movements(query)

        if path == "/api/admin/analytics" and method == "GET":
            self.require_admin()
            return self.analytics(query)

        if path == "/api/admin/settings" and method == "PATCH":
            self.require_admin(mutating=True)
            return self.update_settings()

        if path == "/api/admin/password" and method == "POST":
            self.require_admin(mutating=True)
            return self.change_password()

        raise ApiError(404, "not_found")

    # -------------------------------------------------------------- public API
    def public_config(self):
        con = db()
        rows = con.execute("SELECT * FROM products ORDER BY sort, id").fetchall()
        discount = pair_discount(con)
        con.close()
        products = {}
        for row in rows:
            available = max(0, row["initial_stock"] - row["sold"] - row["reserved"])
            products[row["slug"]] = {
                "slug": row["slug"],
                "name": row["name_fr"],
                "price": row["price"],
                "available": available,
                "active": bool(row["active"]),
            }
        self.send_json(
            {
                "currency": "DZD",
                "pairDiscount": discount,
                "maxQty": MAX_QTY,
                "products": products,
                "delivery": {"enabled": bool(DELIVERY.get("enabled", True)), "freeOver": DELIVERY.get("freeOver")},
            }
        )

    # ------------------------------------------------------------ order create
    def create_order(self):
        data = self.read_json()
        name = clean_text(data.get("name"), 80)
        email = clean_text(data.get("email"), 120)
        phone = normalize_phone(data.get("phone"))
        code = clean_text(data.get("wilayaCode"), 2)
        commune_fr = clean_text(data.get("communeFr") or data.get("commune"), 80)
        delivery_type = data.get("deliveryType")
        address = clean_text(data.get("address"), 300)
        notes = clean_text(data.get("notes"), 500)
        lang = "fr" if data.get("lang") == "fr" else "ar"

        if not (2 <= len(name) <= 80) or re.fullmatch(r"[\d\s]+", name):
            raise ApiError(422, "invalid_name")
        if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", email):
            raise ApiError(422, "invalid_email")
        if not re.fullmatch(r"0[567]\d{8}", phone):
            raise ApiError(422, "invalid_phone")
        wilaya = ALGERIA.get(code)
        if not wilaya:
            raise ApiError(422, "invalid_wilaya")
        commune = wilaya["communes"].get(fold(commune_fr))
        if not commune:
            raise ApiError(422, "invalid_commune")
        if delivery_type not in ("home", "desk"):
            raise ApiError(422, "invalid_delivery")
        if delivery_type == "home" and len(address) < 5:
            raise ApiError(422, "invalid_address")

        items = data.get("items")
        if not isinstance(items, dict):
            raise ApiError(422, "invalid_items")
        wanted = {}
        for slug in ("noir", "blanc"):
            try:
                qty = int(items.get(slug, 0) or 0)
            except Exception:
                raise ApiError(422, "invalid_items")
            if qty < 0 or qty > MAX_QTY:
                raise ApiError(422, "invalid_items")
            if qty:
                wanted[slug] = qty
        if not wanted:
            raise ApiError(422, "empty_order")

        ip = self.client_ip()
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            rows = {r["slug"]: r for r in con.execute("SELECT * FROM products").fetchall()}
            discount = pair_discount(con)
            lines = []
            subtotal = 0
            for slug, qty in wanted.items():
                product = rows.get(slug)
                if not product or not product["active"]:
                    raise ApiError(409, "unavailable", {"product": slug})
                available = product["initial_stock"] - product["sold"] - product["reserved"]
                if qty > available:
                    raise ApiError(
                        409, "out_of_stock", {"product": slug, "available": max(0, available)}
                    )
                unit = product["price"]
                total = line_total(qty, unit, discount)
                saving = qty * unit - total
                lines.append(
                    {
                        "product": product,
                        "slug": slug,
                        "qty": qty,
                        "unit": unit,
                        "total": total,
                        "saving": saving,
                    }
                )
                subtotal += total

            fee = delivery_fee(code, delivery_type)
            free_over = DELIVERY.get("freeOver")
            if free_over and subtotal >= int(free_over):
                fee = 0
            total = subtotal + fee
            ref = self.new_ref(con)
            now = now_str()
            cur = con.execute(
                """INSERT INTO orders
                   (ref, customer_name, email, phone, wilaya_code, wilaya_name,
                    wilaya_name_ar, commune, commune_fr, delivery_type, address,
                    notes, subtotal, delivery_fee, total, status, lang, ip,
                    created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)""",
                (
                    ref, name, email, phone, code, wilaya["fr"], wilaya["ar"],
                    commune, commune, delivery_type, address, notes, subtotal, fee,
                    total, lang, ip, now, now,
                ),
            )
            order_id = cur.lastrowid
            for line in lines:
                product = line["product"]
                con.execute(
                    """INSERT INTO order_items
                       (order_id, product_id, color, qty, unit_price, line_total)
                       VALUES (?, ?, ?, ?, ?, ?)""",
                    (order_id, product["id"], line["slug"], line["qty"], line["unit"], line["total"]),
                )
                con.execute(
                    "UPDATE products SET reserved = reserved + ?, updated_at = ? WHERE id = ?",
                    (line["qty"], now, product["id"]),
                )
                con.execute(
                    """INSERT INTO stock_movements
                       (product_id, order_id, kind, qty, initial_after, sold_after,
                        reserved_after, note, created_at)
                       VALUES (?, ?, 'reserve', ?, ?, ?, ?, ?, ?)""",
                    (
                        product["id"], order_id, line["qty"], product["initial_stock"],
                        product["sold"], product["reserved"] + line["qty"],
                        "Order " + ref, now,
                    ),
                )
            con.commit()
        except ApiError:
            con.rollback()
            raise
        except Exception:
            con.rollback()
            raise
        finally:
            con.close()

        order = {
            "ref": ref,
            "date": now,
            "name": name,
            "phone": phone,
            "email": email,
            "wilayaCode": code,
            "wilayaName": wilaya["fr"],
            "wilayaNameAr": wilaya["ar"],
            "wilayaLabel": code + " — " + (wilaya["fr"] if lang == "fr" else wilaya["ar"]),
            "commune": commune,
            "communeFr": commune,
            "deliveryType": delivery_type,
            "address": address,
            "notes": notes,
            "lines": [
                {
                    "color": line["slug"],
                    "qty": line["qty"],
                    "total": line["total"],
                    "saving": line["saving"],
                    "unitPrice": line["unit"],
                }
                for line in lines
            ],
            "productsTotal": subtotal,
            "savings": sum(line["saving"] for line in lines),
            "delivery": fee,
            "total": total,
            "status": "pending",
            "lang": lang,
        }
        self.send_json({"ok": True, "order": order}, 201)

    def new_ref(self, con):
        for _ in range(20):
            ref = "ROVA-{}-{}".format(datetime.now().strftime("%y%m%d"), secrets.randbelow(9000) + 1000)
            if not con.execute("SELECT 1 FROM orders WHERE ref = ?", (ref,)).fetchone():
                return ref
        return "ROVA-{}-{}".format(datetime.now().strftime("%y%m%d%H%M%S"), secrets.randbelow(900) + 100)

    # ----------------------------------------------------------------- admin
    def admin_login(self):
        ip = self.client_ip()
        if not login_allowed(ip):
            raise ApiError(429, "too_many_attempts")
        data = self.read_json()
        username = clean_text(data.get("username") or "admin", 40)
        password = str(data.get("password") or "")
        con = db()
        user = con.execute(
            "SELECT * FROM admin_users WHERE username = ?", (username,)
        ).fetchone()
        con.close()
        if not user or not verify_password(password, user["password_hash"]):
            login_failed(ip)
            raise ApiError(401, "bad_credentials")
        LOGIN_ATTEMPTS.pop(ip, None)
        token = secrets.token_urlsafe(32)
        csrf = secrets.token_urlsafe(24)
        created = now_str()
        expires = (datetime.now() + timedelta(seconds=SESSION_TTL)).strftime("%Y-%m-%d %H:%M:%S")
        con = db()
        con.execute(
            "INSERT INTO sessions (token_hash, csrf, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)",
            (token_hash(token), csrf, created, expires, ip),
        )
        con.execute("DELETE FROM sessions WHERE expires_at < ?", (created,))
        con.commit()
        con.close()
        self.send_json(
            {"ok": True, "csrf": csrf, "expires": expires},
            headers={"Set-Cookie": self.session_cookie(token)},
        )

    def overview(self):
        con = db()
        counts = {status: 0 for status in STATUSES}
        for row in con.execute("SELECT status, COUNT(*) AS n FROM orders GROUP BY status"):
            counts[row["status"]] = row["n"]
        revenue = con.execute(
            "SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status <> 'cancelled'"
        ).fetchone()["v"]
        delivered_revenue = con.execute(
            "SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status = 'delivered'"
        ).fetchone()["v"]
        today = today_str()
        today_revenue = con.execute(
            "SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status <> 'cancelled' AND date(created_at) = ?",
            (today,),
        ).fetchone()["v"]
        today_orders = con.execute(
            "SELECT COUNT(*) AS n FROM orders WHERE date(created_at) = ?", (today,)
        ).fetchone()["n"]
        units_sold = con.execute(
            "SELECT COALESCE(SUM(oi.qty), 0) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status = 'delivered'"
        ).fetchone()["n"]
        units_ordered = con.execute(
            "SELECT COALESCE(SUM(oi.qty), 0) AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status <> 'cancelled'"
        ).fetchone()["n"]
        products = con.execute("SELECT * FROM products ORDER BY sort, id").fetchall()
        reserved = sum(p["reserved"] for p in products)
        available = sum(max(0, p["initial_stock"] - p["sold"] - p["reserved"]) for p in products)
        total_stock = sum(p["initial_stock"] for p in products)
        best = con.execute(
            """SELECT p.slug, p.name_fr, COALESCE(SUM(oi.qty), 0) AS units,
                      COALESCE(SUM(oi.line_total), 0) AS revenue
               FROM order_items oi
               JOIN orders o ON o.id = oi.order_id
               JOIN products p ON p.id = oi.product_id
               WHERE o.status <> 'cancelled'
               GROUP BY p.id ORDER BY units DESC, revenue DESC LIMIT 1"""
        ).fetchone()
        # Revenue growth: last 7 days vs the 7 days before.
        week = con.execute(
            "SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status <> 'cancelled' AND date(created_at) >= date('now', '-6 days')"
        ).fetchone()["v"]
        prev = con.execute(
            """SELECT COALESCE(SUM(total), 0) AS v FROM orders
               WHERE status <> 'cancelled'
                 AND date(created_at) >= date('now', '-13 days')
                 AND date(created_at) < date('now', '-6 days')"""
        ).fetchone()["v"]
        growth = round(((week - prev) / prev) * 100, 1) if prev else (100.0 if week else 0.0)
        con.close()
        product_rows = [product_dict(p) for p in products]
        total_orders = sum(counts.values())
        self.send_json(
            {
                "orders": {
                    "total": total_orders,
                    "pending": counts["pending"],
                    "confirmed": counts["confirmed"],
                    "preparing": counts["preparing"],
                    "shipped": counts["shipped"],
                    "delivered": counts["delivered"],
                    "cancelled": counts["cancelled"],
                },
                "revenue": {
                    "total": revenue,
                    "delivered": delivered_revenue,
                    "today": today_revenue,
                    "average": round(revenue / total_orders, 2) if total_orders else 0,
                    "growth": growth,
                },
                "units": {
                    "sold": units_sold,
                    "ordered": units_ordered,
                    "reserved": reserved,
                    "available": available,
                    "total_stock": total_stock,
                },
                "sales_pct": round((units_sold / total_stock) * 100, 1) if total_stock else 0,
                "today_orders": today_orders,
                "best_seller": dict(best) if best else None,
                "low_stock": [p for p in product_rows if p["available"] <= p["low_stock"]],
                "products": product_rows,
                "status_labels": STATUS_LABELS,
            }
        )

    def list_orders(self, query):
        q = (query.get("q") or [""])[0].strip()
        status = (query.get("status") or [""])[0].strip()
        sort = (query.get("sort") or ["date_desc"])[0]
        try:
            limit = min(100, max(1, int((query.get("limit") or ["50"])[0])))
            offset = max(0, int((query.get("offset") or ["0"])[0]))
        except ValueError:
            raise ApiError(422, "invalid_paging")
        where = []
        params = []
        if q:
            like = "%" + q + "%"
            where.append(
                "(customer_name LIKE ? OR phone LIKE ? OR email LIKE ? OR ref LIKE ? OR commune LIKE ? OR wilaya_name LIKE ?)"
            )
            params.extend([like] * 6)
        if status in STATUSES:
            where.append("status = ?")
            params.append(status)
        clause = (" WHERE " + " AND ".join(where)) if where else ""
        order_by = {
            "date_desc": "created_at DESC, id DESC",
            "date_asc": "created_at ASC, id ASC",
            "total_desc": "total DESC",
            "total_asc": "total ASC",
            "name": "customer_name COLLATE NOCASE ASC",
        }.get(sort, "created_at DESC, id DESC")
        con = db()
        total = con.execute("SELECT COUNT(*) AS n FROM orders" + clause, params).fetchone()["n"]
        rows = con.execute(
            "SELECT * FROM orders" + clause + " ORDER BY " + order_by + " LIMIT ? OFFSET ?",
            params + [limit, offset],
        ).fetchall()
        items = {}
        if rows:
            ids = [r["id"] for r in rows]
            marks = ",".join("?" * len(ids))
            for it in con.execute(
                "SELECT * FROM order_items WHERE order_id IN (" + marks + ")", ids
            ):
                items.setdefault(it["order_id"], []).append(dict(it))
        con.close()
        orders = []
        for row in rows:
            order = dict(row)
            order["items"] = items.get(row["id"], [])
            order["status_label"] = STATUS_LABELS.get(row["status"], {})
            orders.append(order)
        self.send_json({"ok": True, "total": total, "orders": orders, "statuses": STATUSES})

    def get_order(self, order_id):
        con = db()
        row = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if not row:
            con.close()
            raise ApiError(404, "not_found")
        items = [
            dict(it)
            for it in con.execute("SELECT * FROM order_items WHERE order_id = ?", (order_id,))
        ]
        con.close()
        order = dict(row)
        order["items"] = items
        order["status_label"] = STATUS_LABELS.get(row["status"], {})
        self.send_json({"ok": True, "order": order})

    def update_order_status(self, order_id):
        data = self.read_json()
        new_status = data.get("status")
        if new_status not in STATUSES:
            raise ApiError(422, "invalid_status")
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            order = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if not order:
                raise ApiError(404, "not_found")
            old_status = order["status"]
            if old_status == new_status:
                con.rollback()
                return self.send_json({"ok": True, "status": new_status, "unchanged": True})
            items = con.execute(
                """SELECT oi.*, p.initial_stock, p.sold, p.reserved
                   FROM order_items oi JOIN products p ON p.id = oi.product_id
                   WHERE oi.order_id = ?""",
                (order_id,),
            ).fetchall()
            now = now_str()
            for item in items:
                qty = item["qty"]
                old_active = old_status in ACTIVE_STATUSES
                old_sold = old_status == "delivered"
                new_active = new_status in ACTIVE_STATUSES
                new_sold = new_status == "delivered"
                d_reserved = (1 if new_active else 0) - (1 if old_active else 0)
                d_sold = (1 if new_sold else 0) - (1 if old_sold else 0)
                if d_reserved > 0:
                    available = item["initial_stock"] - item["sold"] - item["reserved"]
                    if qty > available:
                        raise ApiError(
                            409,
                            "out_of_stock",
                            {"product": item["color"], "available": max(0, available)},
                        )
                # Direct sale without a prior reservation (e.g. cancelled -> delivered)
                # must still consume available stock to prevent overselling.
                if d_sold > 0 and d_reserved == 0:
                    available = item["initial_stock"] - item["sold"] - item["reserved"]
                    if qty > available:
                        raise ApiError(
                            409,
                            "out_of_stock",
                            {"product": item["color"], "available": max(0, available)},
                        )
                new_reserved = item["reserved"] + d_reserved * qty
                new_sold_qty = item["sold"] + d_sold * qty
                if new_reserved < 0 or new_sold_qty < 0:
                    raise ApiError(409, "stock_conflict")
                con.execute(
                    "UPDATE products SET reserved = ?, sold = ?, updated_at = ? WHERE id = ?",
                    (new_reserved, new_sold_qty, now, item["product_id"]),
                )
                if d_reserved:
                    kind = "reserve" if d_reserved > 0 else "release"
                    con.execute(
                        """INSERT INTO stock_movements
                           (product_id, order_id, kind, qty, initial_after, sold_after,
                            reserved_after, note, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            item["product_id"], order_id, kind, d_reserved * qty,
                            item["initial_stock"], new_sold_qty, new_reserved,
                            "{} → {}".format(old_status, new_status), now,
                        ),
                    )
                if d_sold:
                    kind = "sale" if d_sold > 0 else "return"
                    con.execute(
                        """INSERT INTO stock_movements
                           (product_id, order_id, kind, qty, initial_after, sold_after,
                            reserved_after, note, created_at)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                        (
                            item["product_id"], order_id, kind, d_sold * qty,
                            item["initial_stock"], new_sold_qty, new_reserved,
                            "{} → {}".format(old_status, new_status), now,
                        ),
                    )
            con.execute(
                "UPDATE orders SET status = ?, updated_at = ? WHERE id = ?",
                (new_status, now, order_id),
            )
            con.commit()
        except ApiError:
            con.rollback()
            con.close()
            raise
        except Exception:
            con.rollback()
            con.close()
            raise
        con.close()
        self.send_json({"ok": True, "status": new_status, "status_label": STATUS_LABELS[new_status]})

    def list_products(self):
        con = db()
        rows = con.execute("SELECT * FROM products ORDER BY sort, id").fetchall()
        discount = pair_discount(con)
        con.close()
        self.send_json(
            {
                "ok": True,
                "pairDiscount": discount,
                "products": [product_dict(r) for r in rows],
            }
        )

    def update_product(self, product_id):
        data = self.read_json()
        con = db()
        row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not row:
            con.close()
            raise ApiError(404, "not_found")
        updates = []
        params = []
        if "price" in data:
            try:
                price = int(data["price"])
            except Exception:
                raise ApiError(422, "invalid_price")
            if price < 100 or price > 1_000_000:
                raise ApiError(422, "invalid_price")
            updates.append("price = ?")
            params.append(price)
        if "promo_price" in data:
            val = data["promo_price"]
            if val in (None, ""):
                updates.append("promo_price = ?")
                params.append(None)
            else:
                try:
                    promo = int(val)
                except Exception:
                    raise ApiError(422, "invalid_price")
                if promo < 0 or promo > 1_000_000:
                    raise ApiError(422, "invalid_price")
                updates.append("promo_price = ?")
                params.append(promo)
        if "low_stock" in data:
            try:
                low = int(data["low_stock"])
            except Exception:
                raise ApiError(422, "invalid_low_stock")
            if low < 0 or low > 1000:
                raise ApiError(422, "invalid_low_stock")
            updates.append("low_stock = ?")
            params.append(low)
        if "active" in data:
            updates.append("active = ?")
            params.append(1 if data["active"] else 0)
        for field in ("name_ar", "name_fr", "description_ar", "description_fr", "category", "variant_color", "image"):
            if field in data:
                updates.append(field + " = ?")
                params.append(clean_text(data.get(field), 2000 if field.startswith("description") else 120))
        if "sort" in data:
            try:
                updates.append("sort = ?")
                params.append(int(data["sort"]))
            except Exception:
                raise ApiError(422, "invalid_stock")
        if not updates:
            con.close()
            raise ApiError(422, "nothing_to_update")
        updates.append("updated_at = ?")
        params.append(now_str())
        params.append(product_id)
        con.execute("UPDATE products SET " + ", ".join(updates) + " WHERE id = ?", params)
        con.commit()
        row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        con.close()
        self.send_json({"ok": True, "product": product_dict(row)})

    def create_product(self):
        data = self.read_json()
        name_ar = clean_text(data.get("name_ar"), 120)
        name_fr = clean_text(data.get("name_fr"), 120)
        if not name_ar and not name_fr:
            raise ApiError(422, "invalid_name")
        if not name_ar:
            name_ar = name_fr
        if not name_fr:
            name_fr = name_ar
        slug = clean_text(data.get("slug"), 60)
        if not slug:
            base = re.sub(r"[^a-z0-9]+", "-", (name_fr or name_ar).lower()).strip("-")
            slug = (base or "product") + "-" + secrets.token_hex(3)
        # ensure uniqueness
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            exists = con.execute("SELECT 1 FROM products WHERE slug = ?", (slug,)).fetchone()
            if exists:
                slug = slug + "-" + secrets.token_hex(2)
            price = int(data.get("price", 4000))
            if price < 100 or price > 1_000_000:
                raise ApiError(422, "invalid_price")
            promo = data.get("promo_price")
            if promo not in (None, ""):
                try:
                    promo = int(promo)
                except Exception:
                    raise ApiError(422, "invalid_price")
                if promo < 0 or promo > 1_000_000:
                    raise ApiError(422, "invalid_price")
            else:
                promo = None
            try:
                initial = int(data.get("initial_stock", 0))
            except Exception:
                raise ApiError(422, "invalid_stock")
            if initial < 0:
                raise ApiError(422, "invalid_stock")
            low = data.get("low_stock", 5)
            try:
                low = int(low)
            except Exception:
                raise ApiError(422, "invalid_low_stock")
            if low < 0 or low > 1000:
                raise ApiError(422, "invalid_low_stock")
            now = now_str()
            cur = con.execute(
                """INSERT INTO products
                   (slug, name_ar, name_fr, description_ar, description_fr, price, promo_price,
                    category, variant_color, image, initial_stock, sold, reserved, low_stock,
                    active, sort, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)""",
                (
                    slug,
                    name_ar,
                    name_fr,
                    clean_text(data.get("description_ar"), 2000),
                    clean_text(data.get("description_fr"), 2000),
                    price,
                    promo,
                    clean_text(data.get("category") or "perfume", 60),
                    clean_text(data.get("variant_color"), 40),
                    clean_text(data.get("image"), 500),
                    initial,
                    low,
                    1 if data.get("active", True) else 0,
                    int(data.get("sort", 99)),
                    now,
                    now,
                ),
            )
            pid = cur.lastrowid
            con.commit()
            row = con.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
            con.close()
            return self.send_json({"ok": True, "product": product_dict(row)}, 201)
        except ApiError:
            con.rollback()
            con.close()
            raise
        except Exception:
            con.rollback()
            con.close()
            raise

    def delete_product(self, product_id):
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            if not row:
                raise ApiError(404, "not_found")
            used = con.execute("SELECT COUNT(*) AS n FROM order_items WHERE product_id = ?", (product_id,)).fetchone()["n"]
            if used:
                con.execute("UPDATE products SET active = 0, updated_at = ? WHERE id = ?", (now_str(), product_id))
                updated = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
                con.commit()
                con.close()
                return self.send_json({"ok": True, "archived": True, "product": product_dict(updated)})
            con.execute("DELETE FROM products WHERE id = ?", (product_id,))
            con.commit()
            con.close()
            return self.send_json({"ok": True, "archived": False, "deleted": True})
        except ApiError:
            con.rollback()
            con.close()
            raise
        except Exception:
            con.rollback()
            con.close()
            raise

    def adjust_stock(self, product_id):
        data = self.read_json()
        note = clean_text(data.get("note"), 200)
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            if not row:
                raise ApiError(404, "not_found")
            if "set_initial" in data:
                try:
                    target = int(data["set_initial"])
                except Exception:
                    raise ApiError(422, "invalid_stock")
                delta = target - row["initial_stock"]
                kind = "adjust"
            else:
                try:
                    delta = int(data.get("delta"))
                except Exception:
                    raise ApiError(422, "invalid_stock")
                kind = "add" if delta > 0 else "adjust"
            if delta == 0:
                raise ApiError(422, "invalid_stock")
            new_initial = row["initial_stock"] + delta
            if new_initial < 0 or new_initial < row["sold"] + row["reserved"]:
                raise ApiError(
                    409,
                    "stock_locked",
                    {"committed": row["sold"] + row["reserved"]},
                )
            now = now_str()
            con.execute(
                "UPDATE products SET initial_stock = ?, updated_at = ? WHERE id = ?",
                (new_initial, now, product_id),
            )
            con.execute(
                """INSERT INTO stock_movements
                   (product_id, order_id, kind, qty, initial_after, sold_after,
                    reserved_after, note, created_at)
                   VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    product_id, kind, delta, new_initial, row["sold"], row["reserved"],
                    note or ("Stock +" + str(delta) if delta > 0 else "Stock " + str(delta)), now,
                ),
            )
            con.commit()
        except ApiError:
            con.rollback()
            con.close()
            raise
        except Exception:
            con.rollback()
            con.close()
            raise
        row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        con.close()
        self.send_json({"ok": True, "product": product_dict(row)})

    def _site_dict(self, con):
        rows = con.execute("SELECT key, value FROM site_settings").fetchall()
        return {r["key"]: r["value"] for r in rows}

    def public_site(self):
        con = db()
        data = self._site_dict(con)
        con.close()
        self.send_json({"ok": True, "settings": data})

    def admin_site(self):
        con = db()
        data = self._site_dict(con)
        con.close()
        self.send_json({"ok": True, "settings": data})

    def update_site(self):
        data = self.read_json()
        con = db()
        try:
            con.execute("BEGIN IMMEDIATE")
            now = now_str()
            for key, value in data.items():
                if not isinstance(value, (str, int, float, bool)):
                    continue
                val = value
                if isinstance(val, bool):
                    val = "1" if val else "0"
                else:
                    val = str(val)
                con.execute(
                    "INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, ?) "
                    "ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
                    (str(key), val, now),
                )
            con.commit()
        except Exception:
            con.rollback()
            con.close()
            raise
        con.close()
        self.send_json({"ok": True})

    def upload_file(self):
        ctype = self.headers.get("Content-Type", "")
        if not ctype.startswith("multipart/form-data"):
            raise ApiError(400, "invalid_body")
        pdict = cgi.parse_header(ctype)[1]
        if "boundary" not in pdict:
            raise ApiError(400, "invalid_body")
        boundary = pdict["boundary"]
        if isinstance(boundary, str):
            boundary = boundary.encode("utf-8")
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise ApiError(400, "invalid_body")
        if length <= 0 or length > 10 * 1024 * 1024:
            raise ApiError(400, "invalid_body")
        body = self.rfile.read(length)
        raw = None
        filename = ""
        for part in body.split(b"--" + boundary):
            if not part:
                continue
            if part.startswith(b"\r\n"):
                part = part[2:]
            if part.endswith(b"\r\n"):
                part = part[:-2]
            if part in (b"", b"--"):
                continue
            header_blob, sep, content = part.partition(b"\r\n\r\n")
            if not sep:
                continue
            headers = header_blob.decode("latin-1", "replace")
            if "filename=" not in headers:
                continue
            m = re.search(r'filename="([^"]*)"', headers)
            if m:
                filename = m.group(1)
            raw = content
            break
        if raw is None:
            raise ApiError(422, "no_file")
        ext = os.path.splitext(filename)[1].lower()
        if ext not in (".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"):
            if raw[:8] == b"\x89PNG\r\n\x1a\n":
                ext = ".png"
            elif raw[:3] == b"\xff\xd8\xff":
                ext = ".jpg"
            elif raw[:6] in (b"GIF87a", b"GIF89a"):
                ext = ".gif"
            elif raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
                ext = ".webp"
            else:
                ext = ".bin"
        if ext == ".bin":
            raise ApiError(422, "invalid_file")
        name = secrets.token_hex(12) + ext
        target = BASE_DIR / "uploads" / name
        (BASE_DIR / "uploads").mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
        self.send_json({"ok": True, "url": "/uploads/" + name})

    def list_customers(self):
        con = db()
        rows = con.execute(
            """SELECT customer_name, email, phone, wilaya_code, wilaya_name,
                      COUNT(*) AS orders, COALESCE(SUM(total),0) AS spent,
                      MAX(created_at) AS last_order
               FROM orders GROUP BY phone, email ORDER BY last_order DESC"""
        ).fetchall()
        con.close()
        self.send_json({"ok": True, "customers": [dict(r) for r in rows]})

    def stock_movements(self, query):
        try:
            limit = min(200, max(1, int((query.get("limit") or ["80"])[0])))
        except ValueError:
            limit = 80
        product = (query.get("product") or [""])[0]
        con = db()
        if product:
            rows = con.execute(
                """SELECT m.*, p.name_fr, p.slug FROM stock_movements m
                   JOIN products p ON p.id = m.product_id
                   WHERE p.slug = ? ORDER BY m.id DESC LIMIT ?""",
                (product, limit),
            ).fetchall()
        else:
            rows = con.execute(
                """SELECT m.*, p.name_fr, p.slug FROM stock_movements m
                   JOIN products p ON p.id = m.product_id
                   ORDER BY m.id DESC LIMIT ?""",
                (limit,),
            ).fetchall()
        con.close()
        self.send_json({"ok": True, "movements": [dict(r) for r in rows]})

    def analytics(self, query):
        period = (query.get("range") or ["daily"])[0]
        month = (query.get("month") or [""])[0]
        year = (query.get("year") or [""])[0]
        con = db()
        if month and year:
            try:
                bucket_key = "{:04d}-{:02d}".format(int(year), int(month))
            except ValueError:
                bucket_key = ""
            if bucket_key:
                rows = con.execute(
                    """SELECT date(created_at) AS bucket,
                              COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orders
                       FROM orders WHERE status <> 'cancelled'
                         AND strftime('%Y-%m', created_at) = ?
                       GROUP BY bucket ORDER BY bucket ASC""",
                    (bucket_key,),
                ).fetchall()
                period = "month"
            else:
                rows = []
        elif period == "weekly":
            rows = con.execute(
                """SELECT strftime('%Y-W%W', created_at) AS bucket,
                          COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orders
                   FROM orders WHERE status <> 'cancelled'
                   GROUP BY bucket ORDER BY bucket DESC LIMIT 8"""
            ).fetchall()
        elif period == "monthly":
            rows = con.execute(
                """SELECT strftime('%Y-%m', created_at) AS bucket,
                          COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orders
                   FROM orders WHERE status <> 'cancelled'
                   GROUP BY bucket ORDER BY bucket DESC LIMIT 6"""
            ).fetchall()
        else:
            rows = con.execute(
                """SELECT date(created_at) AS bucket,
                          COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orders
                   FROM orders WHERE status <> 'cancelled'
                   GROUP BY bucket ORDER BY bucket DESC LIMIT 14"""
            ).fetchall()
        if period != "month":
            rows = list(reversed(rows))
        units = con.execute(
            """SELECT oi.color, COALESCE(SUM(oi.qty), 0) AS units,
                      COALESCE(SUM(oi.line_total), 0) AS revenue
               FROM order_items oi JOIN orders o ON o.id = oi.order_id
               WHERE o.status <> 'cancelled' GROUP BY oi.color"""
        ).fetchall()
        split = {r["color"]: {"units": r["units"], "revenue": r["revenue"]} for r in units}
        total_units = sum(v["units"] for v in split.values())
        revenue = con.execute(
            "SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status <> 'cancelled'"
        ).fetchone()["v"]
        period_revenue = sum((r["revenue"] or 0) for r in rows)
        con.close()
        self.send_json(
            {
                "ok": True,
                "range": period,
                "series": [dict(r) for r in rows],
                "split": {
                    "noir": split.get("noir", {"units": 0, "revenue": 0}),
                    "blanc": split.get("blanc", {"units": 0, "revenue": 0}),
                    "noir_pct": round((split.get("noir", {}).get("units", 0) / total_units) * 100, 1) if total_units else 0,
                    "blanc_pct": round((split.get("blanc", {}).get("units", 0) / total_units) * 100, 1) if total_units else 0,
                },
                "total_revenue": revenue,
                "period_revenue": period_revenue,
                "total_units": total_units,
            }
        )

    def update_settings(self):
        data = self.read_json()
        if "pairDiscount" in data:
            try:
                value = int(data["pairDiscount"])
            except Exception:
                raise ApiError(422, "invalid_discount")
            if value < 0 or value > 100_000:
                raise ApiError(422, "invalid_discount")
            con = db()
            con.execute(
                "INSERT INTO settings (key, value) VALUES ('pair_discount', ?) "
                "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (str(value),),
            )
            con.commit()
            con.close()
        self.send_json({"ok": True})

    def change_password(self):
        data = self.read_json()
        current = str(data.get("current") or "")
        new = str(data.get("next") or "")
        if len(new) < 8:
            raise ApiError(422, "weak_password")
        con = db()
        user = con.execute("SELECT * FROM admin_users WHERE username = 'admin'").fetchone()
        if not user or not verify_password(current, user["password_hash"]):
            con.close()
            raise ApiError(403, "bad_password")
        con.execute(
            "UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(new), now_str(), user["id"]),
        )
        con.execute("DELETE FROM sessions")
        token = secrets.token_urlsafe(32)
        csrf = secrets.token_urlsafe(24)
        created = now_str()
        expires = (datetime.now() + timedelta(seconds=SESSION_TTL)).strftime("%Y-%m-%d %H:%M:%S")
        con.execute(
            "INSERT INTO sessions (token_hash, csrf, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)",
            (token_hash(token), csrf, created, expires, self.client_ip()),
        )
        con.commit()
        con.close()
        self.send_json(
            {"ok": True, "csrf": csrf},
            headers={"Set-Cookie": self.session_cookie(token)},
        )

    def orders_csv(self, query):
        con = db()
        rows = con.execute(
            "SELECT * FROM orders ORDER BY created_at DESC"
        ).fetchall()
        items = {}
        for it in con.execute(
            """SELECT oi.*, p.name_fr FROM order_items oi JOIN products p ON p.id = oi.product_id"""
        ):
            items.setdefault(it["order_id"], []).append(it)
        con.close()
        buffer = io.StringIO()
        writer = csv.writer(buffer)
        writer.writerow(
            ["Reference", "Date", "Status", "Customer", "Phone", "Email", "Wilaya",
             "Commune", "Delivery", "Address", "Items", "Subtotal", "Delivery fee",
             "Total", "Notes"]
        )
        for row in rows:
            lines = "; ".join(
                "{} x{} = {}".format(it["name_fr"], it["qty"], it["line_total"])
                for it in items.get(row["id"], [])
            )
            writer.writerow(
                [row["ref"], row["created_at"], row["status"], row["customer_name"],
                 row["phone"], row["email"], row["wilaya_code"] + " " + row["wilaya_name"],
                 row["commune"], row["delivery_type"], row["address"], lines,
                 row["subtotal"], row["delivery_fee"], row["total"], row["notes"]]
            )
        body = ("\ufeff" + buffer.getvalue()).encode("utf-8")
        self.send_bytes(
            body,
            200,
            "text/csv; charset=utf-8",
            {"Content-Disposition": 'attachment; filename="rova-orders.csv"', "Cache-Control": "no-store"},
        )

    # ----------------------------------------------------------------- static
    def serve_static(self, path):
        if path in ("/admin", "/admin.html"):
            return self.redirect("/admin/")
        if path == "/admin/":
            if not self.session():
                return self.redirect("/admin/login.html?next=/admin/")
            path = "/admin/index.html"
        elif path == "/admin/login.html":
            if self.session():
                return self.redirect("/admin/")
        elif path.startswith("/admin/") and path.endswith(".html"):
            if not self.session():
                return self.redirect("/admin/login.html")

        if path == "/":
            path = "/index.html"

        rel = path.lstrip("/")
        if not rel:
            rel = "index.html"
        # Never expose the database, the server code or the tooling.
        lowered = rel.lower()
        blocked = (
            lowered.startswith("server/")
            or lowered.startswith("tools/")
            or lowered.startswith(".")
            or lowered.endswith(".db")
            or lowered.endswith(".db-wal")
            or lowered.endswith(".db-shm")
            or lowered.endswith(".py")
            or lowered in ("readme.md",)
        )
        if blocked:
            raise ApiError(404, "not_found")

        target = (BASE_DIR / rel).resolve()
        try:
            target.relative_to(BASE_DIR)
        except ValueError:
            raise ApiError(403, "forbidden")
        if target.is_dir():
            target = target / "index.html"
        if not target.is_file():
            raise ApiError(404, "not_found")

        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json", "image/svg+xml"):
            ctype += "; charset=utf-8"
        body = target.read_bytes()
        cache = "no-cache"
        if target.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".svg", ".ico"):
            cache = "public, max-age=3600"
        headers = {"Cache-Control": cache}
        if target.as_posix().startswith((BASE_DIR / "admin").as_posix()):
            headers["Content-Security-Policy"] = (
                "default-src 'self'; img-src 'self' data:; "
                "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
                "font-src 'self' https://fonts.gstatic.com; "
                "script-src 'self' 'unsafe-inline'; connect-src 'self'; "
                "frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
            )
        self.send_bytes(body, 200, ctype, headers)


# --------------------------------------------------------------------- helpers

def clean_text(value, max_len):
    if value is None:
        return ""
    text = str(value)
    text = "".join(ch for ch in text if ch == "\n" or ch == "\t" or ord(ch) >= 32)
    text = re.sub(r"[ \t]+", " ", text).strip()
    return text[:max_len]


def normalize_phone(value):
    raw = re.sub(r"[\s\-().]", "", str(value or ""))
    raw = re.sub(r"^\+?213", "0", raw)
    raw = re.sub(r"^00213", "0", raw)
    return raw


def product_dict(row):
    available = max(0, row["initial_stock"] - row["sold"] - row["reserved"])
    def get(col, default=""):
        try:
            return row[col]
        except (KeyError, IndexError):
            return default
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name_ar": row["name_ar"],
        "name_fr": row["name_fr"],
        "description_ar": get("description_ar", ""),
        "description_fr": get("description_fr", ""),
        "price": row["price"],
        "promo_price": get("promo_price", None),
        "category": get("category", "perfume"),
        "variant_color": get("variant_color", ""),
        "image": get("image", ""),
        "initial_stock": row["initial_stock"],
        "sold": row["sold"],
        "reserved": row["reserved"],
        "available": available,
        "low_stock": row["low_stock"],
        "active": bool(row["active"]),
        "created_at": get("created_at", "") or row["updated_at"],
        "updated_at": row["updated_at"],
    }


# ------------------------------------------------------------------------ main

def main():
    parser = argparse.ArgumentParser(description="ROVA storefront + admin API")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8099)
    parser.add_argument("--set-password", metavar="PASSWORD", help="set the admin password and exit")
    args = parser.parse_args()

    if args.set_password:
        set_admin_password(args.set_password)
        print("Admin password updated. All sessions were revoked.")
        return

    init_db()
    generated = ensure_admin()
    if generated:
        print("=" * 62)
        print("  Admin account created")
        print("  URL:      http://{}:{}/admin/".format(args.host, args.port))
        print("  Username: admin")
        print("  Password: {}".format(generated))
        print("  Change it after logging in (Settings → Password).")
        print("=" * 62)

    server = ThreadingHTTPServer((args.host, args.port), App)
    server.daemon_threads = True
    print("ROVA running on http://{}:{}/".format(args.host, args.port))
    print("Admin:  http://{}:{}/admin/".format(args.host, args.port))
    print("DB:     {}".format(DB_PATH))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

