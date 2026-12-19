"""Order creation, stock reservations, tracking and order administration."""
import json
import re
import secrets
from datetime import datetime

from .catalog import current_price, serialize_product
from .config import (
    ACTIVE_STATUSES,
    ALGERIA,
    MAX_QTY,
    STATUSES,
    STATUS_LABELS,
    clean_multiline,
    clean_text,
    fold,
    money,
    new_ref,
    normalize_phone,
    now_str,
    parse_int,
    valid_phone,
)


class OrderError(Exception):
    def __init__(self, status, code, extra=None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.extra = extra or {}


def resolve_promo(con, code, subtotal):
    code = clean_text(code, 40).upper()
    if not code:
        return None
    row = con.execute("SELECT * FROM promos WHERE UPPER(code) = ?", (code,)).fetchone()
    if not row or not row["active"]:
        raise OrderError(422, "promo_invalid")
    now = now_str()
    if row["starts_at"] and row["starts_at"] > now:
        raise OrderError(422, "promo_not_started")
    if row["expires_at"] and row["expires_at"] < now:
        raise OrderError(422, "promo_expired")
    if row["usage_limit"] and row["used_count"] >= row["usage_limit"]:
        raise OrderError(422, "promo_exhausted")
    if row["min_subtotal"] and subtotal < row["min_subtotal"]:
        raise OrderError(
            422, "promo_minimum",
            {"minimum": row["min_subtotal"], "subtotal": subtotal},
        )
    if row["kind"] == "fixed":
        discount = min(subtotal, money(row["value"]))
    else:
        discount = int(round(subtotal * money(row["value"]) / 100.0))
        discount = min(subtotal, max(0, discount))
    return {
        "id": row["id"],
        "code": row["code"],
        "kind": row["kind"],
        "value": row["value"],
        "discount": discount,
    }


def _delivery_for(con, code, commune, delivery_type):
    if code not in ALGERIA:
        raise OrderError(422, "invalid_wilaya")
    zone = con.execute("SELECT * FROM delivery_zones WHERE wilaya_code = ?", (code,)).fetchone()
    if not zone or not zone["active"]:
        raise OrderError(422, "delivery_unavailable")
    if delivery_type == "home" and not zone["home_enabled"]:
        raise OrderError(422, "home_delivery_unavailable")
    if delivery_type == "desk" and not zone["desk_enabled"]:
        raise OrderError(422, "desk_delivery_unavailable")
    override = con.execute(
        "SELECT * FROM commune_overrides WHERE wilaya_code = ? AND commune = ?",
        (code, commune),
    ).fetchone()
    if override:
        if delivery_type == "home" and not override["home_enabled"]:
            raise OrderError(422, "home_delivery_unavailable")
        if delivery_type == "desk" and not override["desk_enabled"]:
            raise OrderError(422, "desk_delivery_unavailable")
    fee = zone["home_fee"] if delivery_type == "home" else zone["desk_fee"]
    return int(fee or 0)


def _order_items(con, order_id):
    return con.execute(
        """SELECT oi.* FROM order_items oi WHERE oi.order_id = ? ORDER BY oi.id""",
        (order_id,),
    ).fetchall()


def _order_events(con, order_id):
    return con.execute(
        "SELECT * FROM order_events WHERE order_id = ? ORDER BY id",
        (order_id,),
    ).fetchall()


def serialize_order(con, row, include_items=True, include_events=True):
    if row is None:
        return None
    items = []
    if include_items:
        for it in _order_items(con, row["id"]):
            items.append({
                "id": it["id"],
                "productId": it["product_id"],
                "variantId": it["variant_id"],
                "name": it["product_name"],
                "color": it["color_name"],
                "size": it["size_name"],
                "sku": it["sku"],
                "qty": it["qty"],
                "unitPrice": it["unit_price"],
                "lineTotal": it["line_total"],
            })
    events = []
    if include_events:
        for ev in _order_events(con, row["id"]):
            events.append({
                "status": ev["status"],
                "label": STATUS_LABELS.get(ev["status"], ev["status"]),
                "note": ev["note"],
                "date": ev["created_at"],
            })
    carrier = None
    if row["carrier_id"]:
        carrier_row = con.execute("SELECT * FROM carriers WHERE id = ?", (row["carrier_id"],)).fetchone()
        if carrier_row:
            carrier = {
                "id": carrier_row["id"],
                "name": carrier_row["name"],
                "trackingUrl": carrier_row["tracking_url"],
            }
    return {
        "id": row["id"],
        "ref": row["ref"],
        "customerName": row["customer_name"],
        "phone": row["phone"],
        "email": row["email"],
        "wilayaCode": row["wilaya_code"],
        "wilayaName": row["wilaya_name"],
        "commune": row["commune"],
        "address": row["address"],
        "deliveryType": row["delivery_type"],
        "deliveryFee": row["delivery_fee"],
        "subtotal": row["subtotal"],
        "discount": row["discount"],
        "promoCode": row["promo_code"],
        "total": row["total"],
        "status": row["status"],
        "statusLabel": STATUS_LABELS.get(row["status"], row["status"]),
        "paymentMethod": row["payment_method"],
        "carrier": carrier,
        "trackingNumber": row["tracking_number"],
        "notes": row["notes"],
        "adminNotes": row["admin_notes"],
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
        "items": items,
        "events": events,
    }


def public_tracking(con, ref, phone):
    ref = clean_text(ref, 40).upper()
    phone = normalize_phone(phone)
    if not ref or not phone:
        raise OrderError(422, "missing_fields")
    row = con.execute(
        "SELECT * FROM orders WHERE UPPER(ref) = ? AND phone = ?",
        (ref, phone),
    ).fetchone()
    if not row:
        raise OrderError(404, "order_not_found")
    order = serialize_order(con, row, include_items=True, include_events=True)
    order["phone"] = "••• •• " + order["phone"][-2:]
    order["address"] = ""
    order["email"] = ""
    order["adminNotes"] = ""
    order["steps"] = [
        {
            "key": step,
            "label": STATUS_LABELS[step],
            "done": _step_done(order["status"], step),
            "current": order["status"] == step,
        }
        for step in ["pending", "confirmed", "preparing", "shipped", "delivered"]
    ]
    return order


def _step_done(status, step):
    if status in ("cancelled", "returned"):
        return step == "pending"
    order = ["pending", "confirmed", "preparing", "shipped", "delivered"]
    try:
        return order.index(status) >= order.index(step)
    except ValueError:
        return False


def create_order(con, payload, ip=""):
    idem = clean_text(payload.get("idempotencyKey"), 80)
    if idem:
        existing = con.execute("SELECT * FROM orders WHERE idempotency_key = ?", (idem,)).fetchone()
        if existing:
            return serialize_order(con, existing)

    customer = payload.get("customer") or {}
    name = clean_text(customer.get("name"), 80)
    phone = normalize_phone(customer.get("phone"))
    email = clean_text(customer.get("email"), 120)
    code = clean_text(payload.get("wilayaCode"), 2).zfill(2)
    commune = clean_text(payload.get("commune"), 100)
    address = clean_text(payload.get("address"), 300)
    delivery_type = clean_text(payload.get("deliveryType"), 10)
    notes = clean_multiline(payload.get("notes"), 500)
    promo_code = clean_text(payload.get("promoCode"), 40)

    if not (2 <= len(name) <= 80) or re.fullmatch(r"[\d\s]+", name):
        raise OrderError(422, "invalid_name")
    if not valid_phone(phone):
        raise OrderError(422, "invalid_phone")
    if email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[A-Za-z]{2,}", email):
        raise OrderError(422, "invalid_email")
    if code not in ALGERIA:
        raise OrderError(422, "invalid_wilaya")
    commune_names = {fold(c["fr"]): c["fr"] for c in ALGERIA[code]["communes"]}
    if fold(commune) not in commune_names:
        raise OrderError(422, "invalid_commune")
    commune = commune_names[fold(commune)]
    if delivery_type not in ("home", "desk"):
        raise OrderError(422, "invalid_delivery")
    if len(address) < 5:
        raise OrderError(422, "invalid_address")

    items = payload.get("items")
    if not isinstance(items, list) or not items:
        raise OrderError(422, "empty_order")
    if len(items) > 20:
        raise OrderError(422, "too_many_items")

    con.execute("BEGIN IMMEDIATE")
    try:
        if idem:
            existing = con.execute("SELECT * FROM orders WHERE idempotency_key = ?", (idem,)).fetchone()
            if existing:
                con.commit()
                return serialize_order(con, existing)

        wanted = {}
        for item in items:
            if not isinstance(item, dict):
                raise OrderError(422, "invalid_items")
            product_id = parse_int(item.get("productId"), 0, 1)
            color_id = parse_int(item.get("colorId"), 0, 1)
            size = clean_text(item.get("size"), 20)
            qty = parse_int(item.get("qty"), 0, 0, MAX_QTY)
            if not product_id or not color_id or not size or qty <= 0:
                raise OrderError(422, "invalid_items")
            key = (product_id, color_id, size)
            wanted[key] = wanted.get(key, 0) + qty
            if wanted[key] > MAX_QTY:
                raise OrderError(422, "max_quantity")

        lines = []
        subtotal = 0
        for (product_id, color_id, size), qty in wanted.items():
            product = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
            if not product or not product["active"]:
                raise OrderError(409, "product_unavailable", {"productId": product_id})
            color = con.execute(
                "SELECT * FROM product_colors WHERE id = ? AND product_id = ? AND active = 1",
                (color_id, product_id),
            ).fetchone()
            if not color:
                raise OrderError(409, "color_unavailable", {"colorId": color_id})
            size_row = con.execute(
                "SELECT * FROM product_sizes WHERE product_id = ? AND name = ?",
                (product_id, size),
            ).fetchone()
            if not size_row:
                raise OrderError(409, "size_unavailable", {"size": size})
            variant = con.execute(
                "SELECT * FROM variants WHERE product_id = ? AND color_id = ? AND size_id = ?",
                (product_id, color_id, size_row["id"]),
            ).fetchone()
            if not variant:
                raise OrderError(409, "variant_unavailable")
            available = variant["stock"] - variant["reserved"]
            if qty > available:
                raise OrderError(
                    409, "out_of_stock",
                    {"productId": product_id, "colorId": color_id, "size": size, "available": max(0, available)},
                )
            unit = current_price(product)
            line_total = unit * qty
            subtotal += line_total
            lines.append({
                "product": product,
                "color": color,
                "variant": variant,
                "size": size,
                "qty": qty,
                "unit": unit,
                "line_total": line_total,
            })

        promo = resolve_promo(con, promo_code, subtotal) if promo_code else None
        discount = promo["discount"] if promo else 0
        delivery_fee = _delivery_for(con, code, commune, delivery_type)
        free_over = parse_int(
            con.execute("SELECT value FROM settings WHERE key = 'free_delivery_over'").fetchone()["value"]
            if con.execute("SELECT value FROM settings WHERE key = 'free_delivery_over'").fetchone() else 0,
            0, 0,
        )
        if free_over and subtotal >= free_over:
            delivery_fee = 0
        total = max(0, subtotal - discount) + delivery_fee

        now = now_str()
        customer_row = con.execute("SELECT * FROM customers WHERE phone = ?", (phone,)).fetchone()
        if customer_row:
            con.execute(
                """UPDATE customers SET name = ?, email = ?, wilaya_code = ?, wilaya_name = ?,
                   commune = ?, address = ?, updated_at = ? WHERE id = ?""",
                (name, email, code, ALGERIA[code]["name"], commune, address, now, customer_row["id"]),
            )
            customer_id = customer_row["id"]
        else:
            cur = con.execute(
                """INSERT INTO customers
                   (name, phone, email, wilaya_code, wilaya_name, commune, address, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (name, phone, email, code, ALGERIA[code]["name"], commune, address, now, now),
            )
            customer_id = cur.lastrowid

        ref = new_ref(con)
        cur = con.execute(
            """INSERT INTO orders
               (ref, customer_id, customer_name, phone, email, wilaya_code, wilaya_name,
                commune, address, delivery_type, delivery_fee, subtotal, discount,
                promo_code, total, status, payment_method, notes, idempotency_key, ip,
                created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'cod', ?, ?, ?, ?, ?)""",
            (
                ref, customer_id, name, phone, email, code, ALGERIA[code]["name"],
                commune, address, delivery_type, delivery_fee, subtotal, discount,
                promo["code"] if promo else "", total, notes, idem or None, ip, now, now,
            ),
        )
        order_id = cur.lastrowid

        for line in lines:
            variant = line["variant"]
            con.execute(
                """INSERT INTO order_items
                   (order_id, product_id, variant_id, product_name, color_name, size_name,
                    sku, qty, unit_price, line_total)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                (
                    order_id, line["product"]["id"], variant["id"], line["product"]["name"],
                    line["color"]["name"], line["size"], variant["sku"], line["qty"],
                    line["unit"], line["line_total"],
                ),
            )
            con.execute(
                "UPDATE variants SET reserved = reserved + ?, updated_at = ? WHERE id = ?",
                (line["qty"], now, variant["id"]),
            )
            after = con.execute("SELECT * FROM variants WHERE id = ?", (variant["id"],)).fetchone()
            con.execute(
                """INSERT INTO stock_movements
                   (product_id, variant_id, order_id, kind, qty, stock_after, reserved_after, note, created_at)
                   VALUES (?, ?, ?, 'reserve', ?, ?, ?, ?, ?)""",
                (
                    line["product"]["id"], variant["id"], order_id, -line["qty"],
                    after["stock"], after["reserved"], "Order " + ref, now,
                ),
            )

        if promo:
            con.execute("UPDATE promos SET used_count = used_count + 1 WHERE id = ?", (promo["id"],))
        con.execute(
            "INSERT INTO order_events (order_id, status, note, created_at) VALUES (?, 'pending', ?, ?)",
            (order_id, "Order received online", now),
        )
        con.commit()
        row = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        return serialize_order(con, row)
    except Exception:
        con.rollback()
        raise


def update_order(con, order_id, payload):
    row = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    if not row:
        raise OrderError(404, "order_not_found")
    status = clean_text(payload.get("status"), 20) or row["status"]
    if status not in STATUSES:
        raise OrderError(422, "invalid_status")
    tracking = clean_text(payload.get("trackingNumber"), 80) if "trackingNumber" in payload else row["tracking_number"]
    admin_notes = clean_multiline(payload.get("adminNotes"), 1000) if "adminNotes" in payload else row["admin_notes"]
    carrier_id = row["carrier_id"]
    if "carrierId" in payload:
        cid = parse_int(payload.get("carrierId"), 0, 0)
        if cid:
            carrier = con.execute("SELECT id FROM carriers WHERE id = ?", (cid,)).fetchone()
            if not carrier:
                raise OrderError(422, "invalid_carrier")
            carrier_id = cid
        else:
            carrier_id = None

    old_status = row["status"]
    now = now_str()
    con.execute("BEGIN IMMEDIATE")
    try:
        if status != old_status:
            _change_status(con, row, status, now)
        con.execute(
            """UPDATE orders SET status = ?, tracking_number = ?, carrier_id = ?,
               admin_notes = ?, updated_at = ? WHERE id = ?""",
            (status, tracking, carrier_id, admin_notes, now, order_id),
        )
        if status != old_status:
            con.execute(
                "INSERT INTO order_events (order_id, status, note, created_at) VALUES (?, ?, ?, ?)",
                (order_id, status, clean_text(payload.get("note"), 200) or "Status updated by admin", now),
            )
        con.commit()
    except Exception:
        con.rollback()
        raise
    row = con.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
    return serialize_order(con, row)


def _change_status(con, order_row, new_status, now):
    old_status = order_row["status"]
    old_active = old_status in ACTIVE_STATUSES
    new_active = new_status in ACTIVE_STATUSES
    old_delivered = old_status == "delivered"
    new_delivered = new_status == "delivered"
    if old_active == new_active and old_delivered == new_delivered:
        return
    items = con.execute(
        """SELECT oi.*, v.id AS v_id, v.stock, v.reserved, v.sold
           FROM order_items oi LEFT JOIN variants v ON v.id = oi.variant_id
           WHERE oi.order_id = ?""",
        (order_row["id"],),
    ).fetchall()
    for item in items:
        if not item["v_id"]:
            continue
        qty = item["qty"]
        variant = con.execute("SELECT * FROM variants WHERE id = ?", (item["v_id"],)).fetchone()
        available = variant["stock"] - variant["reserved"]
        if not old_active and new_active:
            if available < qty:
                raise OrderError(409, "out_of_stock", {"variantId": variant["id"], "available": max(0, available)})
            con.execute("UPDATE variants SET reserved = reserved + ? WHERE id = ?", (qty, variant["id"]))
            _movement(con, item, "reserve", -qty, now)

        if old_active and not new_active:
            con.execute("UPDATE variants SET reserved = MAX(0, reserved - ?) WHERE id = ?", (qty, variant["id"]))
            _movement(con, item, "release", qty, now)

        if not old_delivered and new_delivered:
            current = con.execute("SELECT * FROM variants WHERE id = ?", (variant["id"],)).fetchone()
            if current["stock"] < qty:
                raise OrderError(409, "out_of_stock", {"variantId": variant["id"], "available": current["stock"]})
            con.execute(
                "UPDATE variants SET stock = stock - ?, sold = sold + ?, updated_at = ? WHERE id = ?",
                (qty, qty, now, variant["id"]),
            )
            _movement(con, item, "sale", -qty, now)

        if old_delivered and not new_delivered:
            con.execute(
                "UPDATE variants SET stock = stock + ?, sold = MAX(0, sold - ?), updated_at = ? WHERE id = ?",
                (qty, qty, now, variant["id"]),
            )
            _movement(con, item, "return", qty, now)


def _movement(con, item, kind, qty, now):
    current = con.execute("SELECT * FROM variants WHERE id = ?", (item["v_id"],)).fetchone()
    con.execute(
        """INSERT INTO stock_movements
           (product_id, variant_id, order_id, kind, qty, stock_after, reserved_after, note, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
        (
            item["product_id"], item["v_id"], item["order_id"], kind, qty,
            current["stock"], current["reserved"], "Status update", now,
        ),
    )


def list_orders(con, query):
    status = clean_text(query.get("status"), 20)
    search = clean_text(query.get("q"), 100)
    page = parse_int(query.get("page"), 1, 1)
    limit = parse_int(query.get("limit"), 25, 1, 100)
    date_from = clean_text(query.get("from"), 10)
    date_to = clean_text(query.get("to"), 10)
    where = []
    params = []
    if status and status in STATUSES:
        where.append("o.status = ?")
        params.append(status)
    if search:
        like = "%" + search + "%"
        where.append("(o.ref LIKE ? OR o.customer_name LIKE ? OR o.phone LIKE ? OR o.wilaya_name LIKE ? OR o.commune LIKE ?)")
        params.extend([like, like, like, like, like])
    if date_from:
        where.append("date(o.created_at) >= date(?)")
        params.append(date_from)
    if date_to:
        where.append("date(o.created_at) <= date(?)")
        params.append(date_to)
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    total = con.execute("SELECT COUNT(*) AS n FROM orders o" + clause, params).fetchone()["n"]
    offset = (page - 1) * limit
    rows = con.execute(
        "SELECT o.* FROM orders o" + clause + " ORDER BY o.created_at DESC, o.id DESC LIMIT ? OFFSET ?",
        params + [limit, offset],
    ).fetchall()
    orders = []
    for row in rows:
        order = serialize_order(con, row, include_items=True, include_events=False)
        order["itemCount"] = sum(i["qty"] for i in order["items"])
        order["itemsSummary"] = ", ".join(
            "{} / {} × {}".format(i["name"], i["color"], i["qty"]) for i in order["items"][:3]
        )
        orders.append(order)
    pages = max(1, (total + limit - 1) // limit)
    return {
        "orders": orders,
        "total": total,
        "page": page,
        "pages": pages,
        "statuses": [
            {"key": s, "label": STATUS_LABELS[s]} for s in STATUSES
        ],
    }


def orders_csv(con):
    import csv
    import io

    rows = con.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
    items = {}
    for it in con.execute("SELECT * FROM order_items ORDER BY id"):
        items.setdefault(it["order_id"], []).append(it)
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow([
        "Reference", "Date", "Status", "Customer", "Phone", "Email", "Wilaya",
        "Commune", "Address", "Delivery", "Carrier", "Tracking", "Items",
        "Subtotal", "Discount", "Delivery fee", "Total", "Notes",
    ])
    for row in rows:
        lines = "; ".join(
            "{} / {} / {} x{} = {}".format(
                it["product_name"], it["color_name"], it["size_name"], it["qty"], it["line_total"]
            )
            for it in items.get(row["id"], [])
        )
        writer.writerow([
            row["ref"], row["created_at"], row["status"], row["customer_name"],
            row["phone"], row["email"], "{} {}".format(row["wilaya_code"], row["wilaya_name"]),
            row["commune"], row["address"], row["delivery_type"], row["carrier_id"] or "",
            row["tracking_number"], lines, row["subtotal"], row["discount"],
            row["delivery_fee"], row["total"], row["notes"],
        ])
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")
