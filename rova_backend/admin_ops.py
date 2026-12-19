"""Admin customers, delivery network, carriers, promotions and site settings."""
import re

from .admin import AdminError
from .config import (
    ALGERIA,
    DEFAULT_SETTINGS,
    clean_multiline,
    clean_text,
    money,
    now_str,
    parse_int,
)
from .db import get_settings


def customers(con, query):
    search = clean_text(query.get("q"), 100)
    where = ""
    params = []
    if search:
        like = "%" + search + "%"
        where = " WHERE c.name LIKE ? OR c.phone LIKE ? OR c.wilaya_name LIKE ? OR c.commune LIKE ?"
        params = [like, like, like, like]
    rows = con.execute(
        """SELECT c.*,
                  (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS order_count,
                  (SELECT COALESCE(SUM(o.total),0) FROM orders o
                    WHERE o.customer_id = c.id AND o.status NOT IN ('cancelled','returned')) AS spent,
                  (SELECT MAX(o.created_at) FROM orders o WHERE o.customer_id = c.id) AS last_order
           FROM customers c
           """ + where + " ORDER BY last_order DESC, c.id DESC",
        params,
    ).fetchall()
    return {
        "customers": [{
            "id": r["id"],
            "name": r["name"],
            "phone": r["phone"],
            "email": r["email"],
            "wilayaCode": r["wilaya_code"],
            "wilaya": r["wilaya_name"],
            "commune": r["commune"],
            "address": r["address"],
            "orders": r["order_count"],
            "spent": r["spent"],
            "lastOrder": r["last_order"],
            "createdAt": r["created_at"],
        } for r in rows]
    }


def delivery(con):
    zones = {r["wilaya_code"]: r for r in con.execute("SELECT * FROM delivery_zones").fetchall()}
    wilayas = []
    for code, w in ALGERIA.items():
        z = zones.get(code)
        wilayas.append({
            "code": code,
            "name": w["name"],
            "nameAr": w["name_ar"],
            "homeFee": z["home_fee"] if z else 0,
            "deskFee": z["desk_fee"] if z else 0,
            "homeEnabled": bool(z["home_enabled"]) if z else False,
            "deskEnabled": bool(z["desk_enabled"]) if z else False,
            "active": bool(z["active"]) if z else False,
            "note": z["note"] if z else "",
            "communes": len(w["communes"]),
        })
    overrides = con.execute(
        """SELECT co.*, dz.name AS wilaya_name FROM commune_overrides co
           LEFT JOIN delivery_zones dz ON dz.wilaya_code = co.wilaya_code
           ORDER BY co.wilaya_code, co.commune"""
    ).fetchall()
    carriers = [dict(r) for r in con.execute("SELECT * FROM carriers ORDER BY sort, id").fetchall()]
    summary = {
        "wilayas": len(wilayas),
        "activeWilayas": sum(1 for w in wilayas if w["active"]),
        "homeWilayas": sum(1 for w in wilayas if w["active"] and w["homeEnabled"]),
        "deskWilayas": sum(1 for w in wilayas if w["active"] and w["deskEnabled"]),
        "carriers": len([c for c in carriers if c["active"]]),
        "overrides": len(overrides),
        "freeOver": parse_int(get_settings(con).get("free_delivery_over", "0"), 0, 0),
    }
    return {
        "wilayas": wilayas,
        "carriers": carriers,
        "overrides": [{
            "id": r["id"],
            "wilayaCode": r["wilaya_code"],
            "wilaya": r["wilaya_name"],
            "commune": r["commune"],
            "homeEnabled": bool(r["home_enabled"]),
            "deskEnabled": bool(r["desk_enabled"]),
        } for r in overrides],
        "summary": summary,
    }


def update_zone(con, code, data):
    code = clean_text(code, 2).zfill(2)
    if code not in ALGERIA:
        raise AdminError(404, "wilaya_not_found")
    row = con.execute("SELECT * FROM delivery_zones WHERE wilaya_code = ?", (code,)).fetchone()
    if not row:
        now = now_str()
        con.execute(
            """INSERT INTO delivery_zones
               (wilaya_code, name, home_fee, desk_fee, home_enabled, desk_enabled, active, note, updated_at)
               VALUES (?, ?, 0, 0, 1, 1, 1, '', ?)""",
            (code, ALGERIA[code]["name"], now),
        )
        row = con.execute("SELECT * FROM delivery_zones WHERE wilaya_code = ?", (code,)).fetchone()
    home = parse_int(data.get("homeFee"), row["home_fee"], 0)
    desk = parse_int(data.get("deskFee"), row["desk_fee"], 0)
    home_enabled = 1 if data.get("homeEnabled", bool(row["home_enabled"])) else 0
    desk_enabled = 1 if data.get("deskEnabled", bool(row["desk_enabled"])) else 0
    active = 1 if data.get("active", bool(row["active"])) else 0
    note = clean_text(data.get("note"), 200) if "note" in data else row["note"]
    con.execute(
        """UPDATE delivery_zones SET name=?, home_fee=?, desk_fee=?, home_enabled=?,
           desk_enabled=?, active=?, note=?, updated_at=? WHERE wilaya_code=?""",
        (ALGERIA[code]["name"], home, desk, home_enabled, desk_enabled, active, note, now_str(), code),
    )
    con.commit()
    return {
        "zone": {
            "code": code,
            "name": ALGERIA[code]["name"],
            "homeFee": home,
            "deskFee": desk,
            "homeEnabled": bool(home_enabled),
            "deskEnabled": bool(desk_enabled),
            "active": bool(active),
            "note": note,
        }
    }


def bulk_update_zones(con, data):
    updates = data.get("zones")
    if not isinstance(updates, list):
        raise AdminError(422, "invalid_zones")
    count = 0
    for item in updates:
        if not isinstance(item, dict):
            continue
        code = clean_text(item.get("code"), 2).zfill(2)
        if code in ALGERIA:
            update_zone(con, code, item)
            count += 1
    return {"ok": True, "updated": count}


def save_override(con, data):
    code = clean_text(data.get("wilayaCode"), 2).zfill(2)
    commune = clean_text(data.get("commune"), 100)
    if code not in ALGERIA:
        raise AdminError(422, "invalid_wilaya")
    valid = {c["fr"] for c in ALGERIA[code]["communes"]}
    if commune not in valid:
        raise AdminError(422, "invalid_commune")
    home = 1 if data.get("homeEnabled", True) else 0
    desk = 1 if data.get("deskEnabled", True) else 0
    now = now_str()
    con.execute(
        """INSERT INTO commune_overrides
           (wilaya_code, commune, home_enabled, desk_enabled, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(wilaya_code, commune) DO UPDATE SET
             home_enabled=excluded.home_enabled, desk_enabled=excluded.desk_enabled,
             updated_at=excluded.updated_at""",
        (code, commune, home, desk, now),
    )
    con.commit()
    row = con.execute(
        "SELECT * FROM commune_overrides WHERE wilaya_code=? AND commune=?", (code, commune)
    ).fetchone()
    return {"override": {
        "id": row["id"], "wilayaCode": code, "commune": commune,
        "homeEnabled": bool(home), "deskEnabled": bool(desk),
    }}


def delete_override(con, override_id):
    con.execute("DELETE FROM commune_overrides WHERE id = ?", (override_id,))
    con.commit()
    return {"ok": True}


def save_carrier(con, data, carrier_id=None):
    name = clean_text(data.get("name"), 80)
    if not name:
        raise AdminError(422, "name_required")
    phone = clean_text(data.get("phone"), 30)
    tracking = clean_text(data.get("trackingUrl"), 300)
    active = 1 if data.get("active", True) else 0
    sort = parse_int(data.get("sort"), 0)
    if carrier_id:
        con.execute(
            "UPDATE carriers SET name=?, phone=?, tracking_url=?, active=?, sort=? WHERE id=?",
            (name, phone, tracking, active, sort, carrier_id),
        )
    else:
        cur = con.execute(
            """INSERT INTO carriers (name, phone, tracking_url, logo, active, sort, created_at)
               VALUES (?, ?, ?, '', ?, ?, ?)""",
            (name, phone, tracking, active, sort, now_str()),
        )
        carrier_id = cur.lastrowid
    con.commit()
    row = con.execute("SELECT * FROM carriers WHERE id = ?", (carrier_id,)).fetchone()
    return {"carrier": dict(row)}


def delete_carrier(con, carrier_id):
    used = con.execute("SELECT COUNT(*) AS n FROM orders WHERE carrier_id = ?", (carrier_id,)).fetchone()["n"]
    if used:
        con.execute("UPDATE carriers SET active = 0 WHERE id = ?", (carrier_id,))
        con.commit()
        return {"ok": True, "deactivated": True}
    con.execute("DELETE FROM carriers WHERE id = ?", (carrier_id,))
    con.commit()
    return {"ok": True}


def _normalize_date(value, end=False):
    value = clean_text(value, 30)
    if not value:
        return ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        return value + (" 23:59:59" if end else " 00:00:00")
    return value


def promos(con):
    rows = con.execute("SELECT * FROM promos ORDER BY active DESC, id DESC").fetchall()
    return {"promos": [dict(r) for r in rows]}


def save_promo(con, data, promo_id=None):
    code = clean_text(data.get("code"), 40).upper().replace(" ", "")
    if not code or not re.fullmatch(r"[A-Z0-9_-]{2,40}", code):
        raise AdminError(422, "invalid_code")
    kind = clean_text(data.get("kind"), 10) or "percent"
    if kind not in ("percent", "fixed"):
        raise AdminError(422, "invalid_kind")
    value = parse_int(data.get("value"), 0, 0)
    if value <= 0:
        raise AdminError(422, "invalid_value")
    if kind == "percent" and value > 100:
        raise AdminError(422, "invalid_value")
    min_subtotal = parse_int(data.get("minSubtotal"), 0, 0)
    starts = _normalize_date(data.get("startsAt"))
    expires = _normalize_date(data.get("expiresAt"), end=True)
    if starts and expires and starts > expires:
        raise AdminError(422, "invalid_dates")
    usage_limit = parse_int(data.get("usageLimit"), 0, 0)
    active = 1 if data.get("active", True) else 0
    if promo_id:
        clash = con.execute("SELECT id FROM promos WHERE code=? AND id<>?", (code, promo_id)).fetchone()
    else:
        clash = con.execute("SELECT id FROM promos WHERE code=?", (code,)).fetchone()
    if clash:
        raise AdminError(409, "code_taken")
    if promo_id:
        con.execute(
            """UPDATE promos SET code=?, kind=?, value=?, min_subtotal=?, starts_at=?,
               expires_at=?, usage_limit=?, active=? WHERE id=?""",
            (code, kind, value, min_subtotal, starts, expires, usage_limit, active, promo_id),
        )
    else:
        cur = con.execute(
            """INSERT INTO promos
               (code, kind, value, min_subtotal, starts_at, expires_at, usage_limit,
                used_count, active, created_at)
               VALUES (?,?,?,?,?,?,?,0,?,?)""",
            (code, kind, value, min_subtotal, starts, expires, usage_limit, active, now_str()),
        )
        promo_id = cur.lastrowid
    con.commit()
    row = con.execute("SELECT * FROM promos WHERE id = ?", (promo_id,)).fetchone()
    return {"promo": dict(row)}


def delete_promo(con, promo_id):
    con.execute("DELETE FROM promos WHERE id = ?", (promo_id,))
    con.commit()
    return {"ok": True}


SETTING_KEYS = set(DEFAULT_SETTINGS.keys())


def admin_settings(con):
    settings = get_settings(con)
    return {"settings": settings}


def update_settings(con, data):
    values = data.get("settings") if isinstance(data.get("settings"), dict) else data
    if not isinstance(values, dict):
        raise AdminError(422, "invalid_settings")
    now = now_str()
    changed = []
    for key, value in values.items():
        key = str(key)
        if key not in SETTING_KEYS:
            continue
        if key in ("free_delivery_over", "low_stock_threshold"):
            value = str(parse_int(value, 0, 0))
        else:
            value = clean_multiline(value, 3000)
        con.execute(
            """INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
               ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at""",
            (key, value, now),
        )
        changed.append(key)
    con.commit()
    return {"ok": True, "updated": changed, "settings": get_settings(con)}
