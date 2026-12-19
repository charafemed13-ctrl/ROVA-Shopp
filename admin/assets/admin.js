/* ==========================================================================
   ROVA SHOP — private admin application
   ========================================================================== */
(function () {
  "use strict";

  var STATUS = ["pending", "confirmed", "preparing", "shipped", "delivered", "cancelled", "returned"];
  var STATUS_LABELS = {
    pending: "Order received",
    confirmed: "Confirmed",
    preparing: "Preparing",
    shipped: "Shipped",
    delivered: "Delivered",
    cancelled: "Cancelled",
    returned: "Returned"
  };

  var state = {
    csrf: "",
    username: "admin",
    view: "overview",
    renderToken: 0,
    products: null,
    categories: null,
    overview: null,
    orders: null,
    delivery: null,
    publicDelivery: null,
    editor: null,
    analyticsRange: "daily",
    orderFilters: { status: "", q: "", from: "", to: "", page: 1 },
    inventoryFilters: { q: "", low: false }
  };

  var VIEW_META = {
    overview: { title: "Dashboard", eyebrow: "Shop overview" },
    analytics: { title: "Analytics", eyebrow: "Sales & performance" },
    orders: { title: "Orders", eyebrow: "Commerce" },
    products: { title: "Products", eyebrow: "The collection" },
    inventory: { title: "Inventory", eyebrow: "Stock control" },
    customers: { title: "Customers", eyebrow: "Clientele" },
    promos: { title: "Promotions", eyebrow: "Commerce" },
    delivery: { title: "Delivery", eyebrow: "Operations" },
    settings: { title: "Settings", eyebrow: "The house" }
  };

  /* --------------------------------------------------------------- helpers */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function attr(value) {
    return esc(value).replace(/`/g, "&#96;");
  }

  function money(value) {
    var n = Math.round(Number(value) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " DA";
  }

  function shortMoney(value) {
    var n = Number(value) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(".0", "") + "m";
    if (n >= 1000) return Math.round(n / 1000) + "k";
    return String(Math.round(n));
  }

  function num(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  function todayLabel() {
    var d = new Date();
    return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  }

  function formatDate(value) {
    if (!value) return "—";
    var d = new Date(String(value).replace(" ", "T"));
    if (isNaN(d.getTime())) return esc(value);
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }

  function formatDateTime(value) {
    if (!value) return "—";
    var d = new Date(String(value).replace(" ", "T"));
    if (isNaN(d.getTime())) return esc(value);
    return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) +
      " · " + d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  function statusBadge(key) {
    var label = STATUS_LABELS[key] || key || "—";
    return '<span class="badge ' + attr(key) + '">' + esc(label) + "</span>";
  }

  function toast(message, kind) {
    var root = $("#toast-root");
    if (!root) return;
    var node = document.createElement("div");
    node.className = "toast" + (kind ? " " + kind : "");
    node.textContent = message;
    root.appendChild(node);
    window.setTimeout(function () {
      node.style.opacity = "0";
      window.setTimeout(function () { node.remove(); }, 240);
    }, 3600);
  }

  function errorMessage(err) {
    var map = {
      invalid_credentials: "Those credentials do not match our records.",
      unauthorized: "Your session has expired. Sign in again.",
      csrf_failed: "Security token expired. Reload the page and try again.",
      slug_taken: "That slug is already in use.",
      name_required: "A name is required.",
      price_required: "A valid price is required.",
      colors_required: "Add at least one colour.",
      sizes_required: "Add at least one size.",
      color_image_required: "Each colour needs at least one image.",
      stock_below_reserved: "Stock cannot be lower than the reserved quantity.",
      invalid_code: "Enter a valid promo code.",
      invalid_value: "Enter a valid discount value.",
      code_taken: "That promo code already exists.",
      invalid_dates: "The start date must be before the expiry date.",
      password_too_short: "Use at least 8 characters for the new password.",
      invalid_commune: "Choose a valid commune.",
      invalid_wilaya: "Choose a valid wilaya.",
      out_of_stock: "Not enough stock for that status change.",
      invalid_image: "That file is not a supported image.",
      file_too_large: "That image is too large (15 MB maximum)."
    };
    return map[err && err.code] || (err && err.code ? String(err.code).replace(/_/g, " ") : "Something went wrong.");
  }

  /* ------------------------------------------------------------------- api */

  function api(path, options) {
    options = options || {};
    var headers = {};
    if (options.headers) {
      Object.keys(options.headers).forEach(function (key) { headers[key] = options.headers[key]; });
    }
    var isForm = typeof FormData !== "undefined" && options.body instanceof FormData;
    if (options.body && !isForm) headers["Content-Type"] = "application/json";
    if (options.method && options.method !== "GET" && state.csrf) {
      headers["X-CSRF-Token"] = state.csrf;
    }
    return fetch(path, {
      method: options.method || "GET",
      headers: headers,
      body: options.body,
      credentials: "same-origin",
      cache: "no-store"
    }).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          if (response.status === 401) {
            window.location.replace("/admin/login.html");
          }
          var err = new Error(data.error || "request_failed");
          err.status = response.status;
          err.code = data.error || "request_failed";
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function jsonBody(value) {
    return JSON.stringify(value);
  }

  /* ---------------------------------------------------------------- router */

  function currentRoute() {
    var hash = (window.location.hash || "").replace(/^#\/?/, "");
    return VIEW_META[hash] ? hash : "overview";
  }

  function navigate(view, replace) {
    if (!VIEW_META[view]) view = "overview";
    state.view = view;
    var target = "#/" + view;
    if (replace) {
      window.history.replaceState(null, "", target);
    } else if (window.location.hash !== target) {
      window.location.hash = target;
      return;
    }
    renderView();
  }

  function renderView() {
    var view = state.view;
    var meta = VIEW_META[view];
    var root = $("#view");
    $("#view-title").textContent = meta.title;
    $("#view-eyebrow").textContent = meta.eyebrow;
    $$(".side-nav button").forEach(function (button) {
      button.classList.toggle("is-active", button.getAttribute("data-view") === view);
    });
    closeSidebar();
    var token = ++state.renderToken;
    root.innerHTML = '<div class="view-loading"><span class="spinner" aria-hidden="true"></span><p>Loading ' + esc(meta.title.toLowerCase()) + "…</p></div>";
    var task = null;
    if (view === "overview") task = viewOverview();
    else if (view === "analytics") task = viewAnalytics();
    else if (view === "orders") task = viewOrders();
    else if (view === "products") task = viewProducts();
    else if (view === "inventory") task = viewInventory();
    else if (view === "customers") task = viewCustomers();
    else if (view === "promos") task = viewPromos();
    else if (view === "delivery") task = viewDelivery();
    else if (view === "settings") task = viewSettings();
    Promise.resolve(task).then(function (html) {
      if (token !== state.renderToken) return;
      root.innerHTML = html;
      if (view === "delivery") {
        updateOverrideCommunes();
        filterZoneRows();
      }
    }).catch(function (err) {
      if (token !== state.renderToken) return;
      root.innerHTML = '<div class="empty-state"><h2>Could not load this section</h2><p>' + esc(errorMessage(err)) + "</p>" +
        '<button class="btn" type="button" data-act="retry">Try again</button></div>';
    });
  }

  function closeSidebar() {
    var sidebar = $("#sidebar");
    var scrim = $(".sidebar-scrim");
    if (sidebar) sidebar.classList.remove("is-open");
    if (scrim) scrim.hidden = true;
    var toggle = $(".menu-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }

  function openSidebar() {
    var sidebar = $("#sidebar");
    var scrim = $(".sidebar-scrim");
    if (sidebar) sidebar.classList.add("is-open");
    if (scrim) scrim.hidden = false;
    var toggle = $(".menu-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "true");
  }

  /* --------------------------------------------------------------- charts */

  function barChart(series, valueKey) {
    valueKey = valueKey || "revenue";
    var rows = Array.isArray(series) ? series : [];
    if (!rows.length) rows = [{ label: "", revenue: 0 }];
    var width = 760;
    var height = 230;
    var pad = { left: 50, right: 12, top: 16, bottom: 34 };
    var innerW = width - pad.left - pad.right;
    var innerH = height - pad.top - pad.bottom;
    var max = Math.max.apply(null, rows.map(function (row) { return num(row[valueKey]); }).concat([1]));
    var step = innerW / rows.length;
    var barW = Math.max(3, Math.min(26, step * 0.54));
    var grid = "";
    var i;
    for (i = 0; i <= 4; i += 1) {
      var y = pad.top + (innerH / 4) * i;
      var value = Math.round(max - (max / 4) * i);
      grid += '<line class="chart-grid" x1="' + pad.left + '" y1="' + y + '" x2="' + (width - pad.right) + '" y2="' + y + '"></line>';
      grid += '<text class="chart-axis" x="' + (pad.left - 8) + '" y="' + (y + 3) + '" text-anchor="end">' + esc(shortMoney(value)) + "</text>";
    }
    var bars = "";
    var every = Math.ceil(rows.length / 8);
    rows.forEach(function (row, index) {
      var value = num(row[valueKey]);
      var barH = Math.max(value > 0 ? 2 : 0, (value / max) * innerH);
      var x = pad.left + step * index + (step - barW) / 2;
      var y = pad.top + innerH - barH;
      var label = row.label || row.date || row.bucket || "";
      var tip = label + " · " + money(value) + (row.orders != null ? " · " + row.orders + " orders" : "");
      bars += '<rect class="chart-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + barH.toFixed(1) + '" rx="1"><title>' + esc(tip) + "</title></rect>";
      if (index % every === 0 || index === rows.length - 1) {
        var textX = x + barW / 2;
        var short = String(label).replace(/^\d{4}-/, "");
        bars += '<text class="chart-axis" x="' + textX.toFixed(1) + '" y="' + (height - 12) + '" text-anchor="middle">' + esc(short) + "</text>";
      }
    });
    return '<svg class="chart" viewBox="0 0 ' + width + " " + height + '" role="img" aria-label="Sales chart">' + grid + bars + "</svg>";
  }

  function statusBreakdown(counts) {
    var total = STATUS.reduce(function (sum, key) { return sum + num(counts[key]); }, 0) || 1;
    return '<div class="detail-list">' + STATUS.map(function (key) {
      var count = num(counts[key]);
      var pct = Math.round((count / total) * 100);
      return '<div>' +
        '<div class="detail-row" style="border:0;padding-bottom:5px">' +
          "<span>" + esc(STATUS_LABELS[key]) + "</span>" +
          '<span class="mono">' + count + " · " + pct + "%</span>" +
        "</div>" +
        '<div style="height:3px;background:var(--line-soft)"><div style="height:3px;width:' + Math.max(count ? 3 : 0, pct) + '%;background:var(--camel)"></div></div>' +
      "</div>";
    }).join("") + "</div>";
  }

  function warningBanner(text) {
    return '<div class="panel" style="border-color:rgba(154,107,47,.35);background:rgba(154,107,47,.06);margin-bottom:24px;padding:16px 20px;display:flex;gap:14px;align-items:flex-start">' +
      '<span style="color:var(--warn);font-size:14px;line-height:1.4">△</span>' +
      '<div><strong style="font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:var(--warn)">Review before launch</strong>' +
      '<p style="font-size:12px;color:var(--graphite);margin-top:3px">' + esc(text) + "</p></div></div>";
  }

  /* -------------------------------------------------------------- overview */

  function viewOverview() {
    return api("/api/admin/overview").then(function (data) {
      state.overview = data;
      var counts = data.counts || {};
      var recent = data.recentOrders || [];
      var low = data.lowStock || [];
      var best = data.bestSellers || [];
      var setup = "";
      if (low.some(function (item) { return item.available <= item.lowStock; })) {
        setup = warningBanner("Some variants are at or below their low-stock threshold. Review inventory before the next drop.");
      }
      return '' +
        '<section class="section-head">' +
          "<div><h2>Good day.</h2><p>Here is how the shop is moving today — orders, stock and the pieces clients are choosing.</p></div>" +
          '<div class="section-tools"><button class="btn small ghost" type="button" data-view="orders">All orders</button><button class="btn small primary" type="button" data-view="analytics">Open analytics</button></div>' +
        "</section>" +
        setup +
        '<div class="kpi-grid">' +
          '<div class="kpi"><span class="kpi-label">Net revenue</span><span class="kpi-value">' + money(data.revenue) + '</span><span class="kpi-sub">' + money(data.todayRevenue) + " today</span></div>" +
          '<div class="kpi"><span class="kpi-label">Orders</span><span class="kpi-value">' + num(data.totalOrders) + '</span><span class="kpi-sub">' + num(data.todayOrders) + " today</span></div>" +
          '<div class="kpi"><span class="kpi-label">Average order</span><span class="kpi-value">' + money(data.averageOrder) + '</span><span class="kpi-sub">' + num(data.unitsSold) + " units sold</span></div>" +
          '<div class="kpi"><span class="kpi-label">Stock on hand</span><span class="kpi-value">' + num(data.stockUnits) + '</span><span class="kpi-sub">' + money(data.stockValue) + " retail value</span></div>" +
        "</div>" +
        '<div class="grid-2">' +
          '<div class="panel flush">' +
            '<div class="panel-head"><div><h2>Revenue</h2><p class="muted" style="font-size:10px;margin-top:2px">Last 14 days · net of cancellations</p></div><div class="legend"><span><i></i>Revenue</span></div></div>' +
            '<div class="chart-wrap">' + barChart(data.series) + "</div>" +
          "</div>" +
          '<div class="panel"><div class="panel-head"><h2>Order pipeline</h2><button class="text-link" type="button" data-view="orders">View orders</button></div><div class="panel-body">' + statusBreakdown(counts) + "</div></div>" +
        "</div>" +
        '<div class="grid-2" style="margin-top:26px">' +
          '<div class="panel flush">' +
            '<div class="panel-head"><h2>Low stock</h2><button class="text-link" type="button" data-view="inventory">Manage stock</button></div>' +
            (low.length
              ? '<div class="table-wrap"><table class="data"><thead><tr><th>Piece</th><th>Variant</th><th class="num">Available</th><th class="num">Threshold</th></tr></thead><tbody>' +
                low.slice(0, 8).map(function (item) {
                  return "<tr><td><span class=\"strong\">" + esc(item.product) + "</span><span class=\"sub\">" + esc(item.productSlug) + "</span></td>" +
                    "<td>" + esc(item.color) + " · " + esc(item.size) + "</td>" +
                    '<td class="num"><span class="badge ' + (item.available <= 0 ? "low" : "") + '">' + item.available + "</span></td>" +
                    '<td class="num mono">' + item.lowStock + "</td></tr>";
                }).join("") + "</tbody></table></div>"
              : '<div class="empty-row">Every variant is above its low-stock threshold.</div>') +
          "</div>" +
          '<div class="panel flush">' +
            '<div class="panel-head"><h2>Recent orders</h2><button class="text-link" type="button" data-view="orders">All orders</button></div>' +
            (recent.length
              ? '<div class="table-wrap"><table class="data"><thead><tr><th>Order</th><th>Client</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>' +
                recent.slice(0, 6).map(function (order) {
                  return '<tr class="is-clickable" data-act="open-order" data-id="' + order.id + '">' +
                    '<td><span class="mono">' + esc(order.ref) + '</span><span class="sub">' + esc(formatDate(order.createdAt)) + "</span></td>" +
                    "<td>" + esc(order.customerName) + '<span class="sub">' + esc(order.wilayaName) + "</span></td>" +
                    "<td>" + statusBadge(order.status) + "</td>" +
                    '<td class="num">' + money(order.total) + "</td></tr>";
                }).join("") + "</tbody></table></div>"
              : '<div class="empty-row">No orders yet. The first one will appear here.</div>') +
          "</div>" +
        "</div>" +
        (best.length
          ? '<div class="panel flush" style="margin-top:26px"><div class="panel-head"><h2>Best sellers</h2><span class="eyebrow">All time · units</span></div>' +
            '<div class="table-wrap"><table class="data"><thead><tr><th>Piece</th><th class="num">Units</th><th class="num">Revenue</th></tr></thead><tbody>' +
            best.map(function (item) {
              return '<tr><td><span class="strong">' + esc(item.name) + '</span><span class="sub">' + esc(item.slug) + "</span></td>" +
                '<td class="num">' + num(item.units) + '</td><td class="num">' + money(item.revenue) + "</td></tr>";
            }).join("") + "</tbody></table></div></div>"
          : "");
    });
  }

  /* ------------------------------------------------------------- analytics */

  function viewAnalytics() {
    var range = state.analyticsRange;
    return api("/api/admin/analytics?range=" + encodeURIComponent(range)).then(function (data) {
      state.analytics = data;
      var series = (data.series || []).map(function (row) {
        return { label: row.bucket, revenue: row.revenue, orders: row.orders };
      });
      var ranges = [["daily", "Daily · 30 days"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"]];
      return '' +
        '<section class="section-head">' +
          "<div><h2>Performance</h2><p>Revenue, units and the pieces moving through the shop.</p></div>" +
          '<div class="section-tools">' +
            '<a class="btn small ghost" href="/api/admin/analytics.csv">Sales CSV</a>' +
            '<a class="btn small ghost" href="/api/admin/orders.csv">Orders CSV</a>' +
            '<a class="btn small ghost" href="/api/admin/inventory.csv">Inventory CSV</a>' +
          "</div>" +
        "</section>" +
        '<div class="tabs">' + ranges.map(function (item) {
          return '<button type="button" data-act="analytics-range" data-range="' + item[0] + '" class="' + (range === item[0] ? "is-active" : "") + '">' + esc(item[1]) + "</button>";
        }).join("") + "</div>" +
        '<div class="kpi-grid">' +
          '<div class="kpi"><span class="kpi-label">Revenue</span><span class="kpi-value">' + money(data.totalRevenue) + '</span><span class="kpi-sub">Net of cancellations</span></div>' +
          '<div class="kpi"><span class="kpi-label">Orders</span><span class="kpi-value">' + num(data.totalOrders) + '</span><span class="kpi-sub">' + num(data.totalUnits) + " units</span></div>" +
          '<div class="kpi"><span class="kpi-label">Average order</span><span class="kpi-value">' + money(data.averageOrder) + '</span><span class="kpi-sub">Across all orders</span></div>' +
          '<div class="kpi"><span class="kpi-label">Stock value</span><span class="kpi-value">' + money(data.stockValue) + '</span><span class="kpi-sub">' + num(data.stockUnits) + " units on hand</span></div>" +
        "</div>" +
        '<div class="panel flush" style="margin-bottom:26px"><div class="panel-head"><div><h2>Revenue</h2><p class="muted" style="font-size:10px;margin-top:2px">' + esc(ranges.filter(function (r) { return r[0] === range; })[0][1]) + '</p></div><div class="legend"><span><i></i>Revenue per period</span></div></div><div class="chart-wrap">' + barChart(series) + "</div></div>" +
        '<div class="grid-2">' +
          '<div class="panel flush"><div class="panel-head"><h2>Top pieces</h2><span class="eyebrow">By units</span></div>' +
            (data.topProducts && data.topProducts.length
              ? '<div class="table-wrap"><table class="data"><thead><tr><th>Piece</th><th class="num">Units</th><th class="num">Revenue</th></tr></thead><tbody>' +
                data.topProducts.map(function (p) {
                  return '<tr><td><span class="strong">' + esc(p.name) + '</span><span class="sub">' + esc(p.slug) + "</span></td><td class=\"num\">" + num(p.units) + '</td><td class="num">' + money(p.revenue) + "</td></tr>";
                }).join("") + "</tbody></table></div>"
              : '<div class="empty-row">No product sales yet.</div>') +
          "</div>" +
          '<div class="panel"><div class="panel-head"><h2>Status mix</h2></div><div class="panel-body">' +
            '<div class="detail-list">' + (data.statuses || []).map(function (s) {
              return '<div class="detail-row"><span>' + esc(s.label) + '</span><span class="mono">' + num(s.count) + "</span></div>";
            }).join("") + "</div>" +
          "</div></div>" +
        "</div>" +
        '<div class="grid-2 equal" style="margin-top:26px">' +
          '<div class="panel flush"><div class="panel-head"><h2>Colours</h2></div>' +
            (data.colors && data.colors.length
              ? '<div class="table-wrap"><table class="data"><thead><tr><th>Colour</th><th class="num">Units</th><th class="num">Revenue</th></tr></thead><tbody>' +
                data.colors.map(function (c) { return "<tr><td>" + esc(c.color) + '</td><td class="num">' + num(c.units) + '</td><td class="num">' + money(c.revenue) + "</td></tr>"; }).join("") + "</tbody></table></div>"
              : '<div class="empty-row">No colour data yet.</div>') +
          "</div>" +
          '<div class="panel flush"><div class="panel-head"><h2>Sizes</h2></div>' +
            (data.sizes && data.sizes.length
              ? '<div class="table-wrap"><table class="data"><thead><tr><th>Size</th><th class="num">Units</th></tr></thead><tbody>' +
                data.sizes.map(function (s) { return "<tr><td>" + esc(s.size) + '</td><td class="num">' + num(s.units) + "</td></tr>"; }).join("") + "</tbody></table></div>"
              : '<div class="empty-row">No size data yet.</div>') +
          "</div>" +
        "</div>";
    });
  }

  /* ---------------------------------------------------------------- orders */

  function ordersQuery() {
    var f = state.orderFilters;
    var params = new URLSearchParams();
    if (f.status) params.set("status", f.status);
    if (f.q) params.set("q", f.q);
    if (f.from) params.set("from", f.from);
    if (f.to) params.set("to", f.to);
    params.set("page", f.page || 1);
    params.set("limit", "25");
    return params.toString();
  }

  function viewOrders() {
    return api("/api/admin/orders?" + ordersQuery()).then(function (data) {
      state.orders = data;
      var f = state.orderFilters;
      var orders = data.orders || [];
      var pages = [];
      var start = Math.max(1, num(data.page) - 2);
      var end = Math.min(num(data.pages), start + 4);
      for (var p = start; p <= end; p += 1) pages.push(p);
      return '' +
        '<section class="section-head">' +
          "<div><h2>Orders</h2><p>Every order is confirmed by phone before dispatch. Update status, carrier and tracking here.</p></div>" +
          '<div class="section-tools"><a class="btn small ghost" href="/api/admin/orders.csv">Export orders</a></div>' +
        "</section>" +
        '<form class="filters" id="order-filters">' +
          '<label class="field"><span>Status</span><select name="status"><option value="">All statuses</option>' +
            STATUS.map(function (key) { return '<option value="' + key + '"' + (f.status === key ? " selected" : "") + ">" + esc(STATUS_LABELS[key]) + "</option>"; }).join("") +
          "</select></label>" +
          '<label class="field grow"><span>Search</span><input type="search" name="q" value="' + attr(f.q) + '" placeholder="Order number, name, phone, wilaya…"></label>' +
          '<label class="field"><span>From</span><input type="date" name="from" value="' + attr(f.from) + '"></label>' +
          '<label class="field"><span>To</span><input type="date" name="to" value="' + attr(f.to) + '"></label>' +
          '<button class="btn small primary" type="submit">Apply</button>' +
          '<button class="btn small ghost" type="button" data-act="clear-order-filters">Reset</button>' +
        "</form>" +
        '<div class="panel flush">' +
          (orders.length
            ? '<div class="table-wrap"><table class="data"><thead><tr><th>Order</th><th>Client</th><th>Destination</th><th>Status</th><th class="num">Items</th><th class="num">Total</th><th>Placed</th></tr></thead><tbody>' +
              orders.map(function (order) {
                return '<tr class="is-clickable" data-act="open-order" data-id="' + order.id + '">' +
                  '<td><span class="mono strong">' + esc(order.ref) + "</span></td>" +
                  "<td><span class=\"strong\">" + esc(order.customerName) + '</span><span class="sub">' + esc(order.phone) + "</span></td>" +
                  "<td>" + esc(order.wilayaName) + '<span class="sub">' + esc(order.commune) + " · " + esc(order.deliveryType === "desk" ? "Stop Desk" : "Home") + "</span></td>" +
                  "<td>" + statusBadge(order.status) + "</td>" +
                  '<td class="num">' + num(order.itemCount) + '</td>' +
                  '<td class="num">' + money(order.total) + "</td>" +
                  "<td>" + esc(formatDate(order.createdAt)) + "</td></tr>";
              }).join("") + "</tbody></table></div>" +
              '<div class="pagination"><span>' + num(data.total) + " orders · page " + num(data.page) + " of " + num(data.pages) + "</span>" +
                '<div class="pages">' +
                  '<button type="button" data-act="order-page" data-page="' + (num(data.page) - 1) + '"' + (data.page <= 1 ? " disabled" : "") + ">←</button>" +
                  pages.map(function (p) { return '<button type="button" data-act="order-page" data-page="' + p + '" class="' + (p === data.page ? "is-active" : "") + '">' + p + "</button>"; }).join("") +
                  '<button type="button" data-act="order-page" data-page="' + (num(data.page) + 1) + '"' + (data.page >= data.pages ? " disabled" : "") + ">→</button>" +
                "</div>" +
              "</div>"
            : '<div class="empty-row">No orders match these filters yet.</div>') +
        "</div>";
    });
  }

  function openOrder(id) {
    return Promise.all([api("/api/admin/orders/" + id), ensureDelivery()]).then(function (results) {
      var order = results[0].order;
      var carriers = (state.delivery && state.delivery.carriers) || [];
      var body = '' +
        '<div class="order-layout">' +
          '<div class="order-detail">' +
            '<div class="panel"><div class="panel-head"><h2>Client & delivery</h2><span class="mono">' + esc(order.ref) + "</span></div><div class=\"panel-body\"><div class=\"detail-list\">" +
              '<div class="detail-row"><span>Name</span><span>' + esc(order.customerName) + "</span></div>" +
              '<div class="detail-row"><span>Phone</span><span><a href="tel:' + attr(order.phone) + '">' + esc(order.phone) + "</a></span></div>" +
              (order.email ? '<div class="detail-row"><span>Email</span><span>' + esc(order.email) + "</span></div>" : "") +
              '<div class="detail-row"><span>Wilaya</span><span>' + esc(order.wilayaCode) + " — " + esc(order.wilayaName) + "</span></div>" +
              '<div class="detail-row"><span>Commune</span><span>' + esc(order.commune) + "</span></div>" +
              '<div class="detail-row"><span>Address</span><span>' + esc(order.address) + "</span></div>" +
              '<div class="detail-row"><span>Method</span><span>' + esc(order.deliveryType === "desk" ? "Stop Desk" : "Home delivery") + "</span></div>" +
              (order.notes ? '<div class="detail-row"><span>Client note</span><span>' + esc(order.notes) + "</span></div>" : "") +
            "</div></div></div>" +
            '<div class="panel"><div class="panel-head"><h2>Pieces</h2><span class="eyebrow">' + esc(String(order.items.length)) + " lines</span></div><div class=\"panel-body\"><div class=\"order-items\">" +
              order.items.map(function (item) {
                return '<div class="order-item">' +
                  '<div style="width:46px;height:58px;background:var(--sand)"></div>' +
                  '<div><div class="name">' + esc(item.name) + '</div><div class="meta">' + esc(item.color) + " · " + esc(item.size) + " · " + esc(item.sku) + '</div><div class="meta">' + item.qty + " × " + money(item.unitPrice) + "</div></div>" +
                  '<div class="mono">' + money(item.lineTotal) + "</div>" +
                "</div>";
              }).join("") +
            "</div>" +
            '<div class="detail-list" style="margin-top:20px">' +
              '<div class="detail-row"><span>Subtotal</span><span>' + money(order.subtotal) + "</span></div>" +
              '<div class="detail-row"><span>Delivery</span><span>' + (order.deliveryFee ? money(order.deliveryFee) : "Complimentary") + "</span></div>" +
              (order.discount ? '<div class="detail-row"><span>Discount' + (order.promoCode ? " · " + esc(order.promoCode) : "") + "</span><span>−" + money(order.discount) + "</span></div>" : "") +
              '<div class="detail-row"><span><strong>Total</strong></span><span><strong>' + money(order.total) + "</strong></span></div>" +
              '<div class="detail-row"><span>Payment</span><span>' + esc(order.paymentMethod === "cod" ? "Cash on delivery" : order.paymentMethod) + "</span></div>" +
            "</div></div></div>" +
            '<div class="panel"><div class="panel-head"><h2>Timeline</h2></div><div class="panel-body"><div class="timeline">' +
              (order.events && order.events.length
                ? order.events.map(function (event, index) {
                  return '<div class="timeline-item' + (index === order.events.length - 1 ? " is-last" : "") + '"><span class="dot"></span><div><strong>' + esc(event.label) + "</strong><small>" + esc(formatDateTime(event.date)) + (event.note ? " · " + esc(event.note) : "") + "</small></div></div>";
                }).join("")
                : '<div class="empty-row">No status changes recorded.</div>') +
            "</div></div></div>" +
          "</div>" +
          '<div class="order-detail">' +
            '<div class="panel"><div class="panel-head"><h2>Update order</h2>' + statusBadge(order.status) + "</div><div class=\"panel-body\">" +
              '<form id="order-update-form" data-id="' + order.id + '" class="form-grid">' +
                '<label class="field"><span>Status</span><select name="status" class="status-select">' +
                  STATUS.map(function (key) { return '<option value="' + key + '"' + (order.status === key ? " selected" : "") + ">" + esc(STATUS_LABELS[key]) + "</option>"; }).join("") +
                "</select></label>" +
                '<label class="field"><span>Carrier</span><select name="carrierId"><option value="">No carrier assigned</option>' +
                  carriers.map(function (carrier) { return '<option value="' + carrier.id + '"' + (order.carrier && Number(order.carrier.id) === Number(carrier.id) ? " selected" : "") + ">" + esc(carrier.name) + (carrier.active ? "" : " (inactive)") + "</option>"; }).join("") +
                "</select></label>" +
                '<label class="field"><span>Tracking number</span><input type="text" name="trackingNumber" value="' + attr(order.trackingNumber || "") + '" placeholder="Carrier reference"></label>' +
                '<label class="field"><span>Status note (visible to client)</span><input type="text" name="note" placeholder="Optional note for this update"></label>' +
                '<label class="field"><span>Private admin notes</span><textarea name="adminNotes" placeholder="Only visible in the dashboard">' + esc(order.adminNotes || "") + "</textarea></label>" +
                '<div class="form-actions"><span class="form-note">Status changes reserve or release stock automatically.</span><button class="btn primary" type="submit">Save update</button></div>' +
              "</form>" +
            "</div></div>" +
            '<div class="panel"><div class="panel-head"><h2>Internal</h2></div><div class="panel-body"><div class="detail-list">' +
              '<div class="detail-row"><span>Placed</span><span>' + esc(formatDateTime(order.createdAt)) + "</span></div>" +
              '<div class="detail-row"><span>Updated</span><span>' + esc(formatDateTime(order.updatedAt)) + "</span></div>" +
              '<div class="detail-row"><span>Promo</span><span>' + esc(order.promoCode || "—") + "</span></div>" +
              '<div class="detail-row"><span>Delivery fee</span><span>' + money(order.deliveryFee) + "</span></div>" +
            "</div></div></div>" +
          "</div>" +
        "</div>";
      openModal("Order " + order.ref, "Client order, pieces and fulfilment.", body, "wide");
      return order;
    }).catch(function (err) {
      toast(errorMessage(err), "error");
    });
  }

  /* -------------------------------------------------------------- products */

  function productImage(product) {
    return product.images && product.images.length ? product.images[0] : "";
  }

  function viewProducts() {
    return api("/api/admin/products").then(function (data) {
      state.products = data.products || [];
      state.categories = data.categories || [];
      var items = state.products;
      var active = items.filter(function (p) { return p.active; }).length;
      return '' +
        '<section class="section-head">' +
          "<div><h2>The collection</h2><p>" + items.length + " pieces · " + active + " live on the storefront.</p></div>" +
          '<div class="section-tools"><button class="btn small ghost" type="button" data-act="open-categories">Categories</button><button class="btn small primary" type="button" data-act="new-product">New product</button></div>' +
        "</section>" +
        (items.length
          ? '<div class="panel flush product-list">' + items.map(function (product) {
            var img = productImage(product);
            return '<div class="product-row' + (product.active ? "" : " is-inactive") + '">' +
              (img ? '<img class="prod-img" src="' + attr(img) + '" alt="">' : '<div class="prod-img"></div>') +
              '<div><h3>' + esc(product.name) + '</h3><div class="meta">' + esc(product.category ? product.category.name : "Uncategorised") + " · " + esc(product.sku) + "</div>" +
                '<div class="swatches">' + (product.colors || []).map(function (color) { return '<i style="background:' + attr(color.hex) + '" title="' + attr(color.name) + '"></i>'; }).join("") + "</div></div>" +
              '<div class="price-col"><div class="price">' + money(product.currentPrice) + (product.onSale ? '<span class="sub">was ' + money(product.price) + "</span>" : "") + "</div></div>" +
              '<div class="stock-col"><span class="mono">' + num(product.available) + " available</span><span class=\"sub\">" + (product.lowStock ? '<span class="badge low">Low stock</span>' : "In stock") + "</span></div>" +
              '<div class="flags-col">' + (product.active ? '<span class="badge ok">Live</span>' : '<span class="badge off">Hidden</span>') + " " + (product.featured ? '<span class="badge soft">Featured</span>' : "") + "</div>" +
              '<div class="actions"><button class="btn small ghost" type="button" data-act="edit-product" data-id="' + product.id + '">Edit</button>' +
                '<button class="btn small danger" type="button" data-act="delete-product" data-id="' + product.id + '">Delete</button></div>' +
            "</div>";
          }).join("") + "</div>"
          : '<div class="empty-state"><h2>No products yet</h2><p>Create the first piece of the collection.</p><button class="btn primary" type="button" data-act="new-product">New product</button></div>');
    });
  }

  function blankProduct() {
    return {
      name: "", slug: "", categoryId: 0, price: 0, compareAt: 0, promoPrice: null,
      sku: "", description: "", details: "", care: "", badge: "",
      active: true, featured: false, newArrival: true, bestseller: false, sort: 0,
      sizes: ["S", "M", "L", "XL"],
      colors: [{ name: "Ivory", hex: "#f2ece1", images: [], active: true, lowStock: 3, stock: {} }]
    };
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function openProductEditor(id) {
    var product = null;
    if (id && state.products) {
      for (var i = 0; i < state.products.length; i += 1) {
        if (Number(state.products[i].id) === Number(id)) product = state.products[i];
      }
    }
    if (product) {
      var copy = clone(product);
      copy.colors = (product.colors || []).map(function (color) {
        var stock = {};
        (color.variants || []).forEach(function (variant) { stock[variant.size] = variant.stock; });
        return {
          id: color.id, name: color.name, slug: color.slug, hex: color.hex,
          images: (color.images || []).slice(), active: color.active,
          lowStock: color.variants && color.variants.length ? color.variants[0].lowStock : 3,
          stock: stock
        };
      });
      copy.sizes = (product.sizes || []).map(function (size) { return size.name; });
      copy.categoryId = product.categoryId || 0;
      copy.promoPrice = product.promoPrice;
      state.editor = copy;
    } else {
      state.editor = blankProduct();
    }
    renderProductEditor();
  }

  function renderProductEditor() {
    var p = state.editor;
    if (!p) return;
    var isEdit = !!p.id;
    var categories = state.categories || [];
    var body = '' +
      '<form id="product-form" data-id="' + (isEdit ? p.id : "") + '" class="form-grid">' +
        '<div class="field-row three">' +
          '<label class="field"><span>Name</span><input type="text" name="name" value="' + attr(p.name) + '" required></label>' +
          '<label class="field"><span>Slug</span><input type="text" name="slug" value="' + attr(p.slug) + '" placeholder="auto from name"></label>' +
          '<label class="field"><span>SKU</span><input type="text" name="sku" value="' + attr(p.sku) + '" placeholder="ROV-…"></label>' +
        "</div>" +
        '<div class="field-row three">' +
          '<label class="field"><span>Category</span><select name="categoryId"><option value="0">Uncategorised</option>' +
            categories.map(function (category) { return '<option value="' + category.id + '"' + (Number(p.categoryId) === Number(category.id) ? " selected" : "") + ">" + esc(category.name) + "</option>"; }).join("") +
          "</select></label>" +
          '<label class="field"><span>Price (DA)</span><input type="number" min="0" step="1" name="price" value="' + attr(p.price) + '" required></label>' +
          '<label class="field"><span>Compare at (DA)</span><input type="number" min="0" step="1" name="compareAt" value="' + attr(p.compareAt || 0) + '"></label>' +
        "</div>" +
        '<div class="field-row three">' +
          '<label class="field"><span>Promo price (DA)</span><input type="number" min="0" step="1" name="promoPrice" value="' + attr(p.promoPrice == null ? "" : p.promoPrice) + '" placeholder="leave empty for none"></label>' +
          '<label class="field"><span>Badge</span><input type="text" name="badge" value="' + attr(p.badge) + '" placeholder="Signature, New…"></label>' +
          '<label class="field"><span>Sort order</span><input type="number" step="1" name="sort" value="' + attr(p.sort || 0) + '"></label>' +
        "</div>" +
        '<div class="field-row">' +
          '<label class="field"><span>Description</span><textarea name="description" rows="3">' + esc(p.description) + "</textarea></label>" +
          '<label class="field"><span>Details & composition</span><textarea name="details" rows="3">' + esc(p.details) + "</textarea></label>" +
        "</div>" +
        '<label class="field"><span>Care</span><textarea name="care" rows="2">' + esc(p.care) + "</textarea></label>" +
        '<div class="check-row">' +
          '<label class="check"><input type="checkbox" name="active"' + (p.active ? " checked" : "") + "> Live on storefront</label>" +
          '<label class="check"><input type="checkbox" name="featured"' + (p.featured ? " checked" : "") + "> Featured</label>" +
          '<label class="check"><input type="checkbox" name="newArrival"' + (p.newArrival ? " checked" : "") + "> New arrival</label>" +
          '<label class="check"><input type="checkbox" name="bestseller"' + (p.bestseller ? " checked" : "") + "> Best seller</label>" +
        "</div>" +
        '<label class="field"><span>Sizes (comma separated)</span><input type="text" name="sizes" id="product-sizes-input" value="' + attr((p.sizes || []).join(", ")) + '" placeholder="S, M, L, XL"></label>' +
        '<div class="section-head" style="margin:8px 0 0"><div><h3 style="font-family:var(--serif);font-size:19px">Colours & stock</h3><p class="muted" style="font-size:11px">Each colour carries its own images and a stock count per size.</p></div><button class="btn small ghost" type="button" data-act="add-color">Add colour</button></div>' +
        '<div id="color-editors">' + (p.colors || []).map(function (color, index) { return colorEditor(color, index, p.sizes || []); }).join("") + "</div>" +
        '<div class="form-actions"><span class="form-note">Saving writes stock movements for changed quantities.</span><button class="btn primary" type="submit">' + (isEdit ? "Save product" : "Create product") + "</button></div>" +
      "</form>";
    openModal(isEdit ? "Edit " + p.name : "New product", "Catalogue, colour imagery and variant stock.", body, "wide");
  }

  function colorEditor(color, index, sizes) {
    var images = (color.images || []).join("\n");
    return '<div class="color-editor" data-color-index="' + index + '">' +
      '<div class="color-editor-head"><span class="chip" style="background:' + attr(color.hex) + '"></span><strong>' + esc(color.name || "New colour") + "</strong>" +
        '<label class="check" style="margin-left:auto"><input type="checkbox" data-color-active' + (color.active ? " checked" : "") + "> Active</label>" +
        '<button class="text-link" type="button" data-act="remove-color" data-index="' + index + '">Remove</button></div>' +
      '<div class="color-editor-body">' +
        '<div class="field-row three">' +
          '<label class="field"><span>Colour name</span><input type="text" data-color-name value="' + attr(color.name) + '" placeholder="Ivory"></label>' +
          '<label class="field"><span>Swatch hex</span><input type="text" data-color-hex value="' + attr(color.hex) + '" placeholder="#f2ece1"></label>' +
          '<label class="field"><span>Low stock threshold</span><input type="number" min="0" max="999" data-color-low value="' + attr(color.lowStock == null ? 3 : color.lowStock) + '"></label>' +
        "</div>" +
        '<label class="field"><span>Images — one URL per line</span><textarea data-color-images rows="3" class="image-urls" placeholder="/images/products/coat-ivory-1.jpg">' + esc(images) + "</textarea></label>" +
        '<div class="upload-line"><input type="file" accept="image/jpeg,image/png,image/webp,image/gif" data-upload-color="' + index + '"><span class="muted" style="font-size:10px">JPG, PNG, WebP or GIF · 15 MB max</span></div>' +
        '<div class="stock-grid">' + sizes.map(function (size) {
          var value = color.stock && color.stock[size] != null ? color.stock[size] : "";
          return '<label class="stock-cell"><span>' + esc(size) + '</span><input type="number" min="0" step="1" data-stock-size="' + attr(size) + '" value="' + attr(value) + '"></label>';
        }).join("") + "</div>" +
      "</div>" +
    "</div>";
  }

  function collectProductForm() {
    var form = $("#product-form");
    if (!form || !state.editor) return null;
    var p = state.editor;
    p.name = form.elements.name.value.trim();
    p.slug = form.elements.slug.value.trim();
    p.sku = form.elements.sku.value.trim();
    p.categoryId = Number(form.elements.categoryId.value) || 0;
    p.price = Number(form.elements.price.value) || 0;
    p.compareAt = Number(form.elements.compareAt.value) || 0;
    p.promoPrice = form.elements.promoPrice.value === "" ? null : Number(form.elements.promoPrice.value);
    p.badge = form.elements.badge.value.trim();
    p.sort = Number(form.elements.sort.value) || 0;
    p.description = form.elements.description.value;
    p.details = form.elements.details.value;
    p.care = form.elements.care.value;
    p.active = form.elements.active.checked;
    p.featured = form.elements.featured.checked;
    p.newArrival = form.elements.newArrival.checked;
    p.bestseller = form.elements.bestseller.checked;
    p.sizes = form.elements.sizes.value.split(",").map(function (size) { return size.trim(); }).filter(Boolean);
    p.colors = $$(".color-editor", form).map(function (card) {
      var color = { active: $("[data-color-active]", card).checked, lowStock: Number($("[data-color-low]", card).value) || 0, stock: {} };
      color.name = $("[data-color-name]", card).value.trim();
      color.hex = $("[data-color-hex]", card).value.trim();
      color.images = $("[data-color-images]", card).value.split("\n").map(function (line) { return line.trim(); }).filter(Boolean);
      var old = p.colors[Number(card.getAttribute("data-color-index"))];
      if (old && old.id) color.id = old.id;
      if (old && old.slug) color.slug = old.slug;
      $$("[data-stock-size]", card).forEach(function (input) {
        color.stock[input.getAttribute("data-stock-size")] = Number(input.value) || 0;
      });
      return color;
    });
    return p;
  }

  function submitProduct(form) {
    var p = collectProductForm();
    if (!p) return;
    var isEdit = !!form.getAttribute("data-id");
    var payload = {
      name: p.name, slug: p.slug, categoryId: p.categoryId, price: p.price,
      compareAt: p.compareAt, promoPrice: p.promoPrice, sku: p.sku,
      description: p.description, details: p.details, care: p.care, badge: p.badge,
      active: p.active, featured: p.featured, newArrival: p.newArrival,
      bestseller: p.bestseller, sort: p.sort, sizes: p.sizes,
      colors: p.colors.map(function (color) {
        return {
          id: color.id, name: color.name, slug: color.slug, hex: color.hex,
          images: color.images, active: color.active, lowStock: color.lowStock, stock: color.stock
        };
      })
    };
    var button = $('button[type="submit"]', form);
    if (button) { button.disabled = true; button.textContent = "Saving…"; }
    api(isEdit ? "/api/admin/products/" + form.getAttribute("data-id") : "/api/admin/products", {
      method: isEdit ? "PUT" : "POST",
      body: jsonBody(payload)
    }).then(function () {
      closeModal();
      toast(isEdit ? "Product updated." : "Product created.", "success");
      state.products = null;
      renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) { button.disabled = false; button.textContent = isEdit ? "Save product" : "Create product"; }
    });
  }

  function deleteProduct(id) {
    if (!window.confirm("Delete this product? Products with order history are hidden instead of removed.")) return;
    api("/api/admin/products/" + id, { method: "DELETE" }).then(function (res) {
      toast(res.deactivated ? "Product hidden — it has order history." : "Product deleted.", "success");
      state.products = null;
      renderView();
    }).catch(function (err) { toast(errorMessage(err), "error"); });
  }

  /* ------------------------------------------------------------ categories */

  function openCategories(editId) {
    var categories = state.categories || [];
    var editing = null;
    if (editId) {
      for (var i = 0; i < categories.length; i += 1) if (Number(categories[i].id) === Number(editId)) editing = categories[i];
    }
    var form = '' +
      '<form id="category-form" data-id="' + (editing ? editing.id : "") + '" class="form-grid" style="border-top:1px solid var(--line);padding-top:18px;margin-top:18px">' +
        '<div class="field-row three">' +
          '<label class="field"><span>Name</span><input type="text" name="name" value="' + attr(editing ? editing.name : "") + '" required></label>' +
          '<label class="field"><span>Slug</span><input type="text" name="slug" value="' + attr(editing ? editing.slug : "") + '" placeholder="auto"></label>' +
          '<label class="field"><span>Kicker</span><input type="text" name="kicker" value="' + attr(editing ? editing.kicker : "") + '" placeholder="Outerwear"></label>' +
        "</div>" +
        '<label class="field"><span>Description</span><textarea name="description" rows="2">' + esc(editing ? editing.description : "") + "</textarea></label>" +
        '<div class="field-row three">' +
          '<label class="field"><span>Image URL</span><input type="text" name="image" value="' + attr(editing ? editing.image : "") + '"></label>' +
          '<label class="field"><span>Sort order</span><input type="number" name="sort" value="' + attr(editing ? editing.sort : 0) + '"></label>' +
          '<label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" name="active"' + (!editing || editing.active ? " checked" : "") + "> Active</label>" +
        "</div>" +
        '<div class="form-actions"><button class="btn ghost small" type="button" data-act="open-categories">Cancel edit</button><button class="btn primary small" type="submit">' + (editing ? "Save category" : "Create category") + "</button></div>" +
      "</form>";
    var list = categories.length
      ? '<div class="panel flush">' + categories.map(function (category) {
        return '<div class="product-row" style="grid-template-columns:1fr .6fr auto;padding:14px 16px">' +
          '<div><strong>' + esc(category.name) + '</strong><span class="sub">' + esc(category.slug) + " · " + num(category.productCount) + " products</span></div>" +
          "<div>" + (category.active ? '<span class="badge ok">Active</span>' : '<span class="badge off">Hidden</span>') + "</div>" +
          '<div class="actions"><button class="btn small ghost" type="button" data-act="edit-category" data-id="' + category.id + '">Edit</button><button class="btn small danger" type="button" data-act="delete-category" data-id="' + category.id + '">Delete</button></div>' +
        "</div>";
      }).join("") + "</div>"
      : '<div class="empty-row">No categories yet.</div>';
    openModal("Categories", "Group the collection for the storefront.", list + form, "wide");
  }

  function submitCategory(form) {
    var p = {
      name: form.elements.name.value.trim(),
      slug: form.elements.slug.value.trim(),
      kicker: form.elements.kicker.value.trim(),
      description: form.elements.description.value,
      image: form.elements.image.value.trim(),
      sort: Number(form.elements.sort.value) || 0,
      active: form.elements.active.checked
    };
    var id = form.getAttribute("data-id");
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api(id ? "/api/admin/categories/" + id : "/api/admin/categories", {
      method: id ? "PUT" : "POST", body: jsonBody(p)
    }).then(function () {
      return api("/api/admin/categories");
    }).then(function (data) {
      state.categories = data.categories || [];
      toast(id ? "Category updated." : "Category created.", "success");
      openCategories();
      state.products = null;
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  function deleteCategory(id) {
    if (!window.confirm("Delete this category? Categories with products are hidden instead.")) return;
    api("/api/admin/categories/" + id, { method: "DELETE" }).then(function (res) {
      toast(res.deactivated ? "Category hidden — it still has products." : "Category deleted.", "success");
      return api("/api/admin/categories").then(function (data) { state.categories = data.categories || []; openCategories(); state.products = null; });
    }).catch(function (err) { toast(errorMessage(err), "error"); });
  }

  /* ------------------------------------------------------------- inventory */

  function viewInventory() {
    var f = state.inventoryFilters;
    return api("/api/admin/inventory?q=" + encodeURIComponent(f.q) + (f.low ? "&low=1" : "")).then(function (data) {
      state.inventory = data;
      var summary = data.summary || {};
      var items = data.inventory || [];
      return '' +
        '<section class="section-head">' +
          "<div><h2>Inventory</h2><p>" + num(summary.variants) + " variants · " + num(summary.units) + " available units · " + num(summary.low) + " low · " + num(summary.soldOut) + " sold out.</p></div>" +
          '<div class="section-tools"><a class="btn small ghost" href="/api/admin/inventory.csv">Export inventory</a></div>' +
        "</section>" +
        '<form class="filters" id="inventory-filters">' +
          '<label class="field grow"><span>Search</span><input type="search" name="q" value="' + attr(f.q) + '" placeholder="Product, colour, size or SKU"></label>' +
          '<label class="check"><input type="checkbox" name="low"' + (f.low ? " checked" : "") + "> Low stock only</label>" +
          '<button class="btn small primary" type="submit">Filter</button>' +
        "</form>" +
        '<div class="panel flush">' +
          (items.length
            ? '<div class="table-wrap"><table class="data"><thead><tr><th>Piece</th><th>Variant</th><th>SKU</th><th class="num">Stock</th><th class="num">Reserved</th><th class="num">Available</th><th class="num">Sold</th><th class="num">Low at</th><th></th></tr></thead><tbody>' +
              items.map(function (item) {
                return "<tr>" +
                  '<td><span class="strong">' + esc(item.product) + '</span><span class="sub">' + esc(item.productSlug) + "</span></td>" +
                  '<td><span class="mono">' + esc(item.color) + " · " + esc(item.size) + "</span></td>" +
                  '<td class="mono">' + esc(item.sku) + "</td>" +
                  '<td class="num">' + num(item.stock) + "</td>" +
                  '<td class="num">' + num(item.reserved) + "</td>" +
                  '<td class="num"><span class="badge ' + (item.isSoldOut ? "low" : item.isLow ? "pending" : "ok") + '">' + num(item.available) + "</span></td>" +
                  '<td class="num">' + num(item.sold) + "</td>" +
                  '<td class="num mono">' + num(item.lowStock) + "</td>" +
                  '<td><button class="btn small ghost" type="button" data-act="adjust-stock" data-id="' + item.id + '">Adjust</button></td>' +
                "</tr>";
              }).join("") + "</tbody></table></div>"
            : '<div class="empty-row">No variants match this filter.</div>') +
        "</div>";
    });
  }

  function openStockAdjust(id) {
    var items = (state.inventory && state.inventory.inventory) || [];
    var item = null;
    for (var i = 0; i < items.length; i += 1) if (Number(items[i].id) === Number(id)) item = items[i];
    if (!item) return;
    var body = '<form id="stock-form" data-id="' + item.id + '" class="form-grid">' +
      '<div class="detail-list">' +
        '<div class="detail-row"><span>Piece</span><span>' + esc(item.product) + "</span></div>" +
        '<div class="detail-row"><span>Variant</span><span>' + esc(item.color) + " · " + esc(item.size) + "</span></div>" +
        '<div class="detail-row"><span>Current</span><span>' + num(item.stock) + " stock · " + num(item.reserved) + " reserved · " + num(item.available) + " available</span></div>" +
      "</div>" +
      '<div class="field-row three">' +
        '<label class="field"><span>New stock</span><input type="number" min="0" step="1" name="stock" value="' + num(item.stock) + '" required></label>' +
        '<label class="field"><span>Low stock at</span><input type="number" min="0" max="999" step="1" name="lowStock" value="' + num(item.lowStock) + '"></label>' +
        '<label class="field"><span>Note</span><input type="text" name="note" placeholder="Restock, correction…"></label>' +
      "</div>" +
      '<p class="muted" style="font-size:11px">Stock cannot go below the reserved quantity. Every change is written to the stock movement log.</p>' +
      '<div class="form-actions"><button class="btn primary" type="submit">Save stock</button></div>' +
    "</form>";
    openModal("Adjust stock", item.product + " · " + item.color + " · " + item.size, body);
  }

  function submitStock(form) {
    var id = form.getAttribute("data-id");
    var payload = {
      stock: Number(form.elements.stock.value) || 0,
      lowStock: Number(form.elements.lowStock.value) || 0,
      note: form.elements.note.value.trim()
    };
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api("/api/admin/inventory/" + id + "/adjust", { method: "POST", body: jsonBody(payload) }).then(function () {
      closeModal();
      toast("Stock updated.", "success");
      renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  /* ------------------------------------------------------------- customers */

  function viewCustomers() {
    var q = state.customerQuery || "";
    return api("/api/admin/customers?q=" + encodeURIComponent(q)).then(function (data) {
      var customers = data.customers || [];
      return '' +
        '<section class="section-head"><div><h2>Clients</h2><p>' + customers.length + " client records, built from confirmed orders.</p></div>" +
          '<div class="section-tools"><a class="btn small ghost" href="/api/admin/customers.csv">Export clients</a></div></section>' +
        '<form class="filters" id="customer-filters">' +
          '<label class="field grow"><span>Search</span><input type="search" name="q" value="' + attr(q) + '" placeholder="Name, phone, wilaya or commune"></label>' +
          '<button class="btn small primary" type="submit">Search</button>' +
        "</form>" +
        '<div class="panel flush">' +
          (customers.length
            ? '<div class="table-wrap"><table class="data"><thead><tr><th>Client</th><th>Phone</th><th>City</th><th class="num">Orders</th><th class="num">Spent</th><th>Last order</th></tr></thead><tbody>' +
              customers.map(function (c) {
                return "<tr><td><span class=\"strong\">" + esc(c.name) + "</span>" + (c.email ? '<span class="sub">' + esc(c.email) + "</span>" : "") + "</td>" +
                  '<td><a href="tel:' + attr(c.phone) + '" class="mono">' + esc(c.phone) + "</a></td>" +
                  "<td>" + esc(c.wilaya) + '<span class="sub">' + esc(c.commune) + "</span></td>" +
                  '<td class="num">' + num(c.orders) + "</td>" +
                  '<td class="num">' + money(c.spent) + "</td>" +
                  "<td>" + esc(formatDate(c.lastOrder)) + "</td></tr>";
              }).join("") + "</tbody></table></div>"
            : '<div class="empty-row">No clients yet. Customer records appear with the first order.</div>') +
        "</div>";
    });
  }

  /* --------------------------------------------------------------- delivery */

  function ensureDelivery() {
    if (state.delivery) return Promise.resolve(state.delivery);
    return api("/api/admin/delivery").then(function (data) {
      state.delivery = data;
      return data;
    });
  }

  function ensurePublicDelivery() {
    if (state.publicDelivery) return Promise.resolve(state.publicDelivery);
    return api("/api/delivery").then(function (data) {
      state.publicDelivery = data;
      return data;
    });
  }

  function needsRateReview(delivery) {
    return (delivery.wilayas || []).some(function (zone) {
      return zone.note && zone.note.indexOf("Initial working rate") === 0;
    });
  }

  function viewDelivery() {
    return ensureDelivery().then(function (delivery) {
      return ensurePublicDelivery().then(function () {
        var zones = delivery.wilayas || [];
        var carriers = delivery.carriers || [];
        var overrides = delivery.overrides || [];
        var summary = delivery.summary || {};
        var review = needsRateReview(delivery)
          ? warningBanner("The per-wilaya home and Stop Desk fees below are working defaults, not confirmed courier rates. Review each rate and the commune availability before taking live orders.")
          : "";
        return '' +
          '<section class="section-head"><div><h2>Delivery network</h2><p>Fees, availability and carriers across all 58 wilayas.</p></div></section>' +
          review +
          '<div class="delivery-summary">' +
            "<div><span>Wilayas active</span><strong>" + num(summary.activeWilayas) + "</strong></div>" +
            "<div><span>Home enabled</span><strong>" + num(summary.homeWilayas) + "</strong></div>" +
            "<div><span>Stop Desk enabled</span><strong>" + num(summary.deskWilayas) + "</strong></div>" +
            "<div><span>Active carriers</span><strong>" + num(summary.carriers) + "</strong></div>" +
          "</div>" +
          '<div class="panel flush" style="margin-bottom:26px">' +
            '<div class="panel-head"><div><h2>Wilaya rates</h2><p class="muted" style="font-size:10px;margin-top:2px">All prices in DA. Free delivery over ' + money(summary.freeOver) + " (set in Settings).</p></div>" +
              '<div class="bulk-bar">' +
                '<label class="field"><span>Home fee</span><input type="number" id="bulk-home" min="0"></label>' +
                '<label class="field"><span>Desk fee</span><input type="number" id="bulk-desk" min="0"></label>' +
                '<button class="btn small ghost" type="button" data-act="bulk-fees">Apply to all</button>' +
              "</div>" +
            "</div>" +
            '<div class="filters" style="margin:0;border:0;border-bottom:1px solid var(--line)"><label class="field grow"><span>Find a wilaya</span><input type="search" id="zone-search" placeholder="Search by code or name"></label></div>' +
            '<form id="delivery-form"><div class="table-wrap" style="max-height:560px;overflow:auto"><table class="data zone-table" style="min-width:760px"><thead><tr><th>Wilaya</th><th class="num">Home fee</th><th class="num">Desk fee</th><th>Home</th><th>Stop Desk</th><th>Active</th><th>Note</th></tr></thead><tbody>' +
              zones.map(function (zone) {
                return '<tr data-zone-code="' + attr(zone.code) + '" data-zone-name="' + attr(zone.name) + '" class="' + (zone.active ? "" : "is-off") + '">' +
                  "<td><span class=\"mono\">" + esc(zone.code) + "</span> " + esc(zone.name) + '<span class="sub">' + num(zone.communes) + " communes</span></td>" +
                  '<td class="num"><input type="number" min="0" step="1" data-zone-home value="' + num(zone.homeFee) + '"></td>' +
                  '<td class="num"><input type="number" min="0" step="1" data-zone-desk value="' + num(zone.deskFee) + '"></td>' +
                  '<td><input type="checkbox" data-zone-home-enabled' + (zone.homeEnabled ? " checked" : "") + "></td>" +
                  '<td><input type="checkbox" data-zone-desk-enabled' + (zone.deskEnabled ? " checked" : "") + "></td>" +
                  '<td><input type="checkbox" data-zone-active' + (zone.active ? " checked" : "") + "></td>" +
                  '<td><input type="text" data-zone-note value="' + attr(zone.note) + '" style="width:180px;border:1px solid var(--line);padding:6px 8px;font:inherit;font-size:10px"></td>' +
                "</tr>";
              }).join("") +
            "</tbody></table></div>" +
            '<div class="form-actions" style="padding:16px 22px;margin:0"><span class="form-note">Saving all rows updates every wilaya at once.</span><button class="btn primary" type="submit">Save delivery rates</button></div>' +
            "</form>" +
          "</div>" +
          '<div class="grid-2">' +
            '<div class="panel flush"><div class="panel-head"><h2>Carriers</h2><button class="text-link" type="button" data-act="new-carrier">Add carrier</button></div>' +
              (carriers.length
                ? '<div class="table-wrap"><table class="data"><thead><tr><th>Carrier</th><th>Phone</th><th>Status</th><th></th></tr></thead><tbody>' +
                  carriers.map(function (carrier) {
                    return "<tr><td><span class=\"strong\">" + esc(carrier.name) + "</span>" + (carrier.tracking_url ? '<span class="sub">' + esc(carrier.tracking_url) + "</span>" : "") + "</td>" +
                      '<td class="mono">' + esc(carrier.phone || "—") + "</td>" +
                      "<td>" + (carrier.active ? '<span class="badge ok">Active</span>' : '<span class="badge off">Inactive</span>') + "</td>" +
                      '<td><button class="btn small ghost" type="button" data-act="edit-carrier" data-id="' + carrier.id + '">Edit</button> <button class="btn small danger" type="button" data-act="delete-carrier" data-id="' + carrier.id + '">Delete</button></td></tr>';
                  }).join("") + "</tbody></table></div>"
                : '<div class="empty-row">No carriers yet. Add your courier partners.</div>') +
            "</div>" +
            '<div class="panel"><div class="panel-head"><h2>Commune availability</h2><span class="eyebrow">' + overrides.length + " overrides</span></div><div class=\"panel-body\">" +
              '<form id="override-form" class="form-grid" style="margin-bottom:20px">' +
                '<div class="field-row">' +
                  '<label class="field"><span>Wilaya</span><select name="wilayaCode" id="override-wilaya">' +
                    (state.publicDelivery.wilayas || []).map(function (w) { return '<option value="' + attr(w.code) + '">' + esc(w.code) + " — " + esc(w.name) + "</option>"; }).join("") +
                  "</select></label>" +
                  '<label class="field"><span>Commune</span><select name="commune" id="override-commune"></select></label>' +
                "</div>" +
                '<div class="check-row"><label class="check"><input type="checkbox" name="homeEnabled" checked> Home</label><label class="check"><input type="checkbox" name="deskEnabled" checked> Stop Desk</label></div>' +
                '<button class="btn small primary" type="submit">Add / update commune</button>' +
              "</form>" +
              (overrides.length
                ? '<div class="detail-list">' + overrides.map(function (item) {
                  return '<div class="detail-row"><span>' + esc(item.wilayaCode) + " " + esc(item.commune) + '</span><span>' + (item.homeEnabled ? "Home" : "") + (item.homeEnabled && item.deskEnabled ? " · " : "") + (item.deskEnabled ? "Desk" : "") + ' <button class="text-link" type="button" data-act="delete-override" data-id="' + item.id + '">Remove</button></span></div>';
                }).join("") + "</div>"
                : '<div class="empty-row">All communes follow their wilaya settings.</div>') +
            "</div></div>" +
          "</div>";
      });
    });
  }

  function updateOverrideCommunes() {
    var wilayaSelect = $("#override-wilaya");
    var communeSelect = $("#override-commune");
    if (!wilayaSelect || !communeSelect || !state.publicDelivery) return;
    var code = wilayaSelect.value;
    var wilaya = (state.publicDelivery.wilayas || []).filter(function (w) { return String(w.code) === String(code); })[0];
    var communes = wilaya ? wilaya.communes || [] : [];
    communeSelect.innerHTML = communes.map(function (c) {
      return '<option value="' + attr(c.name) + '">' + esc(c.name) + (c.nameAr ? " — " + esc(c.nameAr) : "") + "</option>";
    }).join("");
  }

  function filterZoneRows() {
    var input = $("#zone-search");
    if (!input) return;
    var needle = input.value.trim().toLowerCase();
    $$("tr[data-zone-code]").forEach(function (row) {
      var haystack = (row.getAttribute("data-zone-code") + " " + row.getAttribute("data-zone-name")).toLowerCase();
      row.hidden = needle !== "" && haystack.indexOf(needle) < 0;
    });
  }

  function submitDelivery(form) {
    var zones = $$("tr[data-zone-code]", form).map(function (row) {
      return {
        code: row.getAttribute("data-zone-code"),
        homeFee: Number($("[data-zone-home]", row).value) || 0,
        deskFee: Number($("[data-zone-desk]", row).value) || 0,
        homeEnabled: $("[data-zone-home-enabled]", row).checked,
        deskEnabled: $("[data-zone-desk-enabled]", row).checked,
        active: $("[data-zone-active]", row).checked,
        note: $("[data-zone-note]", row).value.trim()
      };
    });
    var button = $('button[type="submit"]', form);
    if (button) { button.disabled = true; button.textContent = "Saving…"; }
    api("/api/admin/delivery/bulk", { method: "POST", body: jsonBody({ zones: zones }) }).then(function () {
      toast("Delivery rates saved.", "success");
      state.delivery = null;
      return renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) { button.disabled = false; button.textContent = "Save delivery rates"; }
    });
  }

  function openCarrier(id) {
    var carrier = null;
    var carriers = (state.delivery && state.delivery.carriers) || [];
    for (var i = 0; i < carriers.length; i += 1) if (Number(carriers[i].id) === Number(id)) carrier = carriers[i];
    var body = '<form id="carrier-form" data-id="' + (carrier ? carrier.id : "") + '" class="form-grid">' +
      '<div class="field-row">' +
        '<label class="field"><span>Carrier name</span><input type="text" name="name" value="' + attr(carrier ? carrier.name : "") + '" required></label>' +
        '<label class="field"><span>Phone</span><input type="text" name="phone" value="' + attr(carrier ? carrier.phone : "") + '"></label>' +
      "</div>" +
      '<label class="field"><span>Tracking URL</span><input type="text" name="trackingUrl" value="' + attr(carrier ? carrier.tracking_url : "") + '" placeholder="https://…"></label>' +
      '<div class="field-row">' +
        '<label class="field"><span>Sort</span><input type="number" name="sort" value="' + attr(carrier ? carrier.sort : 0) + '"></label>' +
        '<label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" name="active"' + (!carrier || carrier.active ? " checked" : "") + "> Active</label>" +
      "</div>" +
      '<div class="form-actions"><button class="btn primary" type="submit">Save carrier</button></div>' +
    "</form>";
    openModal(carrier ? "Edit carrier" : "Add carrier", "Courier partner used on dispatched orders.", body);
  }

  function submitCarrier(form) {
    var id = form.getAttribute("data-id");
    var payload = {
      name: form.elements.name.value.trim(),
      phone: form.elements.phone.value.trim(),
      trackingUrl: form.elements.trackingUrl.value.trim(),
      sort: Number(form.elements.sort.value) || 0,
      active: form.elements.active.checked
    };
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api(id ? "/api/admin/carriers/" + id : "/api/admin/carriers", { method: id ? "PUT" : "POST", body: jsonBody(payload) }).then(function () {
      closeModal();
      toast("Carrier saved.", "success");
      state.delivery = null;
      renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  function deleteCarrier(id) {
    if (!window.confirm("Delete this carrier? If it is used on an order it will be deactivated instead.")) return;
    api("/api/admin/carriers/" + id, { method: "DELETE" }).then(function (res) {
      toast(res.deactivated ? "Carrier deactivated." : "Carrier deleted.", "success");
      state.delivery = null;
      renderView();
    }).catch(function (err) { toast(errorMessage(err), "error"); });
  }

  function submitOverride(form) {
    var payload = {
      wilayaCode: form.elements.wilayaCode.value,
      commune: form.elements.commune.value,
      homeEnabled: form.elements.homeEnabled.checked,
      deskEnabled: form.elements.deskEnabled.checked
    };
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api("/api/admin/delivery/overrides", { method: "POST", body: jsonBody(payload) }).then(function () {
      toast("Commune availability saved.", "success");
      state.delivery = null;
      renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  function deleteOverride(id) {
    if (!window.confirm("Remove this commune override?")) return;
    api("/api/admin/delivery/overrides/" + id, { method: "DELETE" }).then(function () {
      toast("Override removed.", "success");
      state.delivery = null;
      renderView();
    }).catch(function (err) { toast(errorMessage(err), "error"); });
  }

  /* ----------------------------------------------------------------- promos */

  function viewPromos() {
    return api("/api/admin/promos").then(function (data) {
      var promos = data.promos || [];
      return '' +
        '<section class="section-head"><div><h2>Promotions</h2><p>Percentage or fixed discounts, with limits and validity windows.</p></div>' +
          '<div class="section-tools"><button class="btn small primary" type="button" data-act="new-promo">New promo</button></div></section>' +
        '<div class="panel flush">' +
          (promos.length
            ? promos.map(function (promo) {
              return '<div class="promo-row">' +
                '<div><span class="promo-code">' + esc(promo.code) + '</span><span class="sub">' + (promo.kind === "percent" ? promo.value + "% off" : money(promo.value) + " off") + "</span></div>" +
                '<div class="promo-meta"><span class="sub">Minimum</span>' + money(promo.min_subtotal) + "</div>" +
                '<div class="promo-meta"><span class="sub">Validity</span>' + (promo.starts_at ? esc(formatDate(promo.starts_at)) : "Anytime") + " → " + (promo.expires_at ? esc(formatDate(promo.expires_at)) : "Open") + "</div>" +
                '<div class="promo-meta"><span class="sub">Used</span>' + num(promo.used_count) + (promo.usage_limit ? " / " + num(promo.usage_limit) : " / ∞") + "</div>" +
                "<div>" + (promo.active ? '<span class="badge ok">Active</span>' : '<span class="badge off">Inactive</span>') + "</div>" +
                '<div class="actions"><button class="btn small ghost" type="button" data-act="edit-promo" data-id="' + promo.id + '">Edit</button><button class="btn small danger" type="button" data-act="delete-promo" data-id="' + promo.id + '">Delete</button></div>' +
              "</div>";
            }).join("")
            : '<div class="empty-row">No promotions yet.</div>') +
        "</div>";
    });
  }

  function openPromo(id) {
    var promo = null;
    var promos = (state.promos || []);
    for (var i = 0; i < promos.length; i += 1) if (Number(promos[i].id) === Number(id)) promo = promos[i];
    var body = '<form id="promo-form" data-id="' + (promo ? promo.id : "") + '" class="form-grid">' +
      '<div class="field-row three">' +
        '<label class="field"><span>Code</span><input type="text" name="code" value="' + attr(promo ? promo.code : "") + '" placeholder="ROVA10" required></label>' +
        '<label class="field"><span>Type</span><select name="kind"><option value="percent"' + (!promo || promo.kind === "percent" ? " selected" : "") + ">Percentage</option><option value=\"fixed\"" + (promo && promo.kind === "fixed" ? " selected" : "") + ">Fixed amount</option></select></label>" +
        '<label class="field"><span>Value</span><input type="number" min="1" step="1" name="value" value="' + attr(promo ? promo.value : "") + '" required></label>' +
      "</div>" +
      '<div class="field-row three">' +
        '<label class="field"><span>Minimum subtotal (DA)</span><input type="number" min="0" step="1" name="minSubtotal" value="' + attr(promo ? promo.min_subtotal : 0) + '"></label>' +
        '<label class="field"><span>Starts</span><input type="date" name="startsAt" value="' + attr(promo && promo.starts_at ? String(promo.starts_at).slice(0, 10) : "") + '"></label>' +
        '<label class="field"><span>Expires</span><input type="date" name="expiresAt" value="' + attr(promo && promo.expires_at ? String(promo.expires_at).slice(0, 10) : "") + '"></label>' +
      "</div>" +
      '<div class="field-row">' +
        '<label class="field"><span>Usage limit (0 = unlimited)</span><input type="number" min="0" step="1" name="usageLimit" value="' + attr(promo ? promo.usage_limit : 0) + '"></label>' +
        '<label class="check" style="align-self:end;padding-bottom:10px"><input type="checkbox" name="active"' + (!promo || promo.active ? " checked" : "") + "> Active</label>" +
      "</div>" +
      '<div class="form-actions"><button class="btn primary" type="submit">Save promo</button></div>' +
    "</form>";
    openModal(promo ? "Edit promotion" : "New promotion", "Codes are applied at checkout before delivery.", body);
  }

  function submitPromo(form) {
    var id = form.getAttribute("data-id");
    var payload = {
      code: form.elements.code.value.trim(),
      kind: form.elements.kind.value,
      value: Number(form.elements.value.value) || 0,
      minSubtotal: Number(form.elements.minSubtotal.value) || 0,
      startsAt: form.elements.startsAt.value,
      expiresAt: form.elements.expiresAt.value,
      usageLimit: Number(form.elements.usageLimit.value) || 0,
      active: form.elements.active.checked
    };
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api(id ? "/api/admin/promos/" + id : "/api/admin/promos", { method: id ? "PUT" : "POST", body: jsonBody(payload) }).then(function () {
      closeModal();
      toast("Promotion saved.", "success");
      return renderView();
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  function deletePromo(id) {
    if (!window.confirm("Delete this promotion? Existing orders keep their discount.")) return;
    api("/api/admin/promos/" + id, { method: "DELETE" }).then(function () {
      toast("Promotion deleted.", "success");
      renderView();
    }).catch(function (err) { toast(errorMessage(err), "error"); });
  }

  /* --------------------------------------------------------------- settings */

  function viewSettings() {
    return api("/api/admin/settings").then(function (data) {
      var s = data.settings || {};
      function field(key, label, type) {
        if (type === "textarea") {
          return '<label class="field"><span>' + esc(label) + '</span><textarea name="' + key + '" rows="2">' + esc(s[key] || "") + "</textarea></label>";
        }
        return '<label class="field"><span>' + esc(label) + '</span><input type="' + (type || "text") + '" name="' + key + '" value="' + attr(s[key] || "") + '"></label>';
      }
      return '' +
        '<section class="section-head"><div><h2>The house</h2><p>Storefront copy, contact details and delivery policy.</p></div>' +
          '<div class="section-tools"><a class="btn small ghost" href="/" target="_blank" rel="noopener">Open storefront ↗</a></div></section>' +
        '<div class="settings-grid">' +
          '<form id="settings-form" class="panel form-grid">' +
            '<div class="settings-section"><h3>Brand & homepage</h3><div class="form-grid">' +
              '<div class="field-row">' + field("brand_name", "Brand name") + field("brand_suffix", "Brand suffix") + "</div>" +
              field("tagline", "Tagline") +
              field("announcement", "Announcement bar") +
              '<div class="field-row three">' + field("hero_kicker", "Hero kicker") + field("hero_title", "Hero title") + field("hero_image", "Hero image URL") + "</div>" +
              field("hero_subtitle", "Hero subtitle") +
            "</div></div>" +
            '<div class="settings-section"><h3>Contact</h3><div class="form-grid">' +
              '<div class="field-row three">' + field("phone", "Phone") + field("whatsapp", "WhatsApp number") + field("email", "Email", "email") + "</div>" +
              '<div class="field-row three">' + field("instagram", "Instagram") + field("city", "City") + field("support_hours", "Support hours") + "</div>" +
            "</div></div>" +
            '<div class="settings-section"><h3>Delivery & policies</h3><div class="form-grid">' +
              '<div class="field-row three">' + field("free_delivery_over", "Free delivery over (DA)", "number") + field("low_stock_threshold", "Low stock threshold", "number") + field("return_window", "Return window") + "</div>" +
              field("cod_note", "Cash on delivery note", "textarea") +
              field("delivery_note", "Delivery note", "textarea") +
              field("stock_reserve_note", "Stock reservation note", "textarea") +
            "</div></div>" +
            '<div class="form-actions"><span class="form-note">Changes appear on the storefront immediately.</span><button class="btn primary" type="submit">Save settings</button></div>' +
          "</form>" +
          '<div>' +
            '<div class="panel" style="margin-bottom:26px"><div class="panel-head"><h2>Security</h2></div><div class="panel-body">' +
              '<form id="password-form" class="form-grid">' +
                '<label class="field"><span>Current password</span><input type="password" name="current" autocomplete="current-password" required></label>' +
                '<label class="field"><span>New password</span><input type="password" name="password" autocomplete="new-password" minlength="8" required></label>' +
                '<label class="field"><span>Confirm new password</span><input type="password" name="confirm" autocomplete="new-password" minlength="8" required></label>' +
                '<div class="form-actions"><button class="btn primary" type="submit">Change password</button></div>' +
              "</form>" +
              '<p class="muted" style="font-size:10px;margin-top:12px">Changing the password signs out all other sessions.</p>' +
            "</div></div>" +
            '<div class="panel"><div class="panel-head"><h2>Exports</h2></div><div class="panel-body"><div class="form-grid">' +
              '<a class="btn ghost" href="/api/admin/orders.csv">Orders CSV</a>' +
              '<a class="btn ghost" href="/api/admin/inventory.csv">Inventory CSV</a>' +
              '<a class="btn ghost" href="/api/admin/customers.csv">Customers CSV</a>' +
              '<a class="btn ghost" href="/api/admin/analytics.csv">Sales report CSV</a>' +
            "</div></div></div>" +
          "</div>" +
        "</div>";
    });
  }

  function submitSettings(form) {
    var settings = {};
    $$("input, textarea", form).forEach(function (input) {
      if (!input.name) return;
      settings[input.name] = input.value;
    });
    var button = $('button[type="submit"]', form);
    if (button) { button.disabled = true; button.textContent = "Saving…"; }
    api("/api/admin/settings", { method: "PUT", body: jsonBody({ settings: settings }) }).then(function () {
      toast("Settings saved.", "success");
      if (button) { button.disabled = false; button.textContent = "Save settings"; }
    }).catch(function (err) {
      toast(errorMessage(err), "error");
      if (button) { button.disabled = false; button.textContent = "Save settings"; }
    });
  }

  function submitPassword(form) {
    var current = form.elements.current.value;
    var next = form.elements.password.value;
    var confirm = form.elements.confirm.value;
    if (next !== confirm) { toast("The new passwords do not match.", "error"); return; }
    if (next.length < 8) { toast("Use at least 8 characters.", "error"); return; }
    var button = $('button[type="submit"]', form);
    if (button) button.disabled = true;
    api("/api/admin/password", { method: "POST", body: jsonBody({ current: current, password: next }) }).then(function () {
      form.reset();
      toast("Password changed.", "success");
      if (button) button.disabled = false;
    }).catch(function (err) {
      toast(err.code === "invalid_credentials" ? "The current password is incorrect." : errorMessage(err), "error");
      if (button) button.disabled = false;
    });
  }

  /* ------------------------------------------------------------------ modal */

  function openModal(title, subtitle, body, size) {
    var root = $("#modal-root");
    root.innerHTML = '<div class="modal' + (size === "wide" ? " wide" : "") + '" role="dialog" aria-modal="true" aria-label="' + attr(title) + '">' +
      '<div class="modal-head"><div><h2>' + esc(title) + "</h2>" + (subtitle ? "<p>" + esc(subtitle) + "</p>" : "") + "</div>" +
        '<button class="icon-btn" type="button" data-act="close-modal" aria-label="Close dialog">✕</button></div>' +
      '<div class="modal-body">' + body + "</div>" +
    "</div>";
    root.hidden = false;
    document.body.style.overflow = "hidden";
    var first = root.querySelector("input, select, textarea, button");
    if (first) window.setTimeout(function () { try { first.focus(); } catch (e) {} }, 40);
  }

  function closeModal() {
    var root = $("#modal-root");
    if (!root) return;
    root.hidden = true;
    root.innerHTML = "";
    document.body.style.overflow = "";
    state.editor = null;
  }

  /* -------------------------------------------------------------- actions */

  function handleAction(act, element, event) {
    if (act === "logout") {
      api("/api/admin/logout", { method: "POST" }).then(function () {
        window.location.replace("/admin/login.html");
      }).catch(function () {
        window.location.replace("/admin/login.html");
      });
      return;
    }
    if (act === "open-sidebar") { openSidebar(); return; }
    if (act === "close-sidebar") { closeSidebar(); return; }
    if (act === "close-modal") { closeModal(); return; }
    if (act === "retry") { renderView(); return; }
    if (act === "open-order") { openOrder(element.getAttribute("data-id")); return; }
    if (act === "order-page") {
      state.orderFilters.page = Number(element.getAttribute("data-page")) || 1;
      renderView();
      return;
    }
    if (act === "clear-order-filters") {
      state.orderFilters = { status: "", q: "", from: "", to: "", page: 1 };
      renderView();
      return;
    }
    if (act === "new-product") { openProductEditor(null); return; }
    if (act === "edit-product") { openProductEditor(element.getAttribute("data-id")); return; }
    if (act === "delete-product") { deleteProduct(element.getAttribute("data-id")); return; }
    if (act === "add-color") {
      var collected = collectProductForm();
      if (collected) collected.colors.push({ name: "", hex: "#d8cfc0", images: [], active: true, lowStock: 3, stock: {} });
      renderProductEditor();
      return;
    }
    if (act === "remove-color") {
      var current = collectProductForm();
      if (!current) return;
      var index = Number(element.getAttribute("data-index"));
      if (current.colors.length <= 1) { toast("Keep at least one colour.", "error"); return; }
      current.colors.splice(index, 1);
      renderProductEditor();
      return;
    }
    if (act === "open-categories") { openCategories(); return; }
    if (act === "edit-category") { openCategories(element.getAttribute("data-id")); return; }
    if (act === "delete-category") { deleteCategory(element.getAttribute("data-id")); return; }
    if (act === "adjust-stock") { openStockAdjust(element.getAttribute("data-id")); return; }
    if (act === "new-carrier") { openCarrier(null); return; }
    if (act === "edit-carrier") { openCarrier(element.getAttribute("data-id")); return; }
    if (act === "delete-carrier") { deleteCarrier(element.getAttribute("data-id")); return; }
    if (act === "delete-override") { deleteOverride(element.getAttribute("data-id")); return; }
    if (act === "bulk-fees") {
      var home = $("#bulk-home").value;
      var desk = $("#bulk-desk").value;
      $$("tr[data-zone-code]").forEach(function (row) {
        if (home !== "") $("[data-zone-home]", row).value = home;
        if (desk !== "") $("[data-zone-desk]", row).value = desk;
      });
      toast("Fees applied to all rows. Save to confirm.", "success");
      return;
    }
    if (act === "new-promo") { openPromo(null); return; }
    if (act === "edit-promo") {
      return api("/api/admin/promos").then(function (data) {
        state.promos = data.promos || [];
        openPromo(element.getAttribute("data-id"));
      }).catch(function (err) { toast(errorMessage(err), "error"); });
    }
    if (act === "delete-promo") { deletePromo(element.getAttribute("data-id")); return; }
    if (act === "analytics-range") {
      state.analyticsRange = element.getAttribute("data-range") || "daily";
      renderView();
      return;
    }
    if (act === "copy") {
      var text = element.getAttribute("data-copy") || "";
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { toast("Copied."); });
      return;
    }
  }

  /* ----------------------------------------------------------------- events */

  document.addEventListener("click", function (event) {
    var viewButton = event.target.closest ? event.target.closest("[data-view]") : null;
    if (viewButton) {
      event.preventDefault();
      navigate(viewButton.getAttribute("data-view"));
      return;
    }
    var action = event.target.closest ? event.target.closest("[data-act]") : null;
    if (!action) return;
    var act = action.getAttribute("data-act");
    if (!act) return;
    event.preventDefault();
    handleAction(act, action, event);
  });

  document.addEventListener("submit", function (event) {
    var form = event.target;
    if (!form || !form.id) return;
    if (form.id === "order-filters") {
      event.preventDefault();
      state.orderFilters = {
        status: form.elements.status.value,
        q: form.elements.q.value.trim(),
        from: form.elements.from.value,
        to: form.elements.to.value,
        page: 1
      };
      renderView();
      return;
    }
    if (form.id === "inventory-filters") {
      event.preventDefault();
      state.inventoryFilters = { q: form.elements.q.value.trim(), low: form.elements.low.checked };
      renderView();
      return;
    }
    if (form.id === "customer-filters") {
      event.preventDefault();
      state.customerQuery = form.elements.q.value.trim();
      renderView();
      return;
    }
    if (form.id === "product-form") { event.preventDefault(); submitProduct(form); return; }
    if (form.id === "category-form") { event.preventDefault(); submitCategory(form); return; }
    if (form.id === "stock-form") { event.preventDefault(); submitStock(form); return; }
    if (form.id === "order-update-form") {
      event.preventDefault();
      var orderId = form.getAttribute("data-id");
      var payload = {
        status: form.elements.status.value,
        carrierId: Number(form.elements.carrierId.value) || 0,
        trackingNumber: form.elements.trackingNumber.value.trim(),
        note: form.elements.note.value.trim(),
        adminNotes: form.elements.adminNotes.value
      };
      var orderButton = $('button[type="submit"]', form);
      if (orderButton) { orderButton.disabled = true; orderButton.textContent = "Saving…"; }
      api("/api/admin/orders/" + orderId, { method: "PUT", body: jsonBody(payload) }).then(function (res) {
        toast("Order updated.", "success");
        closeModal();
        openOrder(res.order.id);
        if (state.view === "overview" || state.view === "orders") renderView();
      }).catch(function (err) {
        toast(errorMessage(err), "error");
        if (orderButton) { orderButton.disabled = false; orderButton.textContent = "Save update"; }
      });
      return;
    }
    if (form.id === "delivery-form") { event.preventDefault(); submitDelivery(form); return; }
    if (form.id === "override-form") { event.preventDefault(); submitOverride(form); return; }
    if (form.id === "carrier-form") { event.preventDefault(); submitCarrier(form); return; }
    if (form.id === "promo-form") { event.preventDefault(); submitPromo(form); return; }
    if (form.id === "settings-form") { event.preventDefault(); submitSettings(form); return; }
    if (form.id === "password-form") { event.preventDefault(); submitPassword(form); return; }
  });

  document.addEventListener("change", function (event) {
    var target = event.target;
    if (!target) return;
    if (target.id === "product-sizes-input") {
      var p = collectProductForm();
      if (p) renderProductEditor();
      return;
    }
    if (target.id === "override-wilaya") {
      updateOverrideCommunes();
      return;
    }
    if (target.id === "zone-search") {
      filterZoneRows();
      return;
    }
    if (target.matches && target.matches("[data-upload-color]")) {
      var file = target.files && target.files[0];
      if (!file) return;
      var index = Number(target.getAttribute("data-upload-color"));
      var p2 = collectProductForm();
      if (!p2) return;
      var data = new FormData();
      data.append("file", file);
      target.disabled = true;
      toast("Uploading image…");
      api("/api/admin/upload", { method: "POST", body: data }).then(function (res) {
        p2.colors[index].images.push(res.url);
        renderProductEditor();
        toast("Image added.", "success");
      }).catch(function (err) {
        toast(errorMessage(err), "error");
        target.disabled = false;
        target.value = "";
      });
      return;
    }
  });

  document.addEventListener("input", function (event) {
    if (event.target && event.target.id === "zone-search") filterZoneRows();
  });

  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      var root = $("#modal-root");
      if (root && !root.hidden) closeModal();
      else closeSidebar();
    }
  });

  /* ------------------------------------------------------------------ boot */

  function boot() {
    var today = $("#today-label");
    if (today) today.textContent = todayLabel();
    api("/api/admin/session").then(function (data) {
      state.csrf = data.csrf;
      state.username = data.username || "admin";
      var user = $("#side-user");
      if (user) user.textContent = "Signed in as " + state.username;
      state.view = currentRoute();
      renderView();
    }).catch(function () {
      window.location.replace("/admin/login.html");
    });
  }

  window.addEventListener("hashchange", function () {
    var view = currentRoute();
    if (view === state.view) return;
    state.view = view;
    renderView();
  });

  boot();
})();
