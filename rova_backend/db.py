"""SQLite schema, seeding and authentication helpers."""
import hashlib
import hmac
import json
import os
import secrets
import sqlite3
from datetime import datetime, timedelta

from .config import (
    ACTIVE_STATUSES,
    ALGERIA,
    BASE_DIR,
    DB_PATH,
    DEFAULT_SETTINGS,
    DELIVERY_DEFAULTS,
    PBKDF2_ITERATIONS,
    SERVER_DIR,
    UPLOAD_DIR,
    now_str,
)


def db():
    con = sqlite3.connect(str(DB_PATH), timeout=20)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys = ON")
    con.execute("PRAGMA busy_timeout = 20000")
    return con


def hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, PBKDF2_ITERATIONS)
    return "pbkdf2${}${}${}".format(PBKDF2_ITERATIONS, salt.hex(), digest.hex())


def verify_password(password, stored):
    try:
        scheme, iterations, salt_hex, digest_hex = str(stored).split("$")
        if scheme != "pbkdf2":
            return False
        digest = hashlib.pbkdf2_hmac(
            "sha256", password.encode("utf-8"), bytes.fromhex(salt_hex), int(iterations)
        )
        return hmac.compare_digest(digest.hex(), digest_hex)
    except Exception:
        return False


def ensure_admin(con, password=None, announce=True):
    row = con.execute("SELECT id FROM admin_users WHERE username = 'admin'").fetchone()
    if row:
        return None
    password = password or os.environ.get("ROVA_ADMIN_PASSWORD") or secrets.token_urlsafe(14)
    now = now_str()
    con.execute(
        "INSERT INTO admin_users (username, password_hash, created_at, updated_at) VALUES ('admin', ?, ?, ?)",
        (hash_password(password), now, now),
    )
    if announce:
        print("\n  ROVA admin created")
        print("  URL      : http://127.0.0.1:8099/admin/")
        print("  Username : admin")
        print("  Password : {}\n".format(password))
        print("  Change it with: python server.py --set-password \"YourNewPassword!\"\n")
    return password


def set_admin_password(password):
    init_db(announce_admin=False)
    con = db()
    row = con.execute("SELECT id FROM admin_users WHERE username = 'admin'").fetchone()
    now = now_str()
    if row:
        con.execute(
            "UPDATE admin_users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(password), now, row["id"]),
        )
    else:
        con.execute(
            "INSERT INTO admin_users (username, password_hash, created_at, updated_at) VALUES ('admin', ?, ?, ?)",
            (hash_password(password), now, now),
        )
    con.execute("DELETE FROM sessions")
    con.commit()
    con.close()
    print("Admin password updated. All sessions were signed out.")


SCHEMA = """
CREATE TABLE IF NOT EXISTS categories (
    id          INTEGER PRIMARY KEY,
    slug        TEXT UNIQUE NOT NULL,
    name        TEXT NOT NULL,
    kicker      TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    image       TEXT NOT NULL DEFAULT '',
    sort        INTEGER NOT NULL DEFAULT 0,
    active      INTEGER NOT NULL DEFAULT 1,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
    id           INTEGER PRIMARY KEY,
    slug         TEXT UNIQUE NOT NULL,
    name         TEXT NOT NULL,
    category_id  INTEGER REFERENCES categories(id),
    price        INTEGER NOT NULL CHECK (price >= 0),
    compare_at   INTEGER NOT NULL DEFAULT 0,
    promo_price  INTEGER,
    sku          TEXT NOT NULL DEFAULT '',
    description  TEXT NOT NULL DEFAULT '',
    details      TEXT NOT NULL DEFAULT '',
    care         TEXT NOT NULL DEFAULT '',
    badge        TEXT NOT NULL DEFAULT '',
    active       INTEGER NOT NULL DEFAULT 1,
    featured     INTEGER NOT NULL DEFAULT 0,
    new_arrival  INTEGER NOT NULL DEFAULT 1,
    bestseller   INTEGER NOT NULL DEFAULT 0,
    sort         INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS product_colors (
    id         INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    slug       TEXT NOT NULL,
    hex        TEXT NOT NULL DEFAULT '#cccccc',
    images     TEXT NOT NULL DEFAULT '[]',
    sort       INTEGER NOT NULL DEFAULT 0,
    active     INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS product_sizes (
    id         INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    name       TEXT NOT NULL,
    sort       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS variants (
    id         INTEGER PRIMARY KEY,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    color_id   INTEGER NOT NULL REFERENCES product_colors(id) ON DELETE CASCADE,
    size_id    INTEGER NOT NULL REFERENCES product_sizes(id) ON DELETE CASCADE,
    sku        TEXT NOT NULL DEFAULT '',
    stock      INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
    reserved   INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0),
    sold       INTEGER NOT NULL DEFAULT 0 CHECK (sold >= 0),
    low_stock  INTEGER NOT NULL DEFAULT 3,
    updated_at TEXT NOT NULL,
    UNIQUE (product_id, color_id, size_id)
);

CREATE TABLE IF NOT EXISTS customers (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    phone       TEXT UNIQUE NOT NULL,
    email       TEXT NOT NULL DEFAULT '',
    wilaya_code TEXT NOT NULL DEFAULT '',
    wilaya_name TEXT NOT NULL DEFAULT '',
    commune     TEXT NOT NULL DEFAULT '',
    address     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
    id               INTEGER PRIMARY KEY,
    ref              TEXT UNIQUE NOT NULL,
    customer_id      INTEGER REFERENCES customers(id),
    customer_name    TEXT NOT NULL,
    phone            TEXT NOT NULL,
    email            TEXT NOT NULL DEFAULT '',
    wilaya_code      TEXT NOT NULL,
    wilaya_name      TEXT NOT NULL,
    commune          TEXT NOT NULL,
    address          TEXT NOT NULL DEFAULT '',
    delivery_type    TEXT NOT NULL CHECK (delivery_type IN ('home', 'desk')),
    delivery_fee     INTEGER NOT NULL DEFAULT 0,
    subtotal         INTEGER NOT NULL DEFAULT 0,
    discount         INTEGER NOT NULL DEFAULT 0,
    promo_code       TEXT NOT NULL DEFAULT '',
    total            INTEGER NOT NULL DEFAULT 0,
    status           TEXT NOT NULL DEFAULT 'pending',
    payment_method   TEXT NOT NULL DEFAULT 'cod',
    carrier_id       INTEGER REFERENCES carriers(id),
    tracking_number  TEXT NOT NULL DEFAULT '',
    notes            TEXT NOT NULL DEFAULT '',
    admin_notes      TEXT NOT NULL DEFAULT '',
    idempotency_key  TEXT UNIQUE,
    ip               TEXT NOT NULL DEFAULT '',
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
    id           INTEGER PRIMARY KEY,
    order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    product_id   INTEGER NOT NULL REFERENCES products(id),
    variant_id   INTEGER REFERENCES variants(id),
    product_name TEXT NOT NULL,
    color_name   TEXT NOT NULL,
    size_name    TEXT NOT NULL,
    sku          TEXT NOT NULL DEFAULT '',
    qty          INTEGER NOT NULL CHECK (qty > 0),
    unit_price   INTEGER NOT NULL,
    line_total   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS order_events (
    id         INTEGER PRIMARY KEY,
    order_id   INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
    status     TEXT NOT NULL,
    note       TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_movements (
    id           INTEGER PRIMARY KEY,
    product_id   INTEGER NOT NULL REFERENCES products(id),
    variant_id   INTEGER REFERENCES variants(id),
    order_id     INTEGER REFERENCES orders(id),
    kind         TEXT NOT NULL,
    qty          INTEGER NOT NULL,
    stock_after  INTEGER NOT NULL DEFAULT 0,
    reserved_after INTEGER NOT NULL DEFAULT 0,
    note         TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delivery_zones (
    wilaya_code  TEXT PRIMARY KEY,
    name         TEXT NOT NULL,
    home_fee     INTEGER NOT NULL DEFAULT 0,
    desk_fee     INTEGER NOT NULL DEFAULT 0,
    home_enabled INTEGER NOT NULL DEFAULT 1,
    desk_enabled INTEGER NOT NULL DEFAULT 1,
    active       INTEGER NOT NULL DEFAULT 1,
    note         TEXT NOT NULL DEFAULT '',
    updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS commune_overrides (
    id           INTEGER PRIMARY KEY,
    wilaya_code  TEXT NOT NULL,
    commune      TEXT NOT NULL,
    home_enabled INTEGER NOT NULL DEFAULT 1,
    desk_enabled INTEGER NOT NULL DEFAULT 1,
    updated_at   TEXT NOT NULL,
    UNIQUE (wilaya_code, commune)
);

CREATE TABLE IF NOT EXISTS carriers (
    id           INTEGER PRIMARY KEY,
    name         TEXT NOT NULL,
    phone        TEXT NOT NULL DEFAULT '',
    tracking_url TEXT NOT NULL DEFAULT '',
    logo         TEXT NOT NULL DEFAULT '',
    active       INTEGER NOT NULL DEFAULT 1,
    sort         INTEGER NOT NULL DEFAULT 0,
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS promos (
    id           INTEGER PRIMARY KEY,
    code         TEXT UNIQUE NOT NULL,
    kind         TEXT NOT NULL DEFAULT 'percent',
    value        INTEGER NOT NULL DEFAULT 0,
    min_subtotal INTEGER NOT NULL DEFAULT 0,
    starts_at    TEXT NOT NULL DEFAULT '',
    expires_at   TEXT NOT NULL DEFAULT '',
    usage_limit  INTEGER NOT NULL DEFAULT 0,
    used_count   INTEGER NOT NULL DEFAULT 0,
    active       INTEGER NOT NULL DEFAULT 1,
    created_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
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

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);
CREATE INDEX IF NOT EXISTS idx_colors_product ON product_colors(product_id);
CREATE INDEX IF NOT EXISTS idx_sizes_product ON product_sizes(product_id);
CREATE INDEX IF NOT EXISTS idx_variants_product ON variants(product_id);
CREATE INDEX IF NOT EXISTS idx_orders_created ON orders(created_at);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_phone ON orders(phone);
CREATE INDEX IF NOT EXISTS idx_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_items_product ON order_items(product_id);
CREATE INDEX IF NOT EXISTS idx_events_order ON order_events(order_id);
CREATE INDEX IF NOT EXISTS idx_moves_product ON stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_moves_variant ON stock_movements(variant_id);
"""


CATEGORIES = [
    {
        "slug": "coats",
        "name": "Classic Coats",
        "kicker": "Outerwear",
        "description": "Considered silhouettes in soft wool. Designed to layer beautifully, season after season.",
        "image": "/images/editorial/look-beige.jpg",
        "sort": 1,
    },
    {
        "slug": "trousers",
        "name": "Elegant Trousers",
        "kicker": "Tailoring",
        "description": "Clean lines, a high waist and an impeccable drape. The quiet foundation of a modern wardrobe.",
        "image": "/images/editorial/trousers.jpg",
        "sort": 2,
    },
    {
        "slug": "boots",
        "name": "Classic High-Heeled Boots",
        "kicker": "Footwear",
        "description": "Sculpted heels and refined leather finishes. Made to ground every winter look.",
        "image": "/images/editorial/boots.jpg",
        "sort": 3,
    },
]


PRODUCTS = [
    {
        "slug": "signature-wool-coat",
        "name": "The Signature Wool Coat",
        "category": "coats",
        "price": 9800,
        "compare_at": 0,
        "promo_price": None,
        "sku": "ROV-COAT-001",
        "description": (
            "A longline silhouette cut from a soft wool blend, with a clean notch lapel, "
            "dropped shoulder and deep side pockets. Fully lined for warmth and finished "
            "with a discreet tonal button. Designed to sit beautifully over tailoring or knitwear."
        ),
        "details": "Longline cut · Notch lapel · Fully lined · Two side pockets · Tonal buttons",
        "care": "Dry clean only. Store on a padded hanger away from direct sunlight.",
        "badge": "Signature",
        "featured": 1,
        "new_arrival": 1,
        "bestseller": 1,
        "sort": 1,
        "sizes": ["S", "M", "L", "XL"],
        "colors": [
            {
                "name": "Ivory",
                "slug": "ivory",
                "hex": "#ece5d8",
                "images": ["/images/products/coat-ivory-1.jpg"],
                "stock": {"S": 3, "M": 4, "L": 3, "XL": 2},
            },
            {
                "name": "Beige",
                "slug": "beige",
                "hex": "#c8b091",
                "images": ["/images/products/coat-beige-1.jpg", "/images/products/coat-beige-2.jpg"],
                "stock": {"S": 5, "M": 8, "L": 6, "XL": 3},
            },
            {
                "name": "Black",
                "slug": "black",
                "hex": "#1d1d1f",
                "images": ["/images/products/coat-black-1.jpg", "/images/products/coat-black-2.jpg"],
                "stock": {"S": 4, "M": 6, "L": 3, "XL": 2},
            },
            {
                "name": "Grey",
                "slug": "grey",
                "hex": "#9b9d9e",
                "images": ["/images/products/coat-grey-1.jpg"],
                "stock": {"S": 3, "M": 5, "L": 4, "XL": 2},
            },
        ],
    },
    {
        "slug": "classic-tailored-trousers",
        "name": "The Classic Tailored Trousers",
        "category": "trousers",
        "price": 4800,
        "compare_at": 0,
        "promo_price": None,
        "sku": "ROV-TRS-001",
        "description": (
            "A high-waisted, straight-leg trouser with a pressed centre crease and a fluid fall. "
            "Cut with a clean waistband and discreet side pockets, it moves easily between "
            "day and evening. Wear with the matching coat for a composed, head-to-toe line."
        ),
        "details": "High waist · Straight leg · Centre crease · Side pockets · Full length",
        "care": "Dry clean recommended. Cool iron on the reverse.",
        "badge": "Essential",
        "featured": 1,
        "new_arrival": 1,
        "bestseller": 1,
        "sort": 2,
        "sizes": ["36", "38", "40", "42", "44"],
        "colors": [
            {
                "name": "White",
                "slug": "white",
                "hex": "#f4f1e9",
                "images": ["/images/products/trousers-ivory-1.jpg"],
                "stock": {"36": 3, "38": 4, "40": 5, "42": 3, "44": 2},
            },
            {
                "name": "Beige",
                "slug": "beige",
                "hex": "#c8b091",
                "images": ["/images/products/trousers-beige-1.jpg"],
                "stock": {"36": 5, "38": 7, "40": 8, "42": 5, "44": 3},
            },
            {
                "name": "Black",
                "slug": "black",
                "hex": "#1d1d1f",
                "images": ["/images/products/trousers-black-1.jpg"],
                "stock": {"36": 4, "38": 6, "40": 5, "42": 4, "44": 2},
            },
            {
                "name": "Grey",
                "slug": "grey",
                "hex": "#9b9d9e",
                "images": ["/images/products/trousers-grey-1.jpg"],
                "stock": {"36": 3, "38": 5, "40": 4, "42": 3, "44": 1},
            },
        ],
    },
    {
        "slug": "sculpted-heel-boot",
        "name": "The Sculpted Heel Boot",
        "category": "boots",
        "price": 7000,
        "compare_at": 0,
        "promo_price": None,
        "sku": "ROV-BOOT-001",
        "description": (
            "A refined ankle boot set on a sculpted block heel. The clean shaft and softly "
            "almond toe bring an architectural finish to coats and tailored trousers alike. "
            "A winter wardrobe foundation, made to be worn season after season."
        ),
        "details": "Sculpted block heel · Ankle height · Almond toe · Side zip · Leather lining",
        "care": "Wipe with a soft dry cloth. Store with shoe trees away from direct heat.",
        "badge": "New season",
        "featured": 1,
        "new_arrival": 1,
        "bestseller": 0,
        "sort": 3,
        "sizes": ["36", "37", "38", "39", "40", "41"],
        "colors": [
            {
                "name": "Black",
                "slug": "black",
                "hex": "#1d1d1f",
                "images": ["/images/products/boots-black-1.jpg", "/images/products/boots-black-2.jpg"],
                "stock": {"36": 4, "37": 6, "38": 7, "39": 6, "40": 4, "41": 3},
            },
            {
                "name": "Grey",
                "slug": "grey",
                "hex": "#9b9d9e",
                "images": ["/images/products/boots-grey-1.jpg"],
                "stock": {"36": 2, "37": 4, "38": 5, "39": 3, "40": 2, "41": 1},
            },
            {
                "name": "Beige",
                "slug": "beige",
                "hex": "#c8b091",
                "images": ["/images/products/boots-beige-1.jpg"],
                "stock": {"36": 3, "37": 5, "38": 6, "39": 5, "40": 4, "41": 2},
            },
            {
                "name": "Cream",
                "slug": "cream",
                "hex": "#eee7db",
                "images": ["/images/products/boots-ivory-1.jpg"],
                "stock": {"36": 2, "37": 4, "38": 5, "39": 4, "40": 3, "41": 2},
            },
        ],
    },
]


CARRIERS = [
    ("Yalidine Express", "", "https://www.yalidine.app/suivi", 1, 1),
    ("ZR Express", "", "https://zrexpress-dz.com/suivi", 2, 2),
    ("Maystro Delivery", "", "", 1, 3),
]


def _seed_categories(con, now):
    for cat in CATEGORIES:
        con.execute(
            """INSERT OR IGNORE INTO categories
               (slug, name, kicker, description, image, sort, active, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)""",
            (cat["slug"], cat["name"], cat["kicker"], cat["description"], cat["image"], cat["sort"], now, now),
        )


def _seed_products(con, now):
    existing = con.execute("SELECT COUNT(*) AS n FROM products").fetchone()["n"]
    if existing:
        return
    categories = {r["slug"]: r["id"] for r in con.execute("SELECT id, slug FROM categories").fetchall()}
    for item in PRODUCTS:
        cur = con.execute(
            """INSERT INTO products
               (slug, name, category_id, price, compare_at, promo_price, sku, description,
                details, care, badge, active, featured, new_arrival, bestseller, sort,
                created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)""",
            (
                item["slug"], item["name"], categories.get(item["category"]), item["price"],
                item["compare_at"], item["promo_price"], item["sku"], item["description"],
                item["details"], item["care"], item["badge"], item["featured"],
                item["new_arrival"], item["bestseller"], item["sort"], now, now,
            ),
        )
        product_id = cur.lastrowid
        size_ids = {}
        for idx, size in enumerate(item["sizes"]):
            sc = con.execute(
                "INSERT INTO product_sizes (product_id, name, sort) VALUES (?, ?, ?)",
                (product_id, size, idx),
            )
            size_ids[size] = sc.lastrowid
        for cidx, color in enumerate(item["colors"]):
            cc = con.execute(
                """INSERT INTO product_colors
                   (product_id, name, slug, hex, images, sort, active)
                   VALUES (?, ?, ?, ?, ?, ?, 1)""",
                (
                    product_id, color["name"], color["slug"], color["hex"],
                    json.dumps(color["images"], ensure_ascii=False), cidx,
                ),
            )
            color_id = cc.lastrowid
            for size in item["sizes"]:
                stock = int(color["stock"].get(size, 0))
                sku = "{}-{}-{}".format(item["sku"], color["slug"][:3].upper(), size)
                con.execute(
                    """INSERT INTO variants
                       (product_id, color_id, size_id, sku, stock, reserved, sold, low_stock, updated_at)
                       VALUES (?, ?, ?, ?, ?, 0, 0, 3, ?)""",
                    (product_id, color_id, size_ids[size], sku, stock, now),
                )


def _seed_delivery(con, now):
    fees = DELIVERY_DEFAULTS.get("fees", {}) if isinstance(DELIVERY_DEFAULTS, dict) else {}
    existing = con.execute("SELECT COUNT(*) AS n FROM delivery_zones").fetchone()["n"]
    if existing:
        # Earlier builds parsed the commented seed file as JSON and stored zero
        # fees. Backfill those untouched rows from the documented working rates.
        for code, wilaya in ALGERIA.items():
            fee = fees.get(code, {}) if isinstance(fees, dict) else {}
            if not fee:
                continue
            con.execute(
                """UPDATE delivery_zones
                   SET home_fee = ?, desk_fee = ?, updated_at = ?
                   WHERE wilaya_code = ? AND home_fee = 0 AND desk_fee = 0
                     AND note LIKE 'Initial working rate%'""",
                (int(fee.get("home", 0) or 0), int(fee.get("desk", 0) or 0), now, code),
            )
        return
    for code, wilaya in ALGERIA.items():
        fee = fees.get(code, {}) if isinstance(fees, dict) else {}
        con.execute(
            """INSERT INTO delivery_zones
               (wilaya_code, name, home_fee, desk_fee, home_enabled, desk_enabled,
                active, note, updated_at)
               VALUES (?, ?, ?, ?, 1, 1, 1, ?, ?)""",
            (
                code, wilaya["name"], int(fee.get("home", 0) or 0), int(fee.get("desk", 0) or 0),
                "Initial working rate — review in Delivery settings.", now,
            ),
        )


def _seed_carriers(con, now):
    existing = con.execute("SELECT COUNT(*) AS n FROM carriers").fetchone()["n"]
    if existing:
        return
    for name, phone, tracking, active, sort in CARRIERS:
        con.execute(
            """INSERT INTO carriers (name, phone, tracking_url, logo, active, sort, created_at)
               VALUES (?, ?, ?, '', ?, ?, ?)""",
            (name, phone, tracking, active, sort, now),
        )


def _seed_settings(con, now):
    for key, value in DEFAULT_SETTINGS.items():
        con.execute(
            "INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)",
            (key, value, now),
        )


def init_db(announce_admin=True):
    SERVER_DIR.mkdir(parents=True, exist_ok=True)
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
    con = db()
    con.execute("PRAGMA journal_mode = WAL")
    con.executescript(SCHEMA)
    now = now_str()
    _seed_categories(con, now)
    _seed_products(con, now)
    _seed_delivery(con, now)
    _seed_carriers(con, now)
    _seed_settings(con, now)
    ensure_admin(con, announce=announce_admin)
    con.commit()
    con.close()


def get_settings(con):
    rows = con.execute("SELECT key, value FROM settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def get_setting(con, key, default=""):
    row = con.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def session_cleanup(con):
    con.execute("DELETE FROM sessions WHERE expires_at < ?", (now_str(),))
