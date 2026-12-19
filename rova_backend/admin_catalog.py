"""Admin catalogue, variant inventory and category operations."""
import json

from .admin import AdminError
from .catalog import serialize_category, serialize_product
from .config import (
    clean_multiline,
    clean_text,
    fold,
    money,
    now_str,
    parse_int,
    safe_image_list,
    slugify,
)


def _check_slug_unique(con, slug, product_id=None):
    if product_id:
        row = con.execute("SELECT id FROM products WHERE slug = ? AND id <> ?", (slug, product_id)).fetchone()
    else:
        row = con.execute("SELECT id FROM products WHERE slug = ?", (slug,)).fetchone()
    if row:
        raise AdminError(409, "slug_taken")


def _check_category(con, category_id):
    if not category_id:
        return
    row = con.execute("SELECT id FROM categories WHERE id = ?", (category_id,)).fetchone()
    if not row:
        raise AdminError(422, "invalid_category")


def products(con):
    rows = con.execute("SELECT * FROM products ORDER BY sort, id").fetchall()
    items = [serialize_product(con, r, include_inactive=True) for r in rows]
    cats = [serialize_category(r) for r in con.execute("SELECT * FROM categories ORDER BY sort, id").fetchall()]
    return {"products": items, "categories": cats}


def product(con, product_id):
    row = con.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not row:
        raise AdminError(404, "product_not_found")
    return {"product": serialize_product(con, row, include_inactive=True)}


def _sync_product(con, product_id, data, is_new=False):
    name = clean_text(data.get("name"), 140)
    if not name:
        raise AdminError(422, "name_required")
    slug = slugify(data.get("slug") or name)
    _check_slug_unique(con, slug, None if is_new else product_id)
    category_id = parse_int(data.get("categoryId"), 0, 0)
    _check_category(con, category_id)
    price = parse_int(data.get("price"), 0, 0)
    if price <= 0:
        raise AdminError(422, "price_required")
    compare_at = parse_int(data.get("compareAt"), 0, 0)
    promo_raw = data.get("promoPrice")
    promo_price = None
    if promo_raw not in (None, "", 0, "0"):
        promo_price = parse_int(promo_raw, 0, 0)
        if promo_price >= price:
            raise AdminError(422, "promo_must_be_lower")
    sku = clean_text(data.get("sku"), 80) or "ROV-" + slug[:20].upper()
    colors = data.get("colors") or []
    sizes = data.get("sizes") or []
    if not isinstance(colors, list) or not colors:
        raise AdminError(422, "colors_required")
    if not isinstance(sizes, list) or not sizes:
        raise AdminError(422, "sizes_required")
    clean_sizes = []
    for s in sizes:
        value = clean_text(s if isinstance(s, str) else (s.get("name") if isinstance(s, dict) else ""), 20)
        if value and value not in clean_sizes:
            clean_sizes.append(value)
    if not clean_sizes:
        raise AdminError(422, "sizes_required")

    now = now_str()
    fields = {
        "slug": slug,
        "name": name,
        "category_id": category_id or None,
        "price": price,
        "compare_at": compare_at,
        "promo_price": promo_price,
        "sku": sku,
        "description": clean_multiline(data.get("description"), 5000),
        "details": clean_multiline(data.get("details"), 3000),
        "care": clean_multiline(data.get("care"), 2000),
        "badge": clean_text(data.get("badge"), 40),
        "active": 1 if data.get("active", True) else 0,
        "featured": 1 if data.get("featured") else 0,
        "new_arrival": 1 if data.get("newArrival", True) else 0,
        "bestseller": 1 if data.get("bestseller") else 0,
        "sort": parse_int(data.get("sort"), 0),
    }

    if is_new:
        cur = con.execute(
            """INSERT INTO products
               (slug, name, category_id, price, compare_at, promo_price, sku, description,
                details, care, badge, active, featured, new_arrival, bestseller, sort,
                created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                fields["slug"], fields["name"], fields["category_id"], fields["price"],
                fields["compare_at"], fields["promo_price"], fields["sku"], fields["description"],
                fields["details"], fields["care"], fields["badge"], fields["active"],
                fields["featured"], fields["new_arrival"], fields["bestseller"], fields["sort"], now, now,
            ),
        )
        product_id = cur.lastrowid
    else:
        con.execute(
            """UPDATE products SET slug=?, name=?, category_id=?, price=?, compare_at=?,
               promo_price=?, sku=?, description=?, details=?, care=?, badge=?, active=?,
               featured=?, new_arrival=?, bestseller=?, sort=?, updated_at=? WHERE id=?""",
            (
                fields["slug"], fields["name"], fields["category_id"], fields["price"],
                fields["compare_at"], fields["promo_price"], fields["sku"], fields["description"],
                fields["details"], fields["care"], fields["badge"], fields["active"],
                fields["featured"], fields["new_arrival"], fields["bestseller"], fields["sort"], now,
                product_id,
            ),
        )

    # sizes: add missing, keep existing (history-safe)
    size_rows = con.execute("SELECT * FROM product_sizes WHERE product_id = ?", (product_id,)).fetchall()
    size_by_name = {r["name"]: r for r in size_rows}
    for idx, size in enumerate(clean_sizes):
        if size not in size_by_name:
            cur = con.execute(
                "INSERT INTO product_sizes (product_id, name, sort) VALUES (?, ?, ?)",
                (product_id, size, idx),
            )
            size_by_name[size] = {"id": cur.lastrowid, "name": size}
        else:
            con.execute("UPDATE product_sizes SET sort = ? WHERE id = ?", (idx, size_by_name[size]["id"]))

    existing_colors = con.execute("SELECT * FROM product_colors WHERE product_id = ?", (product_id,)).fetchall()
    existing_by_id = {r["id"]: r for r in existing_colors}
    seen_color_ids = set()

    for idx, color in enumerate(colors):
        if not isinstance(color, dict):
            raise AdminError(422, "invalid_color")
        cname = clean_text(color.get("name"), 40)
        if not cname:
            raise AdminError(422, "color_name_required")
        images = safe_image_list(color.get("images"))
        if not images:
            raise AdminError(422, "color_image_required")
        cslug = slugify(color.get("slug") or cname)
        hex_value = clean_text(color.get("hex"), 20) or "#cccccc"
        if not _re_hex(hex_value):
            hex_value = "#cccccc"
        cid = parse_int(color.get("id"), 0, 0)
        if not cid or cid not in existing_by_id:
            for existing in existing_colors:
                if existing["id"] in seen_color_ids:
                    continue
                if existing["slug"] == cslug or fold(existing["name"]) == fold(cname):
                    cid = existing["id"]
                    break
        active = 1 if color.get("active", True) else 0
        if cid and cid in existing_by_id:
            con.execute(
                """UPDATE product_colors SET name=?, slug=?, hex=?, images=?, sort=?, active=?
                   WHERE id=? AND product_id=?""",
                (cname, cslug, hex_value, json.dumps(images, ensure_ascii=False), idx, active, cid, product_id),
            )
        else:
            cur = con.execute(
                """INSERT INTO product_colors
                   (product_id, name, slug, hex, images, sort, active) VALUES (?,?,?,?,?,?,?)""",
                (product_id, cname, cslug, hex_value, json.dumps(images, ensure_ascii=False), idx, active),
            )
            cid = cur.lastrowid
        seen_color_ids.add(cid)
        stock_map = color.get("stock") or {}
        if not isinstance(stock_map, dict):
            stock_map = {}
        low_stock = parse_int(color.get("lowStock"), 3, 0, 999)
        for size in clean_sizes:
            size_id = size_by_name[size]["id"]
            variant = con.execute(
                "SELECT * FROM variants WHERE product_id=? AND color_id=? AND size_id=?",
                (product_id, cid, size_id),
            ).fetchone()
            raw_stock = stock_map.get(size, None)
            if raw_stock is None and variant:
                new_stock = variant["stock"]
            else:
                new_stock = parse_int(raw_stock, 0, 0)
            if variant:
                if new_stock < variant["reserved"]:
                    raise AdminError(422, "stock_below_reserved", {
                        "color": cname, "size": size, "reserved": variant["reserved"]
                    })
                if new_stock != variant["stock"]:
                    con.execute(
                        "UPDATE variants SET stock=?, low_stock=?, updated_at=? WHERE id=?",
                        (new_stock, low_stock, now, variant["id"]),
                    )
                    con.execute(
                        """INSERT INTO stock_movements
                           (product_id, variant_id, order_id, kind, qty, stock_after, reserved_after, note, created_at)
                           VALUES (?, ?, NULL, 'adjust', ?, ?, ?, ?, ?)""",
                        (
                            product_id, variant["id"], new_stock - variant["stock"], new_stock,
                            variant["reserved"], "Catalogue edit", now,
                        ),
                    )
                else:
                    con.execute("UPDATE variants SET low_stock=? WHERE id=?", (low_stock, variant["id"]))
            else:
                variant_sku = "{}-{}-{}".format(sku, cslug[:3].upper(), size)
                con.execute(
                    """INSERT INTO variants
                       (product_id, color_id, size_id, sku, stock, reserved, sold, low_stock, updated_at)
                       VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?)""",
                    (product_id, cid, size_id, variant_sku, new_stock, low_stock, now),
                )

    for cid, row in existing_by_id.items():
        if cid not in seen_color_ids:
            con.execute("UPDATE product_colors SET active = 0 WHERE id = ?", (cid,))
    return product_id


def _re_hex(value):
    return bool(__import__("re").fullmatch(r"#[0-9a-fA-F]{3,8}", value or ""))


def save_product(con, data, product_id=None):
    is_new = product_id is None
    con.execute("BEGIN IMMEDIATE")
    try:
        pid = _sync_product(con, product_id, data, is_new=is_new)
        con.commit()
    except Exception:
        con.rollback()
        raise
    row = con.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    return {"product": serialize_product(con, row, include_inactive=True)}


def delete_product(con, product_id):
    row = con.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone()
    if not row:
        raise AdminError(404, "product_not_found")
    used = con.execute("SELECT COUNT(*) AS n FROM order_items WHERE product_id = ?", (product_id,)).fetchone()["n"]
    if used:
        con.execute("UPDATE products SET active = 0, updated_at = ? WHERE id = ?", (now_str(), product_id))
        return {"ok": True, "deactivated": True}
    con.execute("DELETE FROM stock_movements WHERE product_id = ?", (product_id,))
    con.execute("DELETE FROM products WHERE id = ?", (product_id,))
    con.commit()
    return {"ok": True, "deleted": True}


def categories(con):
    counts = {
        r["category_id"]: r["n"]
        for r in con.execute("SELECT category_id, COUNT(*) AS n FROM products GROUP BY category_id").fetchall()
    }
    rows = con.execute("SELECT * FROM categories ORDER BY sort, id").fetchall()
    return {"categories": [serialize_category(r, counts.get(r["id"], 0)) for r in rows]}


def save_category(con, data, category_id=None):
    name = clean_text(data.get("name"), 80)
    if not name:
        raise AdminError(422, "name_required")
    slug = slugify(data.get("slug") or name)
    if category_id:
        clash = con.execute("SELECT id FROM categories WHERE slug=? AND id<>?", (slug, category_id)).fetchone()
    else:
        clash = con.execute("SELECT id FROM categories WHERE slug=?", (slug,)).fetchone()
    if clash:
        raise AdminError(409, "slug_taken")
    values = (
        slug, name, clean_text(data.get("kicker"), 60),
        clean_multiline(data.get("description"), 1000),
        clean_text(data.get("image"), 500),
        parse_int(data.get("sort"), 0), 1 if data.get("active", True) else 0, now_str(),
    )
    if category_id:
        con.execute(
            """UPDATE categories SET slug=?, name=?, kicker=?, description=?, image=?,
               sort=?, active=?, updated_at=? WHERE id=?""",
            values + (category_id,),
        )
        cid = category_id
    else:
        cur = con.execute(
            """INSERT INTO categories
               (slug, name, kicker, description, image, sort, active, created_at, updated_at)
               VALUES (?,?,?,?,?,?,?,?,?)""",
            values[:7] + (now_str(), values[7]),
        )
        cid = cur.lastrowid
    con.commit()
    row = con.execute("SELECT * FROM categories WHERE id = ?", (cid,)).fetchone()
    return {"category": serialize_category(row)}


def delete_category(con, category_id):
    row = con.execute("SELECT * FROM categories WHERE id = ?", (category_id,)).fetchone()
    if not row:
        raise AdminError(404, "category_not_found")
    used = con.execute("SELECT COUNT(*) AS n FROM products WHERE category_id = ?", (category_id,)).fetchone()["n"]
    if used:
        con.execute("UPDATE categories SET active = 0, updated_at = ? WHERE id = ?", (now_str(), category_id))
        con.commit()
        return {"ok": True, "deactivated": True}
    con.execute("DELETE FROM categories WHERE id = ?", (category_id,))
    con.commit()
    return {"ok": True, "deleted": True}


def inventory(con, query):
    search = clean_text(query.get("q"), 100)
    low_only = query.get("low") in ("1", "true", "yes")
    where = []
    params = []
    if search:
        like = "%" + search + "%"
        where.append("(p.name LIKE ? OR c.name LIKE ? OR s.name LIKE ? OR v.sku LIKE ?)")
        params.extend([like, like, like, like])
    if low_only:
        where.append("(v.stock - v.reserved) <= v.low_stock")
    clause = (" WHERE " + " AND ".join(where)) if where else ""
    rows = con.execute(
        """SELECT v.*, p.name AS product_name, p.slug AS product_slug, p.price AS product_price,
                  c.name AS color_name, c.hex AS color_hex, s.name AS size_name
           FROM variants v JOIN products p ON p.id = v.product_id
           JOIN product_colors c ON c.id = v.color_id
           JOIN product_sizes s ON s.id = v.size_id
           """ + clause + " ORDER BY p.sort, p.id, c.sort, c.id, s.sort, s.id",
        params,
    ).fetchall()
    items = []
    for r in rows:
        available = max(0, r["stock"] - r["reserved"])
        items.append({
            "id": r["id"],
            "productId": r["product_id"],
            "product": r["product_name"],
            "productSlug": r["product_slug"],
            "price": r["product_price"],
            "color": r["color_name"],
            "hex": r["color_hex"],
            "size": r["size_name"],
            "sku": r["sku"],
            "stock": r["stock"],
            "reserved": r["reserved"],
            "sold": r["sold"],
            "available": available,
            "lowStock": r["low_stock"],
            "isLow": available <= r["low_stock"],
            "isSoldOut": available <= 0,
        })
    summary = {
        "variants": len(items),
        "units": sum(i["available"] for i in items),
        "low": sum(1 for i in items if i["isLow"]),
        "soldOut": sum(1 for i in items if i["isSoldOut"]),
    }
    return {"inventory": items, "summary": summary}


def adjust_variant(con, variant_id, data):
    row = con.execute(
        """SELECT v.*, p.name AS product_name, c.name AS color_name, s.name AS size_name
           FROM variants v JOIN products p ON p.id = v.product_id
           JOIN product_colors c ON c.id = v.color_id
           JOIN product_sizes s ON s.id = v.size_id WHERE v.id = ?""",
        (variant_id,),
    ).fetchone()
    if not row:
        raise AdminError(404, "variant_not_found")
    if "stock" in data and data.get("stock") not in (None, ""):
        new_stock = parse_int(data.get("stock"), 0, 0)
    elif "adjustment" in data and data.get("adjustment") not in (None, ""):
        new_stock = row["stock"] + parse_int(data.get("adjustment"), 0)
    else:
        new_stock = row["stock"]
    if new_stock < row["reserved"]:
        raise AdminError(422, "stock_below_reserved", {"reserved": row["reserved"]})
    low = row["low_stock"]
    if "lowStock" in data and data.get("lowStock") not in (None, ""):
        low = parse_int(data.get("lowStock"), row["low_stock"], 0, 999)
    note = clean_text(data.get("note"), 200) or "Manual inventory update"
    now = now_str()
    con.execute(
        "UPDATE variants SET stock=?, low_stock=?, updated_at=? WHERE id=?",
        (new_stock, low, now, variant_id),
    )
    con.execute(
        """INSERT INTO stock_movements
           (product_id, variant_id, order_id, kind, qty, stock_after, reserved_after, note, created_at)
           VALUES (?, ?, NULL, 'adjust', ?, ?, ?, ?, ?)""",
        (row["product_id"], variant_id, new_stock - row["stock"], new_stock, row["reserved"], note, now),
    )
    con.commit()
    return {
        "ok": True,
        "variant": {
            "id": variant_id,
            "product": row["product_name"],
            "color": row["color_name"],
            "size": row["size_name"],
            "stock": new_stock,
            "reserved": row["reserved"],
            "available": max(0, new_stock - row["reserved"]),
            "lowStock": low,
        },
    }


def movements(con, query):
    limit = parse_int(query.get("limit"), 100, 1, 500)
    product_id = parse_int(query.get("productId"), 0, 0)
    where = ""
    params = []
    if product_id:
        where = " WHERE m.product_id = ?"
        params.append(product_id)
    rows = con.execute(
        """SELECT m.*, p.name AS product_name, c.name AS color_name, s.name AS size_name,
                  o.ref AS order_ref
           FROM stock_movements m JOIN products p ON p.id = m.product_id
           LEFT JOIN variants v ON v.id = m.variant_id
           LEFT JOIN product_colors c ON c.id = v.color_id
           LEFT JOIN product_sizes s ON s.id = v.size_id
           LEFT JOIN orders o ON o.id = m.order_id
           """ + where + " ORDER BY m.id DESC LIMIT ?",
        params + [limit],
    ).fetchall()
    return {"movements": [dict(r) for r in rows]}
