"""Public catalogue serialisation."""
import json

from .config import ALGERIA, money
from .db import get_settings

PUBLIC_SETTINGS = [
    "brand_name", "brand_suffix", "tagline", "announcement", "hero_kicker",
    "hero_title", "hero_subtitle", "hero_image", "phone", "whatsapp",
    "email", "instagram", "city", "support_hours", "free_delivery_over",
    "return_window", "cod_note", "delivery_note", "stock_reserve_note",
]


def public_settings(con):
    settings = get_settings(con)
    return {k: settings.get(k, "") for k in PUBLIC_SETTINGS}


def current_price(row):
    price = money(row["price"])
    promo = row["promo_price"]
    if promo is not None and 0 < money(promo) < price:
        return money(promo)
    return price


def serialize_category(row, product_count=0):
    if row is None:
        return None
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "kicker": row["kicker"],
        "description": row["description"],
        "image": row["image"],
        "sort": row["sort"],
        "active": bool(row["active"]),
        "productCount": product_count,
    }


def load_colors(con, product_id):
    return con.execute(
        "SELECT * FROM product_colors WHERE product_id = ? ORDER BY sort, id",
        (product_id,),
    ).fetchall()


def load_sizes(con, product_id):
    return con.execute(
        "SELECT * FROM product_sizes WHERE product_id = ? ORDER BY sort, id",
        (product_id,),
    ).fetchall()


def load_variants(con, product_id):
    return con.execute(
        """SELECT v.*, c.name AS color_name, c.slug AS color_slug, c.hex AS color_hex,
                  s.name AS size_name
           FROM variants v
           JOIN product_colors c ON c.id = v.color_id
           JOIN product_sizes s ON s.id = v.size_id
           WHERE v.product_id = ?
           ORDER BY c.sort, c.id, s.sort, s.id""",
        (product_id,),
    ).fetchall()


def serialize_product(con, row, category=None, include_inactive=False):
    if row is None:
        return None
    if category is None and row["category_id"]:
        category = con.execute("SELECT * FROM categories WHERE id = ?", (row["category_id"],)).fetchone()

    colors_rows = load_colors(con, row["id"])
    sizes_rows = load_sizes(con, row["id"])
    variant_rows = load_variants(con, row["id"])
    variant_map = {}
    for v in variant_rows:
        variant_map[(v["color_id"], v["size_id"])] = v

    colors = []
    images = []
    for c in colors_rows:
        if not include_inactive and not c["active"]:
            continue
        try:
            c_images = json.loads(c["images"] or "[]")
        except Exception:
            c_images = []
        c_images = [x for x in c_images if isinstance(x, str) and x]
        for image in c_images:
            if image not in images:
                images.append(image)
        variants = []
        available = 0
        for s in sizes_rows:
            v = variant_map.get((c["id"], s["id"]))
            v_available = max(0, (v["stock"] - v["reserved"])) if v else 0
            available += v_available
            variants.append({
                "id": v["id"] if v else None,
                "size": s["name"],
                "sku": v["sku"] if v else "",
                "stock": v["stock"] if v else 0,
                "reserved": v["reserved"] if v else 0,
                "sold": v["sold"] if v else 0,
                "available": v_available,
                "lowStock": v["low_stock"] if v else 3,
            })
        colors.append({
            "id": c["id"],
            "name": c["name"],
            "slug": c["slug"],
            "hex": c["hex"],
            "images": c_images,
            "active": bool(c["active"]),
            "available": available,
            "variants": variants,
        })

    sizes = [{"id": s["id"], "name": s["name"]} for s in sizes_rows]
    included_color_ids = set()
    for c in colors_rows:
        if include_inactive or c["active"]:
            included_color_ids.add(c["id"])
    all_variants = []
    for v in variant_rows:
        all_variants.append({
            "id": v["id"],
            "colorId": v["color_id"],
            "color": v["color_name"],
            "colorSlug": v["color_slug"],
            "size": v["size_name"],
            "sku": v["sku"],
            "stock": v["stock"],
            "reserved": v["reserved"],
            "sold": v["sold"],
            "available": max(0, v["stock"] - v["reserved"]),
            "lowStock": v["low_stock"],
        })

    price = money(row["price"])
    promo = row["promo_price"]
    current = current_price(row)
    compare = money(row["compare_at"]) if row["compare_at"] else 0
    if promo is not None and current < price and not compare:
        compare = price

    total_available = sum(
        max(0, v["stock"] - v["reserved"])
        for v in variant_rows
        if v["color_id"] in included_color_ids
    )
    low_stock = any(
        0 < max(0, v["stock"] - v["reserved"]) <= v["low_stock"]
        for v in variant_rows
        if v["color_id"] in included_color_ids
    )

    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "category": serialize_category(category),
        "categoryId": row["category_id"],
        "price": price,
        "compareAt": compare,
        "promoPrice": money(promo) if promo is not None else None,
        "currentPrice": current,
        "onSale": current < price,
        "sku": row["sku"],
        "description": row["description"],
        "details": row["details"],
        "care": row["care"],
        "badge": row["badge"],
        "active": bool(row["active"]),
        "featured": bool(row["featured"]),
        "newArrival": bool(row["new_arrival"]),
        "bestseller": bool(row["bestseller"]),
        "sort": row["sort"],
        "images": images,
        "colors": colors,
        "sizes": sizes,
        "variants": all_variants,
        "available": total_available,
        "lowStock": low_stock,
        "createdAt": row["created_at"],
        "updatedAt": row["updated_at"],
    }


def catalogue(con, include_inactive=False):
    if include_inactive:
        rows = con.execute("SELECT * FROM products ORDER BY sort, id").fetchall()
    else:
        rows = con.execute("SELECT * FROM products WHERE active = 1 ORDER BY sort, id").fetchall()
    categories_rows = con.execute("SELECT * FROM categories ORDER BY sort, id").fetchall()
    counts = {
        r["category_id"]: r["n"]
        for r in con.execute(
            "SELECT category_id, COUNT(*) AS n FROM products WHERE active = 1 GROUP BY category_id"
        ).fetchall()
    }
    categories = [serialize_category(c, counts.get(c["id"], 0)) for c in categories_rows]
    products = [serialize_product(con, row, include_inactive=include_inactive) for row in rows]
    return {"categories": categories, "products": products, "settings": public_settings(con)}


def public_delivery(con):
    zones = {}
    for row in con.execute("SELECT * FROM delivery_zones ORDER BY wilaya_code").fetchall():
        zones[row["wilaya_code"]] = {
            "code": row["wilaya_code"],
            "name": row["name"],
            "homeFee": row["home_fee"],
            "deskFee": row["desk_fee"],
            "homeEnabled": bool(row["home_enabled"]),
            "deskEnabled": bool(row["desk_enabled"]),
            "active": bool(row["active"]),
        }
    overrides = {}
    for row in con.execute("SELECT * FROM commune_overrides").fetchall():
        key = "{}|{}".format(row["wilaya_code"], row["commune"])
        overrides[key] = {
            "homeEnabled": bool(row["home_enabled"]),
            "deskEnabled": bool(row["desk_enabled"]),
        }
    wilayas = []
    for code, w in ALGERIA.items():
        zone = zones.get(code) or {
            "code": code,
            "name": w["name"],
            "homeFee": 0,
            "deskFee": 0,
            "homeEnabled": False,
            "deskEnabled": False,
            "active": False,
        }
        communes = []
        for c in w["communes"]:
            override = overrides.get("{}|{}".format(code, c["fr"]))
            home = zone["homeEnabled"] and zone["active"]
            desk = zone["deskEnabled"] and zone["active"]
            if override:
                home = home and override["homeEnabled"]
                desk = desk and override["deskEnabled"]
            communes.append({
                "name": c["fr"],
                "nameAr": c.get("ar", ""),
                "home": bool(home),
                "desk": bool(desk),
            })
        wilayas.append({
            "code": code,
            "name": w["name"],
            "nameAr": w["name_ar"],
            "zone": zone,
            "communes": communes,
        })
    settings = get_settings(con)
    return {
        "wilayas": wilayas,
        "freeOver": money(settings.get("free_delivery_over", "0")),
        "deliveryNote": settings.get("delivery_note", ""),
    }
