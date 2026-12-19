# ROVA SHOP

A premium women's fashion boutique for the Algerian market, with a public
storefront, cash-on-delivery checkout, public order tracking and a private admin
dashboard.

- **Brand:** ROVA SHOP (quiet luxury, neutral palette)
- **Products:** Classic coats (9,800 DA), high-heeled boots (7,000 DA),
  tailored trousers (4,800 DA)
- **Currency:** Algerian Dinar (DA)
- **Payments:** Cash on delivery (COD)
- **Delivery:** 58 wilayas, home delivery or Stop Desk

The storefront and admin app are dependency-free static HTML/CSS/JS served by a
small Python + SQLite backend. There is **no Node/npm build step**.

---

## Quick start

Requirements: **Python 3.8+** (standard library only at runtime). Pillow is only
needed if you re-run the image-preparation scripts in `tools/`.

```powershell
python server.py
```

- Storefront: <http://127.0.0.1:8099/>
- Admin: <http://127.0.0.1:8099/admin/>

Other options:

```powershell
python server.py --port 9000          # different port
python server.py --host 0.0.0.0       # expose on the local network
python server.py --no-init            # skip schema/seed initialisation
python server.py --set-password "NewStrongPassword!"   # reset admin login
```

### Local admin credentials

The admin account is created on first initialisation. A random password is
printed once to the console, or you can supply one with
`ROVA_ADMIN_PASSWORD`.

Current local database (`server/rova.db`):

```
Username: admin
Password: RZSS4JIzDknjmMNjRfQ
```

> **Change this before going live.** Use the admin *Settings → Change password*
> form, or run `python server.py --set-password "NewStrongPassword!"`.
> Never publish real credentials in a public repository.

---

## What's included

### Storefront

- Editorial homepage with the required headline **"Elegance Is Always in
  Style."**, subtitle **"Discover timeless pieces designed for modern women."**
  and a **Discover the Collection** call to action.
- Featured collections, new arrivals, best sellers, editorial banners and a
  footer.
- Interactive runway carousel (depth/blur on side looks, arrows, dots, drag and
  swipe) and an immersive horizontal editorial carousel with parallax.
- Scroll reveals, hover zoom, image cross-fades, quick view, animated bag and
  micro-interactions. All motion respects `prefers-reduced-motion`.
- A **ROVA film** treatment matching the supplied reference clip: a
  near-monochrome grade on editorial imagery only (product photos keep their
  true colour), a fixed slow-take hero, film grain and vignette overlays, and a
  dark, centred wordmark end card revealed with a hard-cut wipe.
- Shop, category, search, wishlist and product pages.
- Product pages with multiple photos, colour-specific image switching, size and
  quantity selection, live stock, add to bag, wishlist and related pieces.
- Cart with quantity edits, removal, promotion codes and delivery estimate.
- COD checkout with full name, phone, wilaya, commune, address, delivery method
  (home / Stop Desk) and notes; server-side validation; idempotent order
  creation so repeated clicks cannot duplicate an order.
- Public order tracking at `/track` using **order number + phone only**; the
  phone is masked and no other customer's data is ever exposed.

### Admin dashboard

Protected at `/admin/` behind session login + CSRF protection, with:

- **Overview** – revenue, sales, orders by status, best sellers, low-stock
  alerts, recent orders.
- **Orders** – search/filter, detail, status lifecycle
  (pending → confirmed → preparing → shipped → delivered, plus cancelled /
  returned), carrier and tracking number, stock commit/restore.
- **Products** – create/edit/delete, categories, descriptions, prices, colours,
  sizes, references/SKUs, active state, photo uploads.
- **Inventory** – per colour × size stock, reservations, adjustments, movement
  history, low-stock and sold-out views.
- **Customers** – contact details, address, order history.
- **Delivery** – per-wilaya home and Stop Desk fees, commune on/off overrides,
  carriers, shipment tracking.
- **Promotions** – percentage/fixed codes, minimum subtotal, start/expiry dates,
  usage limits.
- **Analytics** – daily/weekly/monthly/yearly revenue and units, best sellers,
  popular colours and sizes, stock valuation, CSV exports.
- **Settings** – brand copy, contact details, free-delivery threshold,
  low-stock threshold, password change.

Order statuses are exactly: **Pending, Confirmed, Preparing, Shipped, Delivered,
Cancelled, Returned.**

---

## Architecture

```
server.py                  launcher (host/port, init, password reset)
rova_backend/
  config.py                paths, env, ALGERIA data, helpers, phone normalisation
  db.py                    schema, seed products/delivery/admin, password hashing
  catalog.py               public catalogue + product detail
  orders.py                COD order creation, idempotency, stock, tracking
  admin.py                 admin auth/session/CSRF, dashboard, orders, customers
  admin_catalog.py         products, categories, inventory, uploads
  admin_ops.py             delivery, carriers, promos, settings, analytics, CSV
  http.py                  JSON API router, static serving, SPA fallback, headers
index.html                 storefront shell (history-API SPA)
assets/css/store.css       storefront styling, animation, responsive, reduced motion
assets/js/store.js         storefront SPA (all routes and interactions)
admin/index.html           admin shell
admin/login.html           admin sign-in
admin/assets/admin.js      admin SPA
admin/assets/admin.css     admin styling
data/algeria.js            58 wilayas + communes
data/delivery.js           initial delivery-rate seed (review required)
images/products            real product photographs (15)
images/editorial           editorial imagery (9)
server/rova.db             live SQLite database (git-ignored)
server/rova-perfume-backup.db   preserved previous perfume database
legacy/                    preserved previous perfume site
uploads/                   admin-uploaded images
tools/                     smoke test, HTML check, data/asset builders
```

Key runtime facts:

- One SQLite file holds catalogue, stock, orders, customers, delivery and admin
  data. The server takes a write lock only per order transaction, and reserves
  stock at order creation to prevent overselling.
- Free delivery applies at/above **15,000 DA** (`free_delivery_over`).
- Sessions last 12 hours. Authenticated writes require the `X-CSRF-Token`
  header; the public order endpoint is protected by an `idempotencyKey`.
- Static JS/CSS are served with `no-cache` + ETag; images cache for 7 days and
  uploads are immutable.
- A strict Content-Security-Policy (`script-src 'self'`) means there are no
  inline scripts and no external CDNs or web fonts.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `ROVA_DB` | Override the SQLite path (absolute or relative to the project) |
| `ROVA_HOST` | Default bind host (e.g. `0.0.0.0`) |
| `ROVA_PORT` | Default port |
| `ROVA_ADMIN_PASSWORD` | Password to use when creating the admin account |

---

## Delivery rates (important)

The 58 wilayas are seeded with **working default rates** derived from
`data/delivery.js`, and the admin UI shows the note *"Initial working rate —
review in Delivery settings."* These are placeholders, not invented live
carrier prices.

Before accepting real orders:

1. Sign in to the admin dashboard.
2. Open **Delivery**.
3. Review every wilaya's **home** and **Stop Desk** fee, commune availability
   and carriers.
4. Save. The note clears once you have reviewed the rates.

The delivery layer is designed so a carrier API can be integrated later.

---

## Data and backups

- The live database is `server/rova.db` (ignored by Git).
- To back up safely: stop the server, then copy `server/rova.db` (and any
  `-wal` / `-shm` files if present).
- The previous perfume shop database is preserved as
  `server/rova-perfume-backup.db`.
- The previous perfume website is preserved under `legacy/`.
- Test data lives only in throwaway databases, never in `server/rova.db`.

---

## Testing

There is an end-to-end API smoke test and a small HTML checker.

```powershell
python tools/check.py
```

Smoke test — **always run against a disposable database**, because it creates
orders and mutates delivery/promotions:

```powershell
# terminal 1
$db = Join-Path $env:TEMP 'rova-smoke.db'
Remove-Item $db -ErrorAction SilentlyContinue
$env:ROVA_DB = $db
$env:ROVA_ADMIN_PASSWORD = 'SmokeTest123!'
python server.py --port 8100

# terminal 2
python tools/smoke.py --base http://127.0.0.1:8100 --password SmokeTest123!
```

The suite covers catalogue, delivery, login/CSRF, inventory query parsing, COD
order creation + idempotency, stock reservation/commit/restore, tracking
privacy, order status lifecycle, promos, delivery edits, settings, CSV exports
and logout.

---

## Security notes for production

- Bind to localhost during development. For a real deployment, place the app
  behind an HTTPS reverse proxy (nginx, Caddy, IIS) and terminate TLS there.
- Change the admin password and use a strong, unique value.
- Keep `server/rova.db` and `uploads/` out of any public repository.
- Back up `server/rova.db` on a schedule and before upgrades.
- Review delivery rates and promotions before launch.

---

## Troubleshooting

- **Port already in use:** `python server.py --port 9000`.
- **Forgot admin password:** `python server.py --set-password "NewPassword!"`
  (this signs out all sessions).
- **Stale storefront after edits:** assets are ETag/`no-cache`. Hard-refresh,
  and bump the `?v=` query on `/assets/js/store.js` and `/assets/css/store.css`
  in `index.html` if you need a forced client refresh.
- **Start over with a clean database:** stop the server, delete
  `server/rova.db` (plus `-wal`/`-shm`), then run `python server.py` to reseed.
  Do this only after taking a backup.
