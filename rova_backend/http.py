"""HTTP server: JSON API, admin authentication and static storefront serving."""
from email import policy
from email.parser import BytesParser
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
import threading
import time
import traceback
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

from .admin import AdminError, analytics, analytics_csv, overview
from .admin_catalog import (
    adjust_variant,
    categories,
    delete_category,
    delete_product,
    inventory,
    movements,
    product,
    products,
    save_category,
    save_product,
)
from .admin_ops import (
    admin_settings,
    bulk_update_zones,
    customers,
    delete_carrier,
    delete_override,
    delete_promo,
    delivery,
    promos,
    save_carrier,
    save_override,
    save_promo,
    update_settings,
    update_zone,
)
from .catalog import catalogue, public_delivery, serialize_product
from .config import (
    BASE_DIR,
    COOKIE_NAME,
    DB_PATH,
    LOGIN_MAX,
    LOGIN_WINDOW,
    MAX_BODY,
    MAX_UPLOAD,
    SESSION_TTL,
    STATUSES,
    UPLOAD_DIR,
    clean_text,
    parse_int,
    safe_image_list,
)
from .db import db, hash_password, verify_password
from .orders import (
    OrderError,
    create_order,
    list_orders,
    orders_csv,
    public_tracking,
    update_order,
)

ADMIN_API = "/api/admin/"

LOGIN_LOCK = threading.Lock()
LOGIN_ATTEMPTS = {}
ORDER_LOCK = threading.Lock()
ORDER_ATTEMPTS = {}


# ---------------------------------------------------------------------------
# Responses
# ---------------------------------------------------------------------------

class ApiError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status = status
        self.code = code


class JsonOut:
    def __init__(self, payload, status=200, headers=None):
        self.payload = payload
        self.status = status
        self.headers = headers or {}


class FileOut:
    def __init__(self, data, content_type, filename="", status=200, cache=False):
        self.data = data
        self.content_type = content_type
        self.filename = filename
        self.status = status
        self.cache = cache


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

@contextmanager
def open_db():
    con = db()
    try:
        yield con
    finally:
        con.close()


def _first(query, key, default=""):
    values = query.get(key)
    if isinstance(values, (list, tuple)):
        return values[0] if values else default
    return default if values is None else values


def _client_ip(handler):
    forwarded = handler.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:60] or "local"
    return (handler.client_address[0] if handler.client_address else "local")[:60]


def _token_hash(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def load_session(con, token):
    if not token:
        return None
    con.execute("DELETE FROM sessions WHERE expires_at < ?", (datetime.now().strftime("%Y-%m-%d %H:%M:%S"),))
    return con.execute(
        "SELECT * FROM sessions WHERE token_hash = ? AND expires_at >= ?",
        (_token_hash(token), datetime.now().strftime("%Y-%m-%d %H:%M:%S")),
    ).fetchone()


def _login_allowed(ip):
    now = time.time()
    with LOGIN_LOCK:
        attempts = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < LOGIN_WINDOW]
        LOGIN_ATTEMPTS[ip] = attempts
        return len(attempts) < LOGIN_MAX


def _login_failed(ip):
    now = time.time()
    with LOGIN_LOCK:
        attempts = [t for t in LOGIN_ATTEMPTS.get(ip, []) if now - t < LOGIN_WINDOW]
        attempts.append(now)
        LOGIN_ATTEMPTS[ip] = attempts


def _login_ok(ip):
    with LOGIN_LOCK:
        LOGIN_ATTEMPTS.pop(ip, None)


def _order_allowed(ip):
    now = time.time()
    with ORDER_LOCK:
        attempts = [t for t in ORDER_ATTEMPTS.get(ip, []) if now - t < 600]
        ORDER_ATTEMPTS[ip] = attempts
        return len(attempts) < 25


def _order_note(ip):
    with ORDER_LOCK:
        attempts = [t for t in ORDER_ATTEMPTS.get(ip, []) if time.time() - t < 600]
        attempts.append(time.time())
        ORDER_ATTEMPTS[ip] = attempts


def _csv_bytes(rows, header):
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    for row in rows:
        writer.writerow(row)
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")


def _report_filename(prefix):
    return "{}-{}.csv".format(prefix, datetime.now().strftime("%Y%m%d-%H%M"))


def _save_upload(raw, original_name, content_type):
    try:
        from PIL import Image
    except ImportError:
        raise ApiError(500, "image_library_missing")
    if len(raw) > MAX_UPLOAD:
        raise ApiError(413, "file_too_large")
    try:
        probe = Image.open(io.BytesIO(raw))
        probe.verify()
        image = Image.open(io.BytesIO(raw))
        image.load()
    except Exception:
        raise ApiError(422, "invalid_image")

    fmt = (image.format or "").upper()
    if fmt in ("JPEG", "JPG"):
        ext, save_fmt = ".jpg", "JPEG"
        if image.mode not in ("RGB", "L"):
            image = image.convert("RGB")
    elif fmt == "PNG":
        ext, save_fmt = ".png", "PNG"
        if image.mode not in ("RGB", "RGBA", "L", "LA", "P"):
            image = image.convert("RGBA")
    elif fmt == "WEBP":
        ext, save_fmt = ".webp", "WEBP"
        if image.mode not in ("RGB", "RGBA"):
            image = image.convert("RGBA")
    elif fmt == "GIF":
        ext, save_fmt = ".gif", "GIF"
    else:
        raise ApiError(422, "unsupported_image")

    width, height = image.size
    if width < 40 or height < 40:
        raise ApiError(422, "image_too_small")
    if max(width, height) > 6000:
        image.thumbnail((6000, 6000))

    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    name = "{}{}".format(uuid.uuid4().hex, ext)
    target = UPLOAD_DIR / name
    options = {}
    if save_fmt == "JPEG":
        options = {"quality": 88, "optimize": True, "progressive": True}
    elif save_fmt == "PNG":
        options = {"optimize": True}
    elif save_fmt == "WEBP":
        options = {"quality": 88, "method": 4}
    image.save(str(target), save_fmt, **options)
    return {
        "url": "/uploads/" + name,
        "filename": clean_text(original_name, 160) or name,
        "width": image.size[0],
        "height": image.size[1],
        "bytes": target.stat().st_size,
    }


# ---------------------------------------------------------------------------
# Public handlers
# ---------------------------------------------------------------------------

def h_catalog(ctx):
    with open_db() as con:
        return catalogue(con)


def h_product(ctx):
    slug = clean_text(ctx.params.get("slug"), 100)
    with open_db() as con:
        row = con.execute(
            "SELECT * FROM products WHERE slug = ? AND active = 1", (slug,)
        ).fetchone()
        if not row:
            raise ApiError(404, "product_not_found")
        return {"product": serialize_product(con, row)}


def h_delivery(ctx):
    with open_db() as con:
        return public_delivery(con)


def h_promo(ctx):
    code = clean_text(_first(ctx.query, "code"), 40)
    subtotal = parse_int(_first(ctx.query, "subtotal"), 0, 0)
    if not code:
        return {"promo": None}
    from .orders import resolve_promo
    with open_db() as con:
        promo = resolve_promo(con, code, subtotal)
        return {"promo": promo}


def h_create_order(ctx):
    payload = ctx.json()
    ip = ctx.ip
    if not _order_allowed(ip):
        raise ApiError(429, "too_many_requests")
    with open_db() as con:
        order = create_order(con, payload, ip=ip)
    _order_note(ip)
    return JsonOut({"order": order}, status=201)


def h_track(ctx):
    payload = ctx.json()
    ref = payload.get("ref") or payload.get("orderNumber")
    phone = payload.get("phone")
    with open_db() as con:
        return {"order": public_tracking(con, ref, phone)}


# ---------------------------------------------------------------------------
# Admin auth handlers
# ---------------------------------------------------------------------------

def h_login(ctx):
    payload = ctx.json()
    username = clean_text(payload.get("username"), 60) or "admin"
    password = str(payload.get("password") or "")
    if not _login_allowed(ctx.ip):
        raise ApiError(429, "too_many_attempts")
    with open_db() as con:
        row = con.execute("SELECT * FROM admin_users WHERE username = ?", (username,)).fetchone()
        if not row or not verify_password(password, row["password_hash"]):
            _login_failed(ctx.ip)
            raise ApiError(401, "invalid_credentials")
        now = datetime.now()
        token = secrets.token_urlsafe(36)
        csrf = secrets.token_urlsafe(28)
        con.execute(
            "INSERT INTO sessions (token_hash, csrf, created_at, expires_at, ip) VALUES (?, ?, ?, ?, ?)",
            (
                _token_hash(token), csrf,
                now.strftime("%Y-%m-%d %H:%M:%S"),
                (now + timedelta(seconds=SESSION_TTL)).strftime("%Y-%m-%d %H:%M:%S"),
                ctx.ip,
            ),
        )
        con.execute(
            "DELETE FROM sessions WHERE expires_at < ?",
            ((now - timedelta(days=2)).strftime("%Y-%m-%d %H:%M:%S"),),
        )
        con.commit()
    _login_ok(ctx.ip)
    cookie = (
        "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age={}".format(COOKIE_NAME, token, SESSION_TTL)
    )
    return JsonOut(
        {"username": username, "csrf": csrf},
        headers={"Set-Cookie": cookie},
    )


def h_logout(ctx):
    with open_db() as con:
        con.execute("DELETE FROM sessions WHERE token_hash = ?", (_token_hash(ctx.token),))
        con.commit()
    cookie = "{}={}; Path=/; HttpOnly; SameSite=Lax; Max-Age=0".format(COOKIE_NAME, "")
    return JsonOut({"ok": True}, headers={"Set-Cookie": cookie})


def h_session(ctx):
    return {"username": "admin", "csrf": ctx.session["csrf"]}


def h_password(ctx):
    payload = ctx.json()
    current = str(payload.get("current") or "")
    new = str(payload.get("password") or "")
    if len(new) < 8:
        raise ApiError(422, "password_too_short")
    if len(new) > 200:
        raise ApiError(422, "password_too_long")
    with open_db() as con:
        row = con.execute("SELECT * FROM admin_users WHERE username = 'admin'").fetchone()
        if not row or not verify_password(current, row["password_hash"]):
            raise ApiError(401, "invalid_credentials")
        con.execute(
            "UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(new), datetime.now().strftime("%Y-%m-%d %H:%M:%S"), row["id"]),
        )
        con.execute("DELETE FROM sessions WHERE token_hash <> ?", (_token_hash(ctx.token),))
        con.commit()
    return {"ok": True}


# ---------------------------------------------------------------------------
# Admin dashboard handlers
# ---------------------------------------------------------------------------

def h_overview(ctx):
    with open_db() as con:
        return overview(con)


def h_analytics(ctx):
    with open_db() as con:
        return analytics(con, ctx.query)


def h_analytics_csv(ctx):
    with open_db() as con:
        data = analytics_csv(con)
    return FileOut(data, "text/csv; charset=utf-8", _report_filename("rova-report"))


def h_orders(ctx):
    with open_db() as con:
        return list_orders(con, ctx.query)


def h_orders_csv(ctx):
    with open_db() as con:
        data = orders_csv(con)
    return FileOut(data, "text/csv; charset=utf-8", _report_filename("rova-orders"))


def h_order(ctx):
    from .orders import serialize_order
    order_id = int(ctx.params["id"])
    with open_db() as con:
        row = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if not row:
            raise ApiError(404, "order_not_found")
        return {"order": serialize_order(con, row)}


def h_order_update(ctx):
    order_id = int(ctx.params["id"])
    with open_db() as con:
        return {"order": update_order(con, order_id, ctx.json())}


def h_products(ctx):
    with open_db() as con:
        return products(con)


def h_product_one(ctx):
    with open_db() as con:
        return product(con, int(ctx.params["id"]))


def h_product_create(ctx):
    with open_db() as con:
        return save_product(con, ctx.json(), None)


def h_product_update(ctx):
    with open_db() as con:
        return save_product(con, ctx.json(), int(ctx.params["id"]))


def h_product_delete(ctx):
    with open_db() as con:
        return delete_product(con, int(ctx.params["id"]))


def h_categories(ctx):
    with open_db() as con:
        return categories(con)


def h_category_create(ctx):
    with open_db() as con:
        return save_category(con, ctx.json(), None)


def h_category_update(ctx):
    with open_db() as con:
        return save_category(con, ctx.json(), int(ctx.params["id"]))


def h_category_delete(ctx):
    with open_db() as con:
        return delete_category(con, int(ctx.params["id"]))


def h_inventory(ctx):
    with open_db() as con:
        return inventory(con, ctx.query)


def h_inventory_csv(ctx):
    with open_db() as con:
        data = inventory(con, ctx.query)
    rows = [
        [
            item["product"], item["color"], item["size"], item["sku"], item["stock"],
            item["reserved"], item["available"], item["sold"], item["lowStock"],
        ]
        for item in data["inventory"]
    ]
    blob = _csv_bytes(rows, [
        "Product", "Colour", "Size", "SKU", "Stock", "Reserved", "Available", "Sold", "Low stock",
    ])
    return FileOut(blob, "text/csv; charset=utf-8", _report_filename("rova-inventory"))


def h_adjust(ctx):
    with open_db() as con:
        return adjust_variant(con, int(ctx.params["id"]), ctx.json())


def h_movements(ctx):
    with open_db() as con:
        return movements(con, ctx.query)


def h_customers(ctx):
    with open_db() as con:
        return customers(con, ctx.query)


def h_customers_csv(ctx):
    with open_db() as con:
        data = customers(con, ctx.query)
    rows = [
        [
            c["name"], c["phone"], c["email"], c["wilaya"], c["commune"], c["address"],
            c["orders"], c["spent"], c["lastOrder"] or "", c["createdAt"],
        ]
        for c in data["customers"]
    ]
    blob = _csv_bytes(rows, [
        "Name", "Phone", "Email", "Wilaya", "Commune", "Address", "Orders", "Spent", "Last order", "Created",
    ])
    return FileOut(blob, "text/csv; charset=utf-8", _report_filename("rova-customers"))


def h_admin_delivery(ctx):
    with open_db() as con:
        return delivery(con)


def h_zone_update(ctx):
    with open_db() as con:
        return update_zone(con, ctx.params["code"], ctx.json())


def h_zones_bulk(ctx):
    with open_db() as con:
        return bulk_update_zones(con, ctx.json())


def h_override_create(ctx):
    with open_db() as con:
        return save_override(con, ctx.json())


def h_override_delete(ctx):
    with open_db() as con:
        return delete_override(con, int(ctx.params["id"]))


def h_carrier_create(ctx):
    with open_db() as con:
        return save_carrier(con, ctx.json(), None)


def h_carrier_update(ctx):
    with open_db() as con:
        return save_carrier(con, ctx.json(), int(ctx.params["id"]))


def h_carrier_delete(ctx):
    with open_db() as con:
        return delete_carrier(con, int(ctx.params["id"]))


def h_promos(ctx):
    with open_db() as con:
        return promos(con)


def h_promo_create(ctx):
    with open_db() as con:
        return save_promo(con, ctx.json(), None)


def h_promo_update(ctx):
    with open_db() as con:
        return save_promo(con, ctx.json(), int(ctx.params["id"]))


def h_promo_delete(ctx):
    with open_db() as con:
        return delete_promo(con, int(ctx.params["id"]))


def h_settings(ctx):
    with open_db() as con:
        return admin_settings(con)


def h_settings_update(ctx):
    with open_db() as con:
        return update_settings(con, ctx.json())


def h_upload(ctx):
    content_type = ctx.handler.headers.get("Content-Type", "")
    if "multipart/form-data" not in content_type:
        raise ApiError(415, "expected_multipart")
    try:
        header = (
            b"Content-Type: " + content_type.encode("utf-8", "ignore") + b"\r\n"
            b"MIME-Version: 1.0\r\n\r\n"
        )
        msg = BytesParser(policy=policy.default).parsebytes(header + ctx.body)
        item = None
        if msg.is_multipart():
            for part in msg.iter_parts():
                if part.get_param("name", header="content-disposition") == "file":
                    item = part
                    break
        elif msg.get_param("name", header="content-disposition") == "file":
            item = msg
    except Exception:
        raise ApiError(400, "invalid_upload")
    if item is None:
        raise ApiError(422, "file_required")
    filename = item.get_filename() or ""
    raw = item.get_payload(decode=True)
    if raw is None:
        raise ApiError(400, "invalid_upload")
    return _save_upload(raw, filename, content_type)


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

ROUTES = []


def route(method, pattern, handler, admin=False):
    ROUTES.append((method, re.compile(pattern), handler, admin))


route("GET", r"^/api/catalog$", h_catalog)
route("GET", r"^/api/products/(?P<slug>[a-zA-Z0-9\-_]+)$", h_product)
route("GET", r"^/api/delivery$", h_delivery)
route("GET", r"^/api/promo$", h_promo)
route("POST", r"^/api/orders$", h_create_order)
route("POST", r"^/api/track$", h_track)

route("POST", r"^/api/admin/login$", h_login)
route("POST", r"^/api/admin/logout$", h_logout, admin=True)
route("GET", r"^/api/admin/session$", h_session, admin=True)
route("POST", r"^/api/admin/password$", h_password, admin=True)

route("GET", r"^/api/admin/overview$", h_overview, admin=True)
route("GET", r"^/api/admin/analytics$", h_analytics, admin=True)
route("GET", r"^/api/admin/analytics\.csv$", h_analytics_csv, admin=True)
route("GET", r"^/api/admin/orders\.csv$", h_orders_csv, admin=True)
route("GET", r"^/api/admin/orders$", h_orders, admin=True)
route("GET", r"^/api/admin/orders/(?P<id>\d+)$", h_order, admin=True)
route("PUT", r"^/api/admin/orders/(?P<id>\d+)$", h_order_update, admin=True)

route("GET", r"^/api/admin/products$", h_products, admin=True)
route("POST", r"^/api/admin/products$", h_product_create, admin=True)
route("GET", r"^/api/admin/products/(?P<id>\d+)$", h_product_one, admin=True)
route("PUT", r"^/api/admin/products/(?P<id>\d+)$", h_product_update, admin=True)
route("DELETE", r"^/api/admin/products/(?P<id>\d+)$", h_product_delete, admin=True)

route("GET", r"^/api/admin/categories$", h_categories, admin=True)
route("POST", r"^/api/admin/categories$", h_category_create, admin=True)
route("PUT", r"^/api/admin/categories/(?P<id>\d+)$", h_category_update, admin=True)
route("DELETE", r"^/api/admin/categories/(?P<id>\d+)$", h_category_delete, admin=True)

route("GET", r"^/api/admin/inventory\.csv$", h_inventory_csv, admin=True)
route("GET", r"^/api/admin/inventory$", h_inventory, admin=True)
route("POST", r"^/api/admin/inventory/(?P<id>\d+)/adjust$", h_adjust, admin=True)
route("GET", r"^/api/admin/movements$", h_movements, admin=True)

route("GET", r"^/api/admin/customers\.csv$", h_customers_csv, admin=True)
route("GET", r"^/api/admin/customers$", h_customers, admin=True)

route("GET", r"^/api/admin/delivery$", h_admin_delivery, admin=True)
route("POST", r"^/api/admin/delivery/bulk$", h_zones_bulk, admin=True)
route("POST", r"^/api/admin/delivery/overrides$", h_override_create, admin=True)
route("DELETE", r"^/api/admin/delivery/overrides/(?P<id>\d+)$", h_override_delete, admin=True)
route("PUT", r"^/api/admin/delivery/(?P<code>\d{2})$", h_zone_update, admin=True)

route("POST", r"^/api/admin/carriers$", h_carrier_create, admin=True)
route("PUT", r"^/api/admin/carriers/(?P<id>\d+)$", h_carrier_update, admin=True)
route("DELETE", r"^/api/admin/carriers/(?P<id>\d+)$", h_carrier_delete, admin=True)

route("GET", r"^/api/admin/promos$", h_promos, admin=True)
route("POST", r"^/api/admin/promos$", h_promo_create, admin=True)
route("PUT", r"^/api/admin/promos/(?P<id>\d+)$", h_promo_update, admin=True)
route("DELETE", r"^/api/admin/promos/(?P<id>\d+)$", h_promo_delete, admin=True)

route("GET", r"^/api/admin/settings$", h_settings, admin=True)
route("PUT", r"^/api/admin/settings$", h_settings_update, admin=True)
route("POST", r"^/api/admin/upload$", h_upload, admin=True)


# ---------------------------------------------------------------------------
# Request context
# ---------------------------------------------------------------------------

class Ctx:
    def __init__(self, handler, method, path, query, body):
        self.handler = handler
        self.method = method
        self.path = path
        self.query = query
        self.body = body
        self.params = {}
        self.ip = _client_ip(handler)
        self.session = None
        self.token = ""

    def json(self):
        if not self.body:
            return {}
        try:
            data = json.loads(self.body.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            raise ApiError(400, "invalid_json")
        if not isinstance(data, dict):
            raise ApiError(400, "invalid_json")
        return data


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

MIME = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".jfif": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".ico": "image/x-icon",
    ".txt": "text/plain; charset=utf-8",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".map": "application/json",
}

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "geolocation=(), microphone=(), camera=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Content-Security-Policy": (
        "default-src 'self'; img-src 'self' data: blob: https:; "
        "style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; "
        "font-src 'self' data:; object-src 'none'; base-uri 'self'; "
        "form-action 'self'; frame-ancestors 'none'"
    ),
}

MAX_STATIC = 40 * 1024 * 1024
PUBLIC_PAGES = {
    "", "shop", "collections", "new", "bestsellers", "cart", "checkout",
    "track", "wishlist", "about", "contact", "search",
}


class RovaHandler(BaseHTTPRequestHandler):
    server_version = "RovaServer/1.0"
    sys_version = ""

    # -- HTTP verbs --------------------------------------------------------
    def do_GET(self):
        self._handle("GET")

    def do_HEAD(self):
        self._handle("HEAD")

    def do_POST(self):
        self._handle("POST")

    def do_PUT(self):
        self._handle("PUT")

    def do_PATCH(self):
        self._handle("PATCH")

    def do_DELETE(self):
        self._handle("DELETE")

    def do_OPTIONS(self):
        self._send(204, b"", {}, extra={"Allow": "GET, POST, PUT, PATCH, DELETE, OPTIONS"})

    # -- logging -----------------------------------------------------------
    def log_message(self, fmt, *args):
        try:
            message = fmt % args
        except Exception:
            message = fmt
        if " 200 " not in message and " 204 " not in message and " 304 " not in message:
            print("[rova] {} {}".format(self.address_string(), message))

    # -- core --------------------------------------------------------------
    def _handle(self, method):
        try:
            parsed = urlparse(self.path)
            path = unquote(parsed.path or "/")
            raw_query = parse_qs(parsed.query, keep_blank_values=True)
            # Collapse repeated/blank params to single scalar strings so handlers
            # can read query.get("q") directly without receiving a list.
            query = {key: (values[0] if values else "") for key, values in raw_query.items()}
            if len(path) > 500:
                raise ApiError(414, "uri_too_long")
            if path.startswith("/api"):
                self._handle_api(method, path, query)
            else:
                self._handle_static(method, path, query)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except ApiError as exc:
            try:
                self._send_json(exc.status, {"ok": False, "error": exc.code})
            except Exception:
                pass
        except Exception:
            traceback.print_exc()
            try:
                self._send_json(500, {"ok": False, "error": "server_error"})
            except Exception:
                pass

    def _read_body(self, limit):
        raw_length = self.headers.get("Content-Length")
        if raw_length is None:
            return b""
        try:
            length = int(raw_length)
        except ValueError:
            raise ApiError(400, "invalid_content_length")
        if length < 0:
            raise ApiError(400, "invalid_content_length")
        if length > limit:
            raise ApiError(413, "payload_too_large")
        if length == 0:
            return b""
        return self.rfile.read(length)

    def _handle_api(self, method, path, query):
        ctx = Ctx(self, method, path, query, b"")
        match = None
        meta = None
        for route_method, pattern, handler, admin in ROUTES:
            if route_method != method:
                continue
            found = pattern.match(path)
            if found:
                match = found
                meta = (handler, admin)
                break
        if not meta:
            raise ApiError(404, "not_found")

        handler, admin = meta
        is_upload = path.endswith("/upload")
        body_limit = MAX_UPLOAD + 1024 if is_upload else MAX_BODY
        if method in ("POST", "PUT", "PATCH"):
            ctx.body = self._read_body(body_limit)

        if admin:
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
            morsel = cookie.get(COOKIE_NAME)
            ctx.token = morsel.value if morsel else ""
            if not ctx.token:
                raise ApiError(401, "unauthorized")
            with open_db() as con:
                session = load_session(con, ctx.token)
            if not session:
                raise ApiError(401, "unauthorized")
            ctx.session = session
            if method in ("POST", "PUT", "PATCH", "DELETE"):
                csrf = self.headers.get("X-CSRF-Token", "")
                if not csrf or not hmac.compare_digest(str(session["csrf"]), str(csrf)):
                    raise ApiError(403, "csrf_failed")

        ctx.params = match.groupdict()
        try:
            result = handler(ctx)
        except (AdminError, OrderError) as exc:
            status = getattr(exc, "status", 400)
            payload = {"ok": False, "error": getattr(exc, "code", "request_failed")}
            payload.update(getattr(exc, "extra", {}) or {})
            self._send_json(status, payload)
            return
        except ApiError as exc:
            self._send_json(exc.status, {"ok": False, "error": exc.code})
            return

        if isinstance(result, JsonOut):
            payload = {"ok": True}
            if isinstance(result.payload, dict):
                payload.update(result.payload)
            else:
                payload["data"] = result.payload
            self._send_json(result.status, payload, headers=result.headers)
        elif isinstance(result, FileOut):
            headers = {}
            if result.filename:
                headers["Content-Disposition"] = 'attachment; filename="{}"'.format(result.filename)
            headers["Cache-Control"] = "no-store"
            self._send(result.status, result.data, headers, content_type=result.content_type)
        else:
            payload = {"ok": True}
            if isinstance(result, dict):
                payload.update(result)
            else:
                payload["data"] = result
            self._send_json(200, payload)

    # -- static ------------------------------------------------------------
    def _handle_static(self, method, path, query):
        if method not in ("GET", "HEAD"):
            raise ApiError(405, "method_not_allowed")
        path = path.replace("\\", "/")

        if path in ("/admin", "/admin/"):
            path = "/admin/index.html"
        if path == "/admin/login":
            path = "/admin/login.html"

        is_admin_area = path.startswith("/admin/")
        if is_admin_area and path not in ("/admin/login.html",) and not path.startswith("/admin/assets/"):
            if not self._admin_logged_in():
                self._redirect("/admin/login.html")
                return

        if path == "/":
            path = "/index.html"
        rel = path.lstrip("/")
        if not rel:
            rel = "index.html"

        target = (BASE_DIR / rel).resolve()
        base = BASE_DIR.resolve()
        if target != base and base not in target.parents:
            raise ApiError(403, "forbidden")
        if target.is_dir():
            target = target / "index.html"

        if target.is_file():
            self._serve_file(target)
            return

        # Public SPA fallback for clean URLs (no file extension).
        extension = os.path.splitext(path)[1]
        if not extension and not is_admin_area:
            index = BASE_DIR / "index.html"
            if index.is_file():
                self._serve_file(index)
                return
        if is_admin_area and not extension:
            index = BASE_DIR / "admin" / "index.html"
            if index.is_file():
                self._serve_file(index)
                return
        raise ApiError(404, "not_found")

    def _admin_logged_in(self):
        try:
            cookie = SimpleCookie(self.headers.get("Cookie", ""))
            morsel = cookie.get(COOKIE_NAME)
            if not morsel or not morsel.value:
                return False
            with open_db() as con:
                return bool(load_session(con, morsel.value))
        except Exception:
            return False

    def _serve_file(self, target):
        if not target.is_file():
            raise ApiError(404, "not_found")
        stat = target.stat()
        size = stat.st_size
        if size > MAX_STATIC:
            raise ApiError(413, "file_too_large")
        content_type = MIME.get(target.suffix.lower())
        if not content_type:
            content_type = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        etag = '"%x-%x"' % (getattr(stat, "st_mtime_ns", int(stat.st_mtime * 1e9)), size)
        name = target.name.lower()
        if name.endswith(".html"):
            cache = "no-cache"
        elif target.suffix.lower() in (".css", ".js"):
            cache = "no-cache"
        elif target.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".woff", ".woff2"):
            cache = "public, max-age=604800"
            if "/uploads/" in str(target).replace("\\", "/"):
                cache = "public, max-age=31536000, immutable"
        else:
            cache = "public, max-age=3600"
        if self.headers.get("If-None-Match") == etag:
            self._send(304, b"", {"Cache-Control": cache, "ETag": etag}, content_type=content_type)
            return
        try:
            data = target.read_bytes()
        except OSError:
            raise ApiError(404, "not_found")
        self._send(200, data, {"Cache-Control": cache, "ETag": etag}, content_type=content_type)

    # -- send helpers ------------------------------------------------------
    def _base_headers(self, content_type, extra, cache="no-store"):
        headers = dict(SECURITY_HEADERS)
        headers["Content-Type"] = content_type
        headers["Cache-Control"] = cache
        if extra:
            headers.update(extra)
        return headers

    def _send(self, status, body, extra=None, content_type="application/octet-stream", cache=None):
        headers = self._base_headers(content_type, extra or {}, cache or "no-store")
        self.send_response(status)
        for key, value in headers.items():
            self.send_header(key, value)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD" and body:
            self.wfile.write(body)

    def _send_json(self, status, payload, headers=None):
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        headers = dict(headers or {})
        headers.setdefault("Cache-Control", "no-store")
        self._send(status, body, headers, content_type="application/json; charset=utf-8")

    def _redirect(self, location):
        self._send(302, b"", {"Location": location}, content_type="text/plain; charset=utf-8")


class RovaServer(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def run(host="127.0.0.1", port=8099):
    server = RovaServer((host, port), RovaHandler)
    print("\n  ROVA SHOP is running")
    print("  Storefront : http://{}:{}/".format(host, port))
    print("  Admin      : http://{}:{}/admin/".format(host, port))
    print("  Database   : {}\n".format(DB_PATH))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Stopping ROVA server...")
    finally:
        server.server_close()
