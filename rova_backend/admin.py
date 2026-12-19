"""Admin dashboard operations: reporting, catalogue, stock, delivery and promos."""
import csv
import io
import json
import re
from datetime import datetime, timedelta

from .catalog import current_price, serialize_category, serialize_product
from .config import (
    ALGERIA,
    STATUSES,
    STATUS_LABELS,
    bool_int,
    clean_multiline,
    clean_text,
    fold,
    money,
    now_str,
    parse_int,
    slugify,
)
from .orders import serialize_order


class AdminError(Exception):
    def __init__(self, status, code, extra=None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.extra = extra or {}


def _date_days(days):
    today = datetime.now().date()
    return [(today - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(days - 1, -1, -1)]


def overview(con):
    counts = {s: 0 for s in STATUSES}
    for row in con.execute("SELECT status, COUNT(*) AS n FROM orders GROUP BY status").fetchall():
        if row["status"] in counts:
            counts[row["status"]] = row["n"]
    total_orders = sum(counts.values())
    revenue_row = con.execute(
        "SELECT COALESCE(SUM(total),0) AS revenue, COUNT(*) AS n FROM orders WHERE status NOT IN ('cancelled','returned')"
    ).fetchone()
    delivered_row = con.execute(
        "SELECT COALESCE(SUM(total),0) AS revenue FROM orders WHERE status = 'delivered'"
    ).fetchone()
    today = datetime.now().strftime("%Y-%m-%d")
    today_row = con.execute(
        "SELECT COALESCE(SUM(total),0) AS revenue, COUNT(*) AS n FROM orders WHERE date(created_at) = date(?) AND status NOT IN ('cancelled','returned')",
        (today,),
    ).fetchone()
    total_units = con.execute(
        """SELECT COALESCE(SUM(oi.qty),0) AS n FROM order_items oi
           JOIN orders o ON o.id = oi.order_id WHERE o.status NOT IN ('cancelled','returned')"""
    ).fetchone()["n"]
    stock_row = con.execute(
        """SELECT COALESCE(SUM(stock - reserved),0) AS units,
                  COALESCE(SUM(stock),0) AS on_hand FROM variants"""
    ).fetchone()
    stock_value = 0
    for row in con.execute("SELECT * FROM products").fetchall():
        available = con.execute(
            "SELECT COALESCE(SUM(stock - reserved),0) AS n FROM variants WHERE product_id = ?",
            (row["id"],),
        ).fetchone()["n"]
        stock_value += current_price(row) * max(0, available)

    low_rows = con.execute(
        """SELECT v.*, p.name AS product_name, p.slug AS product_slug, p.category_id,
                  c.name AS color_name, s.name AS size_name
           FROM variants v JOIN products p ON p.id = v.product_id
           JOIN product_colors c ON c.id = v.color_id
           JOIN product_sizes s ON s.id = v.size_id
           WHERE (v.stock - v.reserved) <= v.low_stock
           ORDER BY (v.stock - v.reserved) ASC, p.name, c.name, s.sort LIMIT 20"""
    ).fetchall()
    low_stock = [{
        "variantId": r["id"],
        "productId": r["product_id"],
        "product": r["product_name"],
        "productSlug": r["product_slug"],
        "color": r["color_name"],
        "size": r["size_name"],
        "stock": r["stock"],
        "reserved": r["reserved"],
        "available": max(0, r["stock"] - r["reserved"]),
        "lowStock": r["low_stock"],
    } for r in low_rows]

    best = con.execute(
        """SELECT p.id, p.name, p.slug, SUM(oi.qty) AS units, SUM(oi.line_total) AS revenue
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           JOIN products p ON p.id = oi.product_id
           WHERE o.status NOT IN ('cancelled','returned')
           GROUP BY p.id ORDER BY units DESC LIMIT 5"""
    ).fetchall()
    best_sellers = [dict(r) for r in best]

    series_rows = con.execute(
        """SELECT date(created_at) AS day, COALESCE(SUM(total),0) AS revenue, COUNT(*) AS orders
           FROM orders WHERE status NOT IN ('cancelled','returned')
             AND date(created_at) >= date('now','-13 day')
           GROUP BY day ORDER BY day"""
    ).fetchall()
    series_map = {r["day"]: {"revenue": r["revenue"], "orders": r["orders"]} for r in series_rows}
    series = []
    for day in _date_days(14):
        row = series_map.get(day, {"revenue": 0, "orders": 0})
        series.append({"date": day, "revenue": row["revenue"], "orders": row["orders"]})

    recent_rows = con.execute("SELECT * FROM orders ORDER BY created_at DESC, id DESC LIMIT 6").fetchall()
    recent = [serialize_order(con, r, include_items=True, include_events=False) for r in recent_rows]

    avg = int(round(revenue_row["revenue"] / revenue_row["n"])) if revenue_row["n"] else 0
    return {
        "revenue": revenue_row["revenue"],
        "deliveredRevenue": delivered_row["revenue"],
        "totalOrders": total_orders,
        "counts": counts,
        "todayRevenue": today_row["revenue"],
        "todayOrders": today_row["n"],
        "averageOrder": avg,
        "unitsSold": total_units,
        "stockUnits": max(0, stock_row["units"]),
        "stockOnHand": max(0, stock_row["on_hand"]),
        "stockValue": stock_value,
        "lowStock": low_stock,
        "bestSellers": best_sellers,
        "series": series,
        "recentOrders": recent,
        "statusLabels": STATUS_LABELS,
    }


def analytics(con, query):
    period = clean_text(query.get("range"), 12) or "daily"
    if period not in ("daily", "weekly", "monthly", "yearly"):
        period = "daily"
    rows = []
    if period == "daily":
        raw = con.execute(
            """SELECT date(created_at) AS bucket, COALESCE(SUM(total),0) AS revenue, COUNT(*) AS orders
               FROM orders WHERE status NOT IN ('cancelled','returned')
                 AND date(created_at) >= date('now','-29 day')
               GROUP BY bucket ORDER BY bucket"""
        ).fetchall()
        raw_map = {r["bucket"]: r for r in raw}
        for day in _date_days(30):
            r = raw_map.get(day)
            rows.append({"bucket": day, "revenue": r["revenue"] if r else 0, "orders": r["orders"] if r else 0})
    elif period == "weekly":
        raw = con.execute(
            """SELECT strftime('%Y-W%W', created_at) AS bucket,
                      COALESCE(SUM(total),0) AS revenue, COUNT(*) AS orders
               FROM orders WHERE status NOT IN ('cancelled','returned')
               GROUP BY bucket ORDER BY bucket DESC LIMIT 12"""
        ).fetchall()
        rows = list(reversed([dict(r) for r in raw]))
    elif period == "monthly":
        raw = con.execute(
            """SELECT strftime('%Y-%m', created_at) AS bucket,
                      COALESCE(SUM(total),0) AS revenue, COUNT(*) AS orders
               FROM orders WHERE status NOT IN ('cancelled','returned')
               GROUP BY bucket ORDER BY bucket DESC LIMIT 12"""
        ).fetchall()
        rows = list(reversed([dict(r) for r in raw]))
    else:
        raw = con.execute(
            """SELECT strftime('%Y', created_at) AS bucket,
                      COALESCE(SUM(total),0) AS revenue, COUNT(*) AS orders
               FROM orders WHERE status NOT IN ('cancelled','returned')
               GROUP BY bucket ORDER BY bucket DESC LIMIT 8"""
        ).fetchall()
        rows = list(reversed([dict(r) for r in raw]))

    total_rev = con.execute(
        "SELECT COALESCE(SUM(total),0) AS v FROM orders WHERE status NOT IN ('cancelled','returned')"
    ).fetchone()["v"]
    total_orders = con.execute(
        "SELECT COUNT(*) AS n FROM orders WHERE status NOT IN ('cancelled','returned')"
    ).fetchone()["n"]
    total_units = con.execute(
        """SELECT COALESCE(SUM(oi.qty),0) AS n FROM order_items oi
           JOIN orders o ON o.id = oi.order_id WHERE o.status NOT IN ('cancelled','returned')"""
    ).fetchone()["n"]

    top_products = [dict(r) for r in con.execute(
        """SELECT p.id, p.name, p.slug, SUM(oi.qty) AS units, SUM(oi.line_total) AS revenue
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           JOIN products p ON p.id = oi.product_id
           WHERE o.status NOT IN ('cancelled','returned')
           GROUP BY p.id ORDER BY units DESC LIMIT 10"""
    ).fetchall()]
    colors = [dict(r) for r in con.execute(
        """SELECT oi.color_name AS color, SUM(oi.qty) AS units, SUM(oi.line_total) AS revenue
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.status NOT IN ('cancelled','returned')
           GROUP BY oi.color_name ORDER BY units DESC"""
    ).fetchall()]
    sizes = [dict(r) for r in con.execute(
        """SELECT oi.size_name AS size, SUM(oi.qty) AS units
           FROM order_items oi JOIN orders o ON o.id = oi.order_id
           WHERE o.status NOT IN ('cancelled','returned')
           GROUP BY oi.size_name ORDER BY units DESC"""
    ).fetchall()]
    statuses = []
    for s in STATUSES:
        n = con.execute("SELECT COUNT(*) AS n FROM orders WHERE status = ?", (s,)).fetchone()["n"]
        statuses.append({"status": s, "label": STATUS_LABELS[s], "count": n})
    stock_units = con.execute("SELECT COALESCE(SUM(stock - reserved),0) AS n FROM variants").fetchone()["n"]
    stock_value = 0
    for p in con.execute("SELECT * FROM products").fetchall():
        n = con.execute(
            "SELECT COALESCE(SUM(stock - reserved),0) AS n FROM variants WHERE product_id = ?", (p["id"],)
        ).fetchone()["n"]
        stock_value += current_price(p) * max(0, n)
    return {
        "range": period,
        "series": rows,
        "totalRevenue": total_rev,
        "totalOrders": total_orders,
        "totalUnits": total_units,
        "averageOrder": int(round(total_rev / total_orders)) if total_orders else 0,
        "topProducts": top_products,
        "colors": colors,
        "sizes": sizes,
        "statuses": statuses,
        "stockUnits": max(0, stock_units),
        "stockValue": stock_value,
    }


def analytics_csv(con):
    data = analytics(con, {})
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(["ROVA SHOP — sales report"])
    writer.writerow(["Generated", now_str()])
    writer.writerow([])
    writer.writerow(["Summary"])
    writer.writerow(["Revenue", data["totalRevenue"]])
    writer.writerow(["Orders", data["totalOrders"]])
    writer.writerow(["Units", data["totalUnits"]])
    writer.writerow(["Average order", data["averageOrder"]])
    writer.writerow(["Stock units", data["stockUnits"]])
    writer.writerow(["Stock value", data["stockValue"]])
    writer.writerow([])
    writer.writerow(["Top products", "Units", "Revenue"])
    for p in data["topProducts"]:
        writer.writerow([p["name"], p["units"], p["revenue"]])
    writer.writerow([])
    writer.writerow(["Colour", "Units", "Revenue"])
    for c in data["colors"]:
        writer.writerow([c["color"], c["units"], c["revenue"]])
    return ("\ufeff" + buffer.getvalue()).encode("utf-8")
