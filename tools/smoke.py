"""End-to-end smoke test for the ROVA storefront and admin API.

Run this against a *disposable* database, never the live one, because it creates
orders and mutates delivery settings / promos:

    # 1. start a throwaway server (PowerShell)
    $db = Join-Path $env:TEMP 'rova-smoke.db'
    Remove-Item $db -ErrorAction SilentlyContinue
    $env:ROVA_DB = $db
    $env:ROVA_ADMIN_PASSWORD = 'SmokeTest123!'
    python server.py --port 8100

    # 2. in another shell
    python tools/smoke.py --base http://127.0.0.1:8100 --password SmokeTest123!

It exercises: catalogue, delivery, login/CSRF, inventory query parsing,
COD order creation + idempotency, stock reservation/commit/restore, tracking
privacy, order status lifecycle, promos, delivery edits, settings, CSV exports
and admin logout.
"""
import argparse
import json
import sys
import urllib.error
import urllib.request
from http.cookiejar import CookieJar

PASS = 0
FAIL = 0
FAILURES = []


def check(name, condition, detail=""):
    global PASS, FAIL
    if condition:
        PASS += 1
        print("  ok   " + name)
    else:
        FAIL += 1
        FAILURES.append(name + ((" — " + str(detail)) if detail else ""))
        print("  FAIL " + name + ((" — " + str(detail)) if detail else ""))


class Client(object):
    def __init__(self, base):
        self.base = base.rstrip("/")
        self.jar = CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar)
        )
        self.csrf = ""

    def call(self, method, path, body=None, csrf=False, expect_json=True):
        url = self.base + path
        data = None
        headers = {"Accept": "application/json, text/csv, */*"}
        if body is not None:
            data = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        if csrf and self.csrf:
            headers["X-CSRF-Token"] = self.csrf
        request = urllib.request.Request(url, data=data, headers=headers, method=method)
        try:
            response = self.opener.open(request, timeout=20)
            status = response.status
            raw = response.read()
            ctype = response.headers.get("Content-Type", "")
        except urllib.error.HTTPError as exc:
            status = exc.code
            raw = exc.read()
            ctype = exc.headers.get("Content-Type", "") if exc.headers else ""
        text = raw.decode("utf-8-sig", "replace")
        payload = None
        if expect_json and "json" in ctype:
            try:
                payload = json.loads(text)
            except ValueError:
                payload = None
        return {
            "status": status,
            "text": text,
            "json": payload,
            "content_type": ctype,
        }


def main():
    parser = argparse.ArgumentParser(description="ROVA end-to-end smoke test")
    parser.add_argument("--base", default="http://127.0.0.1:8100")
    parser.add_argument("--username", default="admin")
    parser.add_argument("--password", default="SmokeTest123!")
    args = parser.parse_args()

    client = Client(args.base)

    print("\nCatalogue & delivery")
    catalog = client.call("GET", "/api/catalog")["json"]
    check("catalogue ok", bool(catalog and catalog.get("ok") is not False))
    products = (catalog or {}).get("products") or []
    check("three products seeded", len(products) == 3, len(products))
    check(
        "hero headline exact",
        (catalog or {}).get("settings", {}).get("hero_title") == "Elegance Is Always in Style.",
        (catalog or {}).get("settings", {}).get("hero_title"),
    )
    check(
        "prices fixed",
        all(p.get("price") in (9800, 7000, 4800) for p in products),
        [p.get("price") for p in products],
    )
    check(
        "all products have colour images",
        all(p.get("colors") and all(c.get("images") for c in p["colors"]) for p in products),
    )
    delivery = client.call("GET", "/api/delivery")["json"]
    wilayas = (delivery or {}).get("wilayas") or []
    check("58 wilayas present", len(wilayas) == 58, len(wilayas))
    target_zone = next((w for w in wilayas if w["code"] == "16"), None)
    check("wilaya 16 has home communes", bool(target_zone and any(c["home"] for c in target_zone["communes"])))
    commune = next(c["name"] for c in target_zone["communes"] if c["home"])
    home_fee = target_zone["zone"]["homeFee"]

    print("\nAdmin auth")
    login = client.call(
        "POST",
        "/api/admin/login",
        {"username": args.username, "password": args.password},
    )
    check("login succeeds", login["status"] == 200, login["status"])
    client.csrf = (login["json"] or {}).get("csrf") or ""
    check("csrf token issued", bool(client.csrf))
    session = client.call("GET", "/api/admin/session")
    check("session restored", session["status"] == 200, session["status"])
    check("session returns csrf", (session["json"] or {}).get("csrf") == client.csrf)

    print("\nQuery parsing regression")
    inventory = client.call("GET", "/api/admin/inventory?q=")["json"]
    check("inventory?q= returns all variants", len(inventory["inventory"]) == 60, inventory.get("summary"))
    orders_empty = client.call("GET", "/api/admin/orders?q=&status=")
    check("orders?q=&status= is 200", orders_empty["status"] == 200, orders_empty["status"])
    check("orders start empty", (orders_empty["json"] or {}).get("total") == 0, (orders_empty["json"] or {}).get("total"))

    print("\nOrder creation & idempotency")
    product = products[0]
    variant = next(v for v in product["variants"] if v["available"] >= 1)
    before_available = variant["available"]
    order_payload = {
        "idempotencyKey": "smoke-order-1",
        "customer": {"name": "Amina Test", "phone": "0555111222", "email": "amina@example.com"},
        "wilayaCode": "16",
        "commune": commune,
        "address": "12 Rue des Oliviers, Appartement 4",
        "deliveryType": "home",
        "notes": "Smoke test order",
        "items": [
            {"productId": product["id"], "colorId": variant["colorId"], "size": variant["size"], "qty": 2}
        ],
    }
    created = client.call("POST", "/api/orders", order_payload)
    check("order created", created["status"] == 201 or created["status"] == 200, created["text"][:200])
    order = (created["json"] or {}).get("order") or {}
    ref = order.get("ref", "")
    check("order has unique ref", bool(ref), ref)
    free_over = delivery.get("freeOver") or 0
    expected_fee = 0 if (free_over and order.get("subtotal", 0) >= free_over) else home_fee
    check("order subtotal correct", order.get("subtotal") == product["price"] * 2, order.get("subtotal"))
    check("order delivery fee correct", order.get("deliveryFee") == expected_fee, order.get("deliveryFee"))
    check(
        "order total consistent",
        order.get("total") == order.get("subtotal", 0) - order.get("discount", 0) + expected_fee,
        order.get("total"),
    )
    check("order status pending", order.get("status") == "pending", order.get("status"))
    again = client.call("POST", "/api/orders", order_payload)
    again_order = (again["json"] or {}).get("order") or {}
    check("idempotent repeat returns same order", again_order.get("ref") == ref, again_order.get("ref"))
    orders_now = client.call("GET", "/api/admin/orders?q=")
    check("only one order stored", (orders_now["json"] or {}).get("total") == 1, (orders_now["json"] or {}).get("total"))

    catalog2 = client.call("GET", "/api/catalog")["json"]
    variant2 = next(v for v in catalog2["products"][0]["variants"] if v["id"] == variant["id"])
    check("stock reserved on order", variant2["available"] == before_available - 2, variant2["available"])
    check("stock not yet deducted", variant2["stock"] == variant["stock"], variant2["stock"])

    print("\nTracking privacy")
    good = client.call("POST", "/api/track", {"ref": ref, "phone": "00213555111222"})
    check("tracking with phone works", good["status"] == 200, good["status"])
    tracked = (good["json"] or {}).get("order") or {}
    check("tracking masks phone", tracked.get("phone", "").startswith("•••"), tracked.get("phone"))
    check("tracking hides address", tracked.get("address") == "", tracked.get("address"))
    check("tracking hides email", tracked.get("email") == "", tracked.get("email"))
    check("tracking has steps", len(tracked.get("steps") or []) == 5)
    bad = client.call("POST", "/api/track", {"ref": ref, "phone": "0555999999"})
    check("wrong phone rejected", bad["status"] == 404, bad["status"])
    check("wrong phone leaks nothing", "Amina" not in bad["text"] and "Oliviers" not in bad["text"])
    missing = client.call("POST", "/api/track", {"ref": ref})
    check("missing phone rejected", missing["status"] == 422, missing["status"])

    print("\nOrder lifecycle")
    order_id = order.get("id")
    for status in ("confirmed", "preparing", "shipped"):
        updated = client.call("PUT", "/api/admin/orders/%s" % order_id, {"status": status}, csrf=True)
        check("status -> %s" % status, (updated["json"] or {}).get("order", {}).get("status") == status, updated["text"][:160])
    shipped_catalog = client.call("GET", "/api/catalog")["json"]
    shipped_variant = next(v for v in shipped_catalog["products"][0]["variants"] if v["id"] == variant["id"])
    check("still reserved while shipped", shipped_variant["available"] == before_available - 2, shipped_variant["available"])
    delivered = client.call(
        "PUT",
        "/api/admin/orders/%s" % order_id,
        {"status": "delivered", "trackingNumber": "TRK-123456", "note": "Delivered to customer"},
        csrf=True,
    )
    check("status -> delivered", (delivered["json"] or {}).get("order", {}).get("status") == "delivered")
    check("tracking number saved", (delivered["json"] or {}).get("order", {}).get("trackingNumber") == "TRK-123456")
    after_catalog = client.call("GET", "/api/catalog")["json"]
    after_variant = next(v for v in after_catalog["products"][0]["variants"] if v["id"] == variant["id"])
    check("stock deducted on delivery", after_variant["stock"] == variant["stock"] - 2, after_variant["stock"])
    check("sold incremented", after_variant["sold"] == variant["sold"] + 2, after_variant["sold"])
    check("reservation released", after_variant["available"] == before_available - 2, after_variant["available"])
    returned = client.call("PUT", "/api/admin/orders/%s" % order_id, {"status": "returned"}, csrf=True)
    check("status -> returned", (returned["json"] or {}).get("order", {}).get("status") == "returned")
    restored_catalog = client.call("GET", "/api/catalog")["json"]
    restored = next(v for v in restored_catalog["products"][0]["variants"] if v["id"] == variant["id"])
    check("stock restored on return", restored["stock"] == variant["stock"], restored["stock"])
    check("sold restored on return", restored["sold"] == variant["sold"], restored["sold"])

    print("\nCancellation releases reservation")
    cancel_payload = dict(order_payload)
    cancel_payload["idempotencyKey"] = "smoke-order-2"
    cancel_payload["customer"] = {"name": "Yasmine Test", "phone": "0666333444", "email": ""}
    cancel_payload["items"] = [
        {"productId": product["id"], "colorId": variant["colorId"], "size": variant["size"], "qty": 1}
    ]
    cancel_created = client.call("POST", "/api/orders", cancel_payload)
    cancel_ref = ((cancel_created["json"] or {}).get("order") or {}).get("ref")
    cancel_id = ((cancel_created["json"] or {}).get("order") or {}).get("id")
    check("second order created", bool(cancel_ref), cancel_ref)
    cancelled = client.call("PUT", "/api/admin/orders/%s" % cancel_id, {"status": "cancelled"}, csrf=True)
    check("second order cancelled", (cancelled["json"] or {}).get("order", {}).get("status") == "cancelled")
    cancel_catalog = client.call("GET", "/api/catalog")["json"]
    cancel_variant = next(v for v in cancel_catalog["products"][0]["variants"] if v["id"] == variant["id"])
    check("cancelled order releases stock", cancel_variant["available"] == before_available, cancel_variant["available"])

    print("\nPromotions")
    promo = client.call(
        "POST",
        "/api/admin/promos",
        {"code": "SMOKE10", "kind": "percent", "value": 10, "active": True},
        csrf=True,
    )
    check("promo created", promo["status"] in (200, 201), promo["text"][:160])
    promo_id = (promo["json"] or {}).get("promo", {}).get("id")
    promo_order_payload = dict(order_payload)
    promo_order_payload["idempotencyKey"] = "smoke-order-3"
    promo_order_payload["promoCode"] = "SMOKE10"
    promo_order_payload["customer"] = {"name": "Nour Test", "phone": "0777888999", "email": ""}
    promo_order_payload["items"] = [
        {"productId": product["id"], "colorId": variant["colorId"], "size": variant["size"], "qty": 1}
    ]
    promo_created = client.call("POST", "/api/orders", promo_order_payload)
    promo_order = (promo_created["json"] or {}).get("order") or {}
    expected_discount = int(product["price"] * 0.10)
    check("promo order created", promo_created["status"] in (200, 201), promo_created["text"][:160])
    check("promo discount applied", promo_order.get("discount") == expected_discount, promo_order.get("discount"))
    promo_id_order = promo_order.get("id")
    if promo_id_order:
        client.call("PUT", "/api/admin/orders/%s" % promo_id_order, {"status": "cancelled"}, csrf=True)
    if promo_id:
        removed = client.call("DELETE", "/api/admin/promos/%s" % promo_id, csrf=True)
        check("promo deleted", removed["status"] == 200, removed["status"])

    print("\nDelivery & settings")
    zone = client.call(
        "PUT",
        "/api/admin/delivery/16",
        {"homeFee": home_fee, "deskFee": target_zone["zone"]["deskFee"], "homeEnabled": True, "deskEnabled": True, "active": True},
        csrf=True,
    )
    check("zone update accepted", zone["status"] == 200, zone["text"][:160])
    bulk = client.call(
        "POST",
        "/api/admin/delivery/bulk",
        {"zones": [{"code": "31", "homeFee": 600, "deskFee": 350, "homeEnabled": True, "deskEnabled": True, "active": True}]},
        csrf=True,
    )
    check("bulk zone save", (bulk["json"] or {}).get("updated") == 1, bulk["text"][:160])
    carriers = client.call("GET", "/api/admin/delivery")["json"]
    check("delivery admin lists 58 zones", len((carriers or {}).get("wilayas") or []) == 58, len((carriers or {}).get("wilayas") or []))
    carrier = client.call("POST", "/api/admin/carriers", {"name": "Smoke Carrier", "phone": "021000000"}, csrf=True)
    check("carrier created", carrier["status"] in (200, 201), carrier["text"][:160])
    carrier_id = (carrier["json"] or {}).get("carrier", {}).get("id")
    if carrier_id:
        deleted = client.call("DELETE", "/api/admin/carriers/%s" % carrier_id, csrf=True)
        check("carrier deleted", deleted["status"] == 200, deleted["status"])
    settings = client.call("GET", "/api/admin/settings")["json"]
    check("settings readable", bool(settings and settings.get("settings")))

    print("\nCustomers & exports")
    customers = client.call("GET", "/api/admin/customers?q=")["json"]
    check("customers list", len((customers or {}).get("customers") or []) == 3, len((customers or {}).get("customers") or []))
    analytics = client.call("GET", "/api/admin/analytics?range=daily")["json"]
    check("analytics readable", analytics is not None and analytics.get("ok") is not False)
    for path in ("/api/admin/orders.csv", "/api/admin/inventory.csv", "/api/admin/customers.csv", "/api/admin/analytics.csv"):
        exported = client.call("GET", path, expect_json=False)
        check("export %s" % path, exported["status"] == 200 and "csv" in exported["content_type"], exported["status"])

    print("\nValidation guards")
    invalid = dict(order_payload)
    invalid["idempotencyKey"] = "smoke-invalid"
    invalid["customer"] = {"name": "Test", "phone": "123"}
    bad_order = client.call("POST", "/api/orders", invalid)
    check("invalid phone rejected", bad_order["status"] == 422, bad_order["status"])
    invalid2 = dict(order_payload)
    invalid2["idempotencyKey"] = "smoke-invalid-2"
    invalid2["commune"] = "Not A Real Commune"
    bad_commune = client.call("POST", "/api/orders", invalid2)
    check("invalid commune rejected", bad_commune["status"] == 422, bad_commune["status"])
    no_csrf = client.call("PUT", "/api/admin/orders/%s" % order_id, {"status": "pending"})
    check("admin write without csrf rejected", no_csrf["status"] in (403, 401), no_csrf["status"])

    print("\nLogout")
    logout = client.call("POST", "/api/admin/logout", {}, csrf=True)
    check("logout", logout["status"] == 200, logout["status"])
    after_logout = client.call("GET", "/api/admin/session")
    check("session gone after logout", after_logout["status"] == 401, after_logout["status"])

    print("\n%d passed, %d failed" % (PASS, FAIL))
    if FAILURES:
        print("\nFailures:")
        for failure in FAILURES:
            print("  - " + failure)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
