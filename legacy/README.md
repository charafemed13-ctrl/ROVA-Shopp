# ROVA — parfum website + admin dashboard

A fast, dependency-free storefront for **ROVA** (Algeria) with a real, secure
admin dashboard. Arabic-first with a French toggle, 58 wilayas + 1,541
communes, cash-on-delivery orders, live stock, price management and analytics.

The storefront is plain HTML, CSS and JavaScript — no build step, no
`npm install`. The backend is a single Python file using only the standard
library (`ThreadingHTTPServer` + SQLite), so there is nothing to install either.

---

## 1. Run it

### Option A — full site + admin (recommended)

```powershell
cd rova
python server.py
```

Then open **http://127.0.0.1:8099/**.

On the first run the server creates `server/rova.db`, seeds the two products
(100 bottles each), and prints a generated admin password:

```
Admin:  http://127.0.0.1:8099/admin/
Username: admin
Password: <generated>
```

Set your own password at any time:

```powershell
python server.py --set-password "MyStrongPassword!"
```

Useful flags:

```powershell
python server.py --host 0.0.0.0 --port 8099   # listen on the network
python server.py --set-password "..."         # reset the password, revoke sessions
```

Requirements: **Python 3.8+**. No pip packages.

### Option B — storefront only (static hosting)

Open `index.html`, or serve the folder with any static server:

```powershell
python -m http.server 8099
```

In this mode there is **no admin dashboard and no database**. Orders are sent to
Formspree and WhatsApp as a fallback. The storefront detects the missing API
automatically and keeps working.

---

## 2. What's inside

```
rova/
├─ index.html            Home: hero, collection, duo offer, steps, FAQ
├─ shop.html             Product page: colour, quantity, live price + stock
├─ order.html            Checkout form + live order summary
├─ success.html          Confirmation + WhatsApp / print / copy
├─ about.html            Brand story
├─ delivery.html         Delivery fees for all 58 wilayas + search
├─ contact.html          WhatsApp, e-mail, Instagram, hours
├─ legal.html            Privacy policy + terms of sale
├─ admin.html            Redirects to /admin/
├─ admin/
│  ├─ login.html         Secure login (server-side auth)
│  ├─ index.html         Dashboard: overview, orders, stock, prices, analytics, settings
│  └─ assets/            admin.css, admin.js, charts.js, login.js
├─ assets/
│  ├─ css/styles.css     Storefront design system
│  ├─ js/config.js       ★ offline defaults: contacts, prices, delivery
│  ├─ js/pricing.js      Pricing rules (per colour + pair discount + stock)
│  ├─ js/api.js          Live prices/stock bridge + order API client
│  ├─ js/i18n.js         Arabic + French copy
│  ├─ js/ui.js           Header/footer, language, cart, helpers
│  ├─ js/shop.js         Product page logic
│  ├─ js/order.js        Wilaya/commune cascade, validation, API submit
│  ├─ js/success.js      Confirmation page
│  ├─ js/delivery.js     Fees table
│  └─ js/contact.js      Contact links
├─ data/algeria.js       58 wilayas + 1,541 communes (AR + FR)
├─ data/delivery.js      Delivery fee per wilaya (home / desk)
├─ images/               noir, blanc, duo, hero, og
├─ server.py             Storefront server + admin API + SQLite
├─ server/rova.db        Created automatically (do not commit)
└─ tools/                Dataset builder, image optimiser, HTML checker
```

---

## 3. Admin dashboard

Open **`/admin/`** and sign in with the `admin` account.

| Section | What you can do |
|---|---|
| **نظرة عامة / Overview** | Revenue (total, today, average, 7-day growth), orders by status, units sold/reserved/available, sell-through %, best seller, low-stock alert, recent orders, 14-day revenue chart. |
| **الطلبات / Orders** | Search by reference/name/phone/email, filter by status, sort by date/total, paginate, open a full order, change status, export CSV. |
| **المخزون / Stock** | Per product: initial, sold, reserved, available. Add stock with a note, set the initial quantity manually, and see every movement (add, reserve, release, sale, return, adjust). Low-stock alerts. |
| **الأسعار / Prices** | Unit price for Noir and Blanc, pair discount, live pair-price preview. Saved prices appear on the storefront immediately. |
| **التحليلات / Analytics** | Daily / weekly / monthly revenue and order charts, Noir vs Blanc split (donut + percentages), totals and best seller. |
| **الإعدادات / Settings** | Low-stock thresholds per product, password change, session expiry, logout. |

All changes are stored in SQLite and are permanent. The dashboard is fully
responsive (sidebar collapses on mobile) and follows the ROVA black / white /
gold identity.

### Stock rules (automatic)

| Order status | Effect on stock |
|---|---|
| `pending`, `confirmed`, `preparing`, `shipped` | The ordered quantity is **reserved** (held). |
| `delivered` | Reserved quantity becomes **sold**. |
| `cancelled` | Reservation is **released**; if the order had already been delivered, the sale is reversed. |
| cancelled → active again | The order is **re-reserved** only if stock is available. |

Orders are created inside a `BEGIN IMMEDIATE` SQLite transaction. A request is
rejected with `409` when the requested quantity is no longer available, so the
store can never oversell or go negative. Repeating the same status is a no-op
(no double counting).

### Prices

Default: one bottle = **4,000 DZD**; two bottles of the same colour =
**7,000 DZD** (a 1,000 DZD pair discount). Each colour has its own unit price,
so you can price Noir and Blanc differently. The pair price is always:

```
pair = 2 × unit − pairDiscount
line = floor(qty / 2) × pair + (qty % 2) × unit
```

Mixed colours are charged at their individual unit prices (no pooled discount).
The server recomputes every total; the browser cannot send a fake price.

---

## 4. Security

- Password stored as **PBKDF2-SHA256** (260,000 iterations, random salt).
- Login creates a random 256-bit session token; only its **SHA-256 hash** is
  stored in the database.
- Session cookie: `HttpOnly`, `SameSite=Strict`, `Path=/`, 12-hour lifetime;
  `Secure` is added automatically behind HTTPS (`X-Forwarded-Proto`).
- Every state-changing request requires a per-session **CSRF token** header.
- Login is rate-limited (8 attempts / 15 minutes / IP) and POST requests are
  origin-checked.
- Admin HTML routes are protected on the server; `/admin/` redirects to the
  login page when there is no valid session.
- Changing the password revokes all sessions and issues a fresh one.
- The database, Python files, server folder, dotfiles and README are **blocked
  over HTTP**; only the storefront, `/api/*` and admin assets are served.
- No credentials are shipped in the frontend. The old PIN dashboard was removed.

For production, put the server behind **HTTPS** (Caddy, Nginx, or your host's
proxy) and keep `server/rova.db` backed up and out of version control.

---

## 5. Orders & storefront behaviour

1. Customer picks a colour and quantity (shop page or order page).
2. Fills: full name, wilaya, commune, phone, Gmail address (+ address for home
   delivery, optional notes).
3. The site validates everything (Algerian mobile `0[5-7]XXXXXXXX`, e-mail,
   commune belonging to the selected wilaya, stock availability).
4. On submit:
   - **With `server.py`**: the order is written to SQLite, stock is reserved
     atomically, and the customer lands on `success.html` with the server
     reference.
   - **Static hosting**: the order is saved in `localStorage` and sent to
     Formspree; WhatsApp opens automatically if Formspree is unreachable.

The storefront loads live prices and stock from `/api/public/config` on every
page. If a product is sold out, the shop buttons are disabled and the order
page will not let the customer add it. If stock changes while the customer is
filling the form, the server rejects the order and the page refreshes the
available quantity.

### Delivery fees

`data/delivery.js` contains home/desk fees for all 58 wilayas and `freeOver`.
Edit it by hand or regenerate it (see below). The server parses this file at
startup, so restart after editing.

---

## 6. Database

Location: **`server/rova.db`** (SQLite, WAL mode).

Tables: `products`, `orders`, `order_items`, `stock_movements`, `settings`,
`admin_users`, `sessions`.

Backup:

```powershell
Copy-Item server\rova.db "backup-rova-$(Get-Date -Format yyyyMMdd).db"
```

Reset to a clean store (deletes orders, restores 100 bottles per product and
default prices):

```powershell
# stop the server first
Remove-Item server\rova.db* -Force
python server.py --set-password "MyStrongPassword!"
python server.py
```

`--set-password` recreates the schema and seed data if the database is missing.

---

## 7. Deploy

### With the admin dashboard

The admin needs Python. Deploy the whole `rova` folder to a host that runs
Python and gives you a persistent disk:

- a small VPS (recommended), or
- Render / Railway / Fly.io with a persistent volume, or
- PythonAnywhere (paid plan for custom domains).

Run:

```powershell
python server.py --host 0.0.0.0 --port 8099
```

Then point Caddy/Nginx at `127.0.0.1:8099` and enable HTTPS. Example Caddyfile:

```
rova.example.com {
    reverse_proxy 127.0.0.1:8099
}
```

Keep the database on persistent storage and back it up regularly.

### Storefront only

Drag the folder onto Netlify Drop, `vercel deploy`, GitHub Pages, or upload it
to `public_html`. The admin will not work there; orders use Formspree/WhatsApp.
Make the social preview absolute in each page's `<head>`:

```html
<meta property="og:image" content="https://your-domain.com/images/og.jpg">
```

---

## 8. Rebuilding the data

The administrative dataset comes from
[`othmanus/algeria-cities`](https://github.com/othmanus/algeria-cities)
(official 58-wilaya division, 1,541 communes).

```powershell
powershell -ExecutionPolicy Bypass -File tools/build-data.ps1
```

This rewrites `data/algeria.js` and `data/delivery.js` (fees are re-generated
from zone tiers — edit them afterwards if you have real courier rates).

Product images were produced from the original photos with:

```powershell
powershell -ExecutionPolicy Bypass -File tools/prepare-assets.ps1
```

Quick HTML sanity check (unclosed tags):

```powershell
python tools/check.py
```

---

## 9. Notes & limits

- **One Python process, one SQLite file.** Perfect for a single-store site; for
  multiple servers use a shared database and a production WSGI/ASGI stack.
- **Google Fonts** are loaded from a CDN; offline the site falls back to system
  fonts. Self-host them if you need full offline support.
- **Language**: Arabic is default (`dir="rtl"`), French switches to LTR. The
  choice is stored in `localStorage`.
- **Accessibility**: the storefront keeps its Lighthouse 100 accessibility /
  best-practices / SEO scores.
- **Marketing copy**: the large static price sentences in the home/legal/FAQ
  copy still show the default 4,000 / 7,000 values. The actual product prices,
  pair prices, cart and checkout are always live. If you change prices
  permanently, update those sentences too.
