"""Shared configuration, data loading and small helpers for ROVA."""
import json
import os
import re
import secrets
import unicodedata
from datetime import datetime
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
SERVER_DIR = BASE_DIR / "server"
DB_PATH = SERVER_DIR / "rova.db"
if os.environ.get("ROVA_DB"):
    _db_override = Path(os.environ["ROVA_DB"]).expanduser()
    DB_PATH = _db_override if _db_override.is_absolute() else (BASE_DIR / _db_override)
ALGERIA_PATH = BASE_DIR / "data" / "algeria.js"
DELIVERY_PATH = BASE_DIR / "data" / "delivery.js"
UPLOAD_DIR = BASE_DIR / "uploads"

COOKIE_NAME = "rova_admin"
SESSION_TTL = 12 * 3600
MAX_BODY = 4 * 1024 * 1024
MAX_UPLOAD = 15 * 1024 * 1024
MAX_QTY = 10
LOGIN_WINDOW = 15 * 60
LOGIN_MAX = 8
PBKDF2_ITERATIONS = 260_000

STATUSES = ["pending", "confirmed", "preparing", "shipped", "delivered", "cancelled", "returned"]
ACTIVE_STATUSES = {"pending", "confirmed", "preparing", "shipped"}
STATUS_LABELS = {
    "pending": "Order received",
    "confirmed": "Confirmed",
    "preparing": "Preparing",
    "shipped": "Shipped",
    "delivered": "Delivered",
    "cancelled": "Cancelled",
    "returned": "Returned",
}
STATUS_STEPS = ["pending", "confirmed", "preparing", "shipped", "delivered"]

DEFAULT_SETTINGS = {
    "brand_name": "ROVA",
    "brand_suffix": "SHOP",
    "tagline": "Quiet luxury, made for every day.",
    "announcement": "Complimentary delivery on orders over 15,000 DA  ·  Cash on delivery across Algeria",
    "hero_kicker": "Autumn / Winter 2026",
    "hero_title": "Elegance Is Always in Style.",
    "hero_subtitle": "Discover timeless pieces designed for modern women.",
    "hero_image": "/images/editorial/hero.jpg",
    "phone": "+213 540 60 20 19",
    "whatsapp": "213540602019",
    "email": "bonjour@rova.dz",
    "instagram": "rova.shop",
    "city": "Alger, Algérie",
    "support_hours": "Sunday – Thursday, 9:00 – 18:00",
    "free_delivery_over": "15000",
    "low_stock_threshold": "3",
    "return_window": "14 days",
    "cod_note": "Pay in cash when your order arrives. No card required.",
    "delivery_note": "Delivery times are typically 2–5 working days after confirmation.",
    "stock_reserve_note": "Stock is reserved as soon as an order is received.",
}


def now_str():
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def today_str():
    return datetime.now().strftime("%Y-%m-%d")


def load_js_object(path, variable):
    try:
        text = path.read_text(encoding="utf-8-sig")
    except FileNotFoundError:
        return {}
    start = text.find("{", text.find(variable))
    if start < 0:
        return {}
    payload = text[start:]
    # The seed files are JavaScript objects with comments, not strict JSON.
    payload = re.sub(r"/\*.*?\*/", "", payload, flags=re.S)
    payload = re.sub(r"(^|[^:])//[^\n]*", r"\1", payload)
    try:
        obj, _ = json.JSONDecoder().raw_decode(payload)
        return obj
    except json.JSONDecodeError:
        return {}


def load_algeria():
    data = load_js_object(ALGERIA_PATH, "window.ALGERIA")
    wilayas = data.get("wilayas", []) if isinstance(data, dict) else []
    out = {}
    for w in wilayas:
        code = str(w.get("code", "")).zfill(2)
        communes = []
        for c in w.get("communes", []):
            communes.append({"fr": c.get("fr", ""), "ar": c.get("ar", "")})
        out[code] = {"code": code, "name": w.get("fr", ""), "name_ar": w.get("ar", ""), "communes": communes}
    return out


def load_delivery_defaults():
    data = load_js_object(DELIVERY_PATH, "window.DELIVERY")
    return data if isinstance(data, dict) else {}


ALGERIA = load_algeria()
WILAYAS = ALGERIA
DELIVERY_DEFAULTS = load_delivery_defaults()


def fold(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(c for c in value if not unicodedata.combining(c))
    value = re.sub(r"[\s'’\-]+", " ", value)
    return value.strip().lower()


def clean_text(value, max_len=500):
    if value is None:
        return ""
    value = str(value).replace("\x00", " ").strip()
    value = re.sub(r"\s+", " ", value)
    return value[:max_len]


def clean_multiline(value, max_len=4000):
    if value is None:
        return ""
    value = str(value).replace("\x00", " ").replace("\r\n", "\n").strip()
    value = re.sub(r"[ \t]+", " ", value)
    return value[:max_len]


def normalize_phone(value):
    digits = re.sub(r"\D", "", str(value or ""))
    # Accept +213 / 00213 / 213 international forms and local 9-digit mobiles.
    if digits.startswith("00"):
        digits = digits[2:]
    if digits.startswith("213") and len(digits) == 12:
        digits = "0" + digits[3:]
    elif len(digits) == 9 and digits[:1] in ("5", "6", "7"):
        digits = "0" + digits
    return digits


def valid_phone(value):
    return bool(re.fullmatch(r"0[5-7]\d{8}", value or ""))


def parse_int(value, default=0, minimum=None, maximum=None):
    try:
        number = int(value)
    except (TypeError, ValueError):
        number = default
    if minimum is not None:
        number = max(minimum, number)
    if maximum is not None:
        number = min(maximum, number)
    return number


def slugify(value):
    value = unicodedata.normalize("NFKD", str(value or ""))
    value = "".join(c for c in value if not unicodedata.combining(c))
    value = re.sub(r"[^a-zA-Z0-9]+", "-", value.lower()).strip("-")
    return value[:80] or "item"


def bool_int(value, default=0):
    if isinstance(value, bool):
        return 1 if value else 0
    if value is None:
        return default
    if isinstance(value, (int, float)):
        return 1 if value else 0
    return 1 if str(value).strip().lower() in ("1", "true", "yes", "on") else 0


def safe_local_path(path):
    """Only allow image paths inside the application or absolute https URLs."""
    path = clean_text(path, 500)
    if not path:
        return ""
    if path.startswith("https://") or path.startswith("http://"):
        return path
    if not path.startswith("/"):
        return ""
    if path.startswith("/images/") or path.startswith("/uploads/"):
        if ".." in path or "\\" in path:
            return ""
        return path
    return ""


def safe_image_list(value):
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except Exception:
            value = [value]
    if not isinstance(value, list):
        return []
    out = []
    for item in value:
        item = safe_local_path(item)
        if item and item not in out:
            out.append(item)
    return out[:8]


def money(value):
    try:
        return int(round(float(value)))
    except (TypeError, ValueError):
        return 0


def new_ref(con):
    prefix = datetime.now().strftime("RV%y%m%d")
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    for _ in range(40):
        ref = prefix + "-" + "".join(secrets.choice(alphabet) for _ in range(5))
        row = con.execute("SELECT 1 FROM orders WHERE ref = ?", (ref,)).fetchone()
        if not row:
            return ref
    return prefix + "-" + secrets.token_hex(4).upper()
