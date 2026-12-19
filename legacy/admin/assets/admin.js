/* ROVA — admin dashboard controller. */
(function () {
  "use strict";

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var STATUS = {
    pending: "قيد الانتظار",
    confirmed: "مؤكد",
    preparing: "قيد التحضير",
    shipped: "تم الشحن",
    delivered: "تم التسليم",
    cancelled: "ملغى"
  };

  var STATUS_ORDER = ["pending", "confirmed", "preparing", "shipped", "delivered", "cancelled"];

  var KIND = {
    reserve: "حجز",
    release: "تحرير",
    sale: "بيع",
    return: "إرجاع",
    add: "إضافة",
    adjust: "تعديل"
  };

  var PRODUCT_NAME = { noir: "ROVA Noir", blanc: "ROVA Blanc" };

  var SECTIONS = {
    overview: ["نظرة عامة", "ملخّص مباشر لأداء المتجر"],
    orders: ["الطلبات", "إدارة ومتابعة كل الطلبات"],
    stock: ["المخزون", "الكمية الأولية، المباعة، المحجوزة والمتاحة"],
    prices: ["الأسعار", "تحكم في أسعار البيع"],
    products: ["إدارة المنتجات", "إضافة، تعديل وحذف المنتجات"],
    customers: ["العملاء", "قاعدة بيانات العملاء"],
    site: ["تخصيص الموقع", "تحكم في محتوى وتصميم الموقع"],
    analytics: ["التحليلات", "أداء المبيعات حسب الفترة"],
    settings: ["الإعدادات", "الأمان والتنبيهات"]
  };

  var ERROR_TEXT = {
    unauthorized: "انتهت الجلسة. سجّل الدخول من جديد.",
    csrf: "انتهت صلاحية الجلسة. أعد تحميل الصفحة.",
    out_of_stock: "الكمية المطلوبة غير متوفرة في المخزون.",
    stock_locked: "لا يمكن خفض المخزون تحت الكمية المحجوزة والمباعة.",
    invalid_price: "سعر غير صالح.",
    invalid_stock: "كمية غير صالحة.",
    invalid_low_stock: "حد تنبيه غير صالح.",
    weak_password: "كلمة المرور الجديدة قصيرة (8 أحرف على الأقل).",
    bad_password: "كلمة المرور الحالية غير صحيحة.",
    server_error: "خطأ في الخادم. حاول مرة أخرى.",
    not_found: "العنصر غير موجود."
  };

  var state = {
    csrf: null,
    expires: "",
    section: "overview",
    products: [],
    pairDiscount: 1000,
    overview: null,
    orders: { q: "", status: "", sort: "date_desc", limit: 20, offset: 0, total: 0, rows: [] },
    analyticsRange: "daily",
    loaded: {},
    modalOrder: null
  };

  // ------------------------------------------------------------------ utils
  function money(value) {
    var n = Number(value) || 0;
    return n.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ") + " DZD";
  }

  function num(value) {
    var n = Number(value) || 0;
    return n.toLocaleString("fr-FR").replace(/\u202f|\u00a0/g, " ");
  }

  function pct(value) {
    var n = Number(value) || 0;
    return n.toFixed(1).replace(/\.0$/, "") + "%";
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function fmtDate(value, withTime) {
    if (!value) return "—";
    var d = new Date(String(value).replace(" ", "T"));
    if (isNaN(d.getTime())) return escapeHtml(value);
    var date = d.toLocaleDateString("fr-DZ", { day: "2-digit", month: "2-digit", year: "numeric" });
    if (!withTime) return date;
    return date + " · " + d.toLocaleTimeString("fr-DZ", { hour: "2-digit", minute: "2-digit" });
  }

  function shortDate(value) {
    if (!value) return "";
    if (/^\d{4}-W\d+$/.test(value)) return "أ" + value.split("-W")[1];
    if (/^\d{4}-\d{2}$/.test(value)) {
      var parts = value.split("-");
      return parts[1] + "/" + parts[0].slice(2);
    }
    var parts2 = String(value).split("-");
    return parts2.length === 3 ? parts2[2] + "/" + parts2[1] : value;
  }

  function toast(message, type) {
    var box = document.createElement("div");
    box.className = "toast" + (type ? " " + type : "");
    box.textContent = message;
    $("#toasts").appendChild(box);
    setTimeout(function () {
      box.style.opacity = "0";
      box.style.transform = "translateY(-6px)";
      box.style.transition = "opacity .2s, transform .2s";
      setTimeout(function () { box.remove(); }, 220);
    }, 3200);
  }

  function errorText(err) {
    if (!err) return ERROR_TEXT.server_error;
    if (err.data && err.data.error && ERROR_TEXT[err.data.error]) return ERROR_TEXT[err.data.error];
    if (err.message && ERROR_TEXT[err.message]) return ERROR_TEXT[err.message];
    return ERROR_TEXT.server_error;
  }

  function busy(button, on, label) {
    if (!button) return;
    if (on) {
      button.dataset.label = button.textContent;
      button.disabled = true;
      button.innerHTML = '<span class="loading"></span>';
    } else {
      button.disabled = false;
      button.textContent = label || button.dataset.label || button.textContent;
    }
  }

  async function api(path, options) {
    options = options || {};
    var headers = { Accept: "application/json" };
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    if (state.csrf && options.method && options.method !== "GET") {
      headers["X-CSRF-Token"] = state.csrf;
    }
    var response;
    try {
      response = await fetch(path, {
        method: options.method || "GET",
        credentials: "same-origin",
        headers: headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined
      });
    } catch (err) {
      throw Object.assign(new Error("network"), { data: { error: "network" } });
    }
    if (response.status === 401) {
      location.replace("/admin/login.html?next=" + encodeURIComponent(location.pathname));
      throw Object.assign(new Error("unauthorized"), { status: 401, data: { error: "unauthorized" } });
    }
    var data = {};
    try { data = await response.json(); } catch (err) { data = {}; }
    if (!response.ok) {
      throw Object.assign(new Error(data.error || "server_error"), { status: response.status, data: data });
    }
    return data;
  }

  // ------------------------------------------------------------- navigation
  function showSection(name, skipHash) {
    if (!SECTIONS[name]) name = "overview";
    state.section = name;
    $$(".nav a[data-section]").forEach(function (link) {
      link.classList.toggle("is-active", link.dataset.section === name);
    });
    $$(".section").forEach(function (section) {
      section.classList.toggle("is-on", section.id === "section-" + name);
    });
    $("#page-title").textContent = SECTIONS[name][0];
    $("#page-sub").textContent = SECTIONS[name][1];
    if (!skipHash) {
      try { history.replaceState(null, "", "#" + name); } catch (err) {}
    }
    $("#app").classList.remove("nav-open");
    window.scrollTo({ top: 0, behavior: "smooth" });
    loadSection(name);
  }

  function loadSection(name) {
    if (name === "overview") return loadOverview();
    if (name === "orders") return loadOrders();
    if (name === "stock") return Promise.all([loadProducts(), loadMovements()]);
    if (name === "prices") return loadPrices();
    if (name === "products") return loadProductsAdmin();
    if (name === "customers") return loadCustomers();
    if (name === "site") return loadSite();
    if (name === "analytics") return loadAnalytics(state.analyticsRange);
    if (name === "settings") return loadSettings();
    return Promise.resolve();
  }

  // ---------------------------------------------------------------- overview
  async function loadOverview() {
    try {
      var results = await Promise.all([
        api("/api/admin/overview"),
        api("/api/admin/orders?limit=5&sort=date_desc"),
        api("/api/admin/analytics?range=daily")
      ]);
      state.overview = results[0];
      renderOverview(results[0], results[1].orders);
      renderOverviewChart(results[2]);
      state.loaded.overview = true;
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  function renderOverview(data, recent) {
    $("#stat-revenue").textContent = money(data.revenue.total);
    $("#stat-orders").textContent = num(data.orders.total);
    $("#stat-pending").textContent = num(data.orders.pending);
    $("#stat-confirmed").textContent = num(data.orders.confirmed);
    $("#stat-cancelled").textContent = num(data.orders.cancelled);
    $("#stat-units").textContent = num(data.units.sold);
    $("#stat-reserved").textContent = num(data.units.reserved);
    $("#stat-available").textContent = num(data.units.available);
    $("#stat-today").textContent = money(data.revenue.today);
    $("#stat-avg").textContent = money(data.revenue.average);
    $("#stat-today-orders").textContent = num(data.today_orders);

    var sales = Math.max(0, Math.min(100, Number(data.sales_pct) || 0));
    $("#sales-pct").textContent = pct(sales);
    $("#sales-bar").style.width = sales + "%";

    var growth = Number(data.revenue.growth) || 0;
    var growthEl = $("#stat-growth");
    growthEl.textContent = (growth >= 0 ? "▲ " : "▼ ") + pct(Math.abs(growth)) + " / 7 أيام";
    growthEl.className = "badge " + (growth >= 0 ? "delivered" : "cancelled");

    $("#nav-orders-count").textContent = num(data.orders.total);

    var low = data.low_stock || [];
    var lowCount = $("#nav-low-count");
    if (low.length) {
      lowCount.hidden = false;
      lowCount.textContent = String(low.length);
    } else {
      lowCount.hidden = true;
    }
    toggleLowStock($("#low-stock-alert"), $("#low-stock-text"), low);

    var tbody = $("#recent-orders");
    tbody.innerHTML = "";
    if (!recent.length) {
      tbody.innerHTML = '<tr><td colspan="4" class="empty small">لا توجد طلبات بعد.</td></tr>';
      return;
    }
    recent.forEach(function (order) {
      var tr = document.createElement("tr");
      tr.innerHTML =
        '<td><span class="strong mono">' + escapeHtml(order.ref) + "</span>" +
          '<div class="muted">' + fmtDate(order.created_at, true) + "</div></td>" +
        "<td>" + escapeHtml(order.customer_name) +
          '<div class="muted">' + escapeHtml(order.phone) + "</div></td>" +
        '<td class="num">' + money(order.total) + "</td>" +
        '<td><span class="badge ' + escapeHtml(order.status) + '">' + escapeHtml(STATUS[order.status] || order.status) + "</span></td>";
      tr.addEventListener("click", function () { openOrder(order.id); });
      tr.style.cursor = "pointer";
      tbody.appendChild(tr);
    });
  }

  function toggleLowStock(box, textEl, low) {
    if (!low || !low.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    textEl.textContent = low.map(function (p) {
      return (p.slug === "noir" ? "ROVA Noir" : "ROVA Blanc") + " (متاح " + num(p.available) + ")";
    }).join(" · ");
  }

  function renderOverviewChart(data) {
    var series = (data.series || []).slice(-14).map(function (row) {
      return { label: shortDate(row.bucket), value: row.revenue };
    });
    window.ROVA_CHARTS.bars($("#overview-chart"), series, {
      label: "الإيرادات اليومية",
      color: "#7f6334",
      unit: " DZD",
      height: 240
    });
  }

  // ------------------------------------------------------------------ orders
  async function loadOrders() {
    var o = state.orders;
    var query = "?limit=" + o.limit + "&offset=" + o.offset + "&sort=" + encodeURIComponent(o.sort);
    if (o.q) query += "&q=" + encodeURIComponent(o.q);
    if (o.status) query += "&status=" + encodeURIComponent(o.status);
    try {
      var data = await api("/api/admin/orders" + query);
      o.total = data.total;
      o.rows = data.orders;
      renderOrders();
      state.loaded.orders = true;
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  function renderOrders() {
    var o = state.orders;
    var tbody = $("#orders-tbody");
    tbody.innerHTML = "";
    $("#orders-empty").hidden = o.rows.length > 0;

    o.rows.forEach(function (order) {
      var items = (order.items || []).map(function (item) {
        return (item.color === "noir" ? "Noir" : "Blanc") + " ×" + item.qty;
      }).join(" · ");

      var tr = document.createElement("tr");
      var options = STATUS_ORDER.map(function (key) {
        return '<option value="' + key + '"' + (order.status === key ? " selected" : "") + ">" + STATUS[key] + "</option>";
      }).join("");

      tr.innerHTML =
        '<td><span class="strong mono">' + escapeHtml(order.ref) + "</span>" +
          '<div class="muted">' + fmtDate(order.created_at, true) + "</div></td>" +
        "<td>" + escapeHtml(order.customer_name) +
          '<div class="muted">' + escapeHtml(order.phone) + "</div>" +
          '<div class="muted">' + escapeHtml(order.email) + "</div></td>" +
        "<td>" + escapeHtml(order.wilaya_code) + " — " + escapeHtml(order.wilaya_name) +
          '<div class="muted">' + escapeHtml(order.commune) + "</div></td>" +
        "<td>" + escapeHtml(items) +
          '<div class="muted">' + (order.delivery_type === "home" ? "توصيل للمنزل" : "مكتب التوصيل") + "</div></td>" +
        '<td class="num strong">' + money(order.total) + "</td>" +
        '<td><select class="status-select status-' + escapeHtml(order.status) + '" data-id="' + order.id +
          '" data-current="' + escapeHtml(order.status) + '">' + options + "</select></td>" +
        '<td><button class="btn btn-ghost btn-sm" data-view="' + order.id + '" type="button">عرض</button></td>';
      tbody.appendChild(tr);
    });

    var pages = Math.max(1, Math.ceil(o.total / o.limit));
    var page = Math.floor(o.offset / o.limit) + 1;
    $("#orders-count").textContent = o.total + " طلب" + (o.q || o.status ? " (بعد الفلترة)" : "");
    $("#orders-page").textContent = "صفحة " + page + " من " + pages;
    $("#orders-prev").disabled = o.offset <= 0;
    $("#orders-next").disabled = o.offset + o.limit >= o.total;
  }

  async function changeStatus(id, next, select) {
    if (next === "cancelled" && !confirm("إلغاء الطلب؟ سيُعاد المخزون المحجوز.")) {
      if (select) select.value = select.dataset.current;
      return;
    }
    var previous = select ? select.dataset.current : null;
    if (select) {
      select.disabled = true;
      select.className = "status-select status-" + next;
    }
    try {
      await api("/api/admin/orders/" + id, { method: "PATCH", body: { status: next } });
      toast("تم تحديث الحالة إلى: " + STATUS[next], "ok");
      if (select) {
        select.dataset.current = next;
        select.className = "status-select status-" + next;
      }
      await Promise.all([loadOrders(), loadOverview()]);
      if (state.section === "stock") await Promise.all([loadProducts(), loadMovements()]);
      if (state.modalOrder && state.modalOrder.id === id) {
        await openOrder(id, true);
      }
    } catch (err) {
      toast(errorText(err), "err");
      if (select && previous) select.value = previous;
    } finally {
      if (select) {
        select.disabled = false;
        select.className = "status-select status-" + (select.dataset.current || next);
      }
    }
  }

  async function openOrder(id, quiet) {
    try {
      var data = await api("/api/admin/orders/" + id);
      state.modalOrder = data.order;
      renderOrderModal(data.order);
      $("#order-modal").classList.add("is-on");
      document.body.style.overflow = "hidden";
    } catch (err) {
      if (!quiet) toast(errorText(err), "err");
    }
  }

  function renderOrderModal(order) {
    $("#modal-title").textContent = "الطلب " + order.ref;
    var items = (order.items || []).map(function (item) {
      return '<div class="item-row"><span>' + escapeHtml(PRODUCT_NAME[item.color] || item.color) +
        '</span><span class="muted">×' + item.qty + '</span><span class="q">' + money(item.line_total) + "</span></div>";
    }).join("");

    var buttons = STATUS_ORDER.map(function (key) {
      var on = order.status === key;
      return '<button type="button" class="btn btn-sm ' + (on ? "btn-gold" : "btn-ghost") +
        '" data-set-status="' + key + '"' + (on ? " disabled" : "") + ">" + STATUS[key] + "</button>";
    }).join("");

    $("#modal-body").innerHTML =
      '<div class="detail-grid">' +
        '<div class="detail"><span class="k">الزبون</span><span class="v">' + escapeHtml(order.customer_name) + "</span></div>" +
        '<div class="detail"><span class="k">الهاتف</span><span class="v"><a href="tel:' + escapeHtml(order.phone) + '">' + escapeHtml(order.phone) + "</a></span></div>" +
        '<div class="detail"><span class="k">البريد</span><span class="v"><a href="mailto:' + escapeHtml(order.email) + '">' + escapeHtml(order.email) + "</a></span></div>" +
        '<div class="detail"><span class="k">التاريخ</span><span class="v num">' + fmtDate(order.created_at, true) + "</span></div>" +
        '<div class="detail"><span class="k">الولاية</span><span class="v">' + escapeHtml(order.wilaya_code) + " — " + escapeHtml(order.wilaya_name) + "</span></div>" +
        '<div class="detail"><span class="k">البلدية</span><span class="v">' + escapeHtml(order.commune) + "</span></div>" +
        '<div class="detail"><span class="k">التوصيل</span><span class="v">' + (order.delivery_type === "home" ? "إلى المنزل" : "إلى مكتب التوصيل") + "</span></div>" +
        '<div class="detail"><span class="k">الحالة</span><span class="v"><span class="badge ' + escapeHtml(order.status) + '">' + escapeHtml(STATUS[order.status] || order.status) + "</span></span></div>" +
        (order.address ? '<div class="detail full"><span class="k">العنوان</span><span class="v">' + escapeHtml(order.address) + "</span></div>" : "") +
        (order.notes ? '<div class="detail full"><span class="k">ملاحظات</span><span class="v">' + escapeHtml(order.notes) + "</span></div>" : "") +
      "</div>" +
      '<div><div class="k small muted" style="margin-bottom:8px">المنتجات</div><div class="items-list">' + items + "</div></div>" +
      '<div class="detail-grid">' +
        '<div class="detail"><span class="k">المنتجات</span><span class="v num">' + money(order.subtotal) + "</span></div>" +
        '<div class="detail"><span class="k">التوصيل</span><span class="v num">' + money(order.delivery_fee) + "</span></div>" +
        '<div class="detail"><span class="k">المجموع</span><span class="v num" style="font-size:18px">' + money(order.total) + "</span></div>" +
      "</div>" +
      '<div><div class="k small muted" style="margin-bottom:8px">تغيير الحالة</div><div class="row">' + buttons + "</div></div>";

    $$("[data-set-status]", $("#modal-body")).forEach(function (button) {
      button.addEventListener("click", function () {
        changeStatus(order.id, button.dataset.setStatus, null);
      });
    });
  }

  function closeModal() {
    $("#order-modal").classList.remove("is-on");
    document.body.style.overflow = "";
    state.modalOrder = null;
  }

  // ------------------------------------------------------------------- stock
  async function loadProducts() {
    try {
      var data = await api("/api/admin/products");
      state.products = data.products;
      state.pairDiscount = data.pairDiscount;
      renderStock();
      renderPriceInputs();
      renderLowInputs();
      state.loaded.stock = true;
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  function productBySlug(slug) {
    return state.products.filter(function (p) { return p.slug === slug; })[0];
  }

  function renderStock() {
    var grid = $("#stock-grid");
    grid.innerHTML = "";
    var low = [];

    state.products.forEach(function (product) {
      var isLow = product.available <= product.low_stock;
      if (isLow) low.push(product);
      var card = document.createElement("article");
      card.className = "panel stock-card";
      card.innerHTML =
        '<div class="stock-title">' +
          '<span class="stock-swatch ' + escapeHtml(product.slug) + '"></span>' +
          "<div><h3>" + escapeHtml(product.name_fr) + "</h3>" +
          '<span class="price num">' + money(product.price) + " / زجاجة</span></div>" +
          (isLow ? '<span class="badge cancelled" style="margin-inline-start:auto">مخزون منخفض</span>' : "") +
        "</div>" +
        '<div class="stock-nums">' +
          '<div class="stock-num"><div class="k">أولي</div><div class="v num">' + num(product.initial_stock) + "</div></div>" +
          '<div class="stock-num sold"><div class="k">مباع</div><div class="v num">' + num(product.sold) + "</div></div>" +
          '<div class="stock-num reserved"><div class="k">محجوز</div><div class="v num">' + num(product.reserved) + "</div></div>" +
          '<div class="stock-num available' + (isLow ? " is-low" : "") + '"><div class="k">متاح</div><div class="v num">' + num(product.available) + "</div></div>" +
        "</div>" +
        '<form class="stock-actions" data-add-form="' + product.id + '">' +
          '<div class="field"><label for="add-' + product.slug + '">إضافة كمية</label>' +
            '<input id="add-' + product.slug + '" name="delta" type="number" min="1" max="100000" step="1" value="10" required></div>' +
          '<div class="field"><label for="note-' + product.slug + '">ملاحظة</label>' +
            '<input id="note-' + product.slug + '" name="note" type="text" maxlength="200" placeholder="مثال: وصل مخزون جديد"></div>' +
          '<button class="btn btn-gold full" type="submit">إضافة للمخزون</button>' +
        "</form>" +
        '<details><summary class="small muted" style="cursor:pointer">ضبط الكمية الإجمالية يدوياً</summary>' +
          '<form class="row" data-set-form="' + product.id + '" style="margin-top:10px">' +
            '<input name="set_initial" type="number" min="' + (product.sold + product.reserved) + '" max="100000" value="' + product.initial_stock + '" style="max-width:160px" required>' +
            '<button class="btn btn-ghost btn-sm" type="submit">ضبط</button>' +
            '<span class="hint small">لا يمكن النزول تحت المباع + المحجوز (' + num(product.sold + product.reserved) + ")</span>" +
          "</form>" +
        "</details>";
      grid.appendChild(card);
    });

    toggleLowStock($("#stock-alert"), $("#stock-alert-text"), low);
  }

  async function addStock(form) {
    var id = form.dataset.addForm;
    var delta = parseInt(form.elements.delta.value, 10);
    var note = form.elements.note.value.trim();
    if (!isFinite(delta) || delta <= 0) {
      toast("أدخل كمية صحيحة أكبر من صفر.", "err");
      return;
    }
    var button = form.querySelector('button[type="submit"]');
    busy(button, true);
    try {
      var data = await api("/api/admin/products/" + id + "/stock", {
        method: "POST",
        body: { delta: delta, note: note }
      });
      toast("تمت إضافة " + num(delta) + " إلى " + data.product.name_fr, "ok");
      await Promise.all([loadProducts(), loadMovements(), loadOverview()]);
    } catch (err) {
      toast(errorText(err), "err");
    } finally {
      busy(button, false, "إضافة للمخزون");
    }
  }

  async function setStock(form) {
    var id = form.dataset.setForm;
    var value = parseInt(form.elements.set_initial.value, 10);
    if (!isFinite(value) || value < 0) {
      toast("أدخل كمية صحيحة.", "err");
      return;
    }
    var button = form.querySelector('button[type="submit"]');
    busy(button, true);
    try {
      var data = await api("/api/admin/products/" + id + "/stock", {
        method: "POST",
        body: { set_initial: value, note: "ضبط يدوي من لوحة الإدارة" }
      });
      toast("تم ضبط المخزون إلى " + num(data.product.initial_stock), "ok");
      await Promise.all([loadProducts(), loadMovements(), loadOverview()]);
    } catch (err) {
      toast(errorText(err), "err");
    } finally {
      busy(button, false, "ضبط");
    }
  }

  async function loadMovements() {
    var filter = $("#movement-product").value;
    var query = "?limit=100" + (filter ? "&product=" + encodeURIComponent(filter) : "");
    try {
      var data = await api("/api/admin/stock-movements" + query);
      renderMovements(data.movements);
      state.loaded.movements = true;
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  function renderMovements(rows) {
    var tbody = $("#movements-tbody");
    tbody.innerHTML = "";
    $("#movements-empty").hidden = rows.length > 0;
    rows.forEach(function (move) {
      var tr = document.createElement("tr");
      var positive = move.qty > 0;
      tr.innerHTML =
        "<td>" + fmtDate(move.created_at, true) + "</td>" +
        "<td>" + escapeHtml(move.name_fr) + "</td>" +
        '<td><span class="badge ' + (positive ? "delivered" : "cancelled") + '">' + escapeHtml(KIND[move.kind] || move.kind) + "</span></td>" +
        '<td class="num strong" style="color:' + (positive ? "var(--ok)" : "var(--danger)") + '">' +
          (positive ? "+" : "") + num(move.qty) + "</td>" +
        '<td class="num muted">' + num(move.initial_after) + " / " + num(move.sold_after) + " / " + num(move.reserved_after) + "</td>" +
        '<td class="muted">' + escapeHtml(move.note || "—") + "</td>";
      tbody.appendChild(tr);
    });
  }

  // ------------------------------------------------------------------ prices
  function renderPriceInputs() {
    var noir = productBySlug("noir");
    var blanc = productBySlug("blanc");
    if (noir && document.activeElement !== $("#price-noir")) $("#price-noir").value = noir.price;
    if (blanc && document.activeElement !== $("#price-blanc")) $("#price-blanc").value = blanc.price;
    if (document.activeElement !== $("#price-discount")) $("#price-discount").value = state.pairDiscount;
    updatePairPreviews();
  }

  function updatePairPreviews() {
    var discount = Math.max(0, parseInt($("#price-discount").value, 10) || 0);
    [["#price-noir", "#pair-preview-noir"], ["#price-blanc", "#pair-preview-blanc"]].forEach(function (pair) {
      var price = Math.max(0, parseInt($(pair[0]).value, 10) || 0);
      var two = Math.max(0, price * 2 - discount);
      $(pair[1]).textContent = price ? "زجاجتان: " + money(two) + " (توفير " + money(discount) + ")" : "—";
    });
  }

  async function loadPrices() {
    if (!state.products.length) await loadProducts();
    renderPriceInputs();
    $("#prices-status").textContent = "آخر تحديث: " + new Date().toLocaleTimeString("fr-DZ", { hour: "2-digit", minute: "2-digit" });
  }

  async function savePrices() {
    var noir = productBySlug("noir");
    var blanc = productBySlug("blanc");
    if (!noir || !blanc) return;
    var priceNoir = parseInt($("#price-noir").value, 10);
    var priceBlanc = parseInt($("#price-blanc").value, 10);
    var discount = parseInt($("#price-discount").value, 10);
    if (!isFinite(priceNoir) || priceNoir < 100 || !isFinite(priceBlanc) || priceBlanc < 100) {
      toast("أدخل سعراً صالحاً (100 DZD على الأقل).", "err");
      return;
    }
    if (!isFinite(discount) || discount < 0) {
      toast("أدخل خصماً صالحاً.", "err");
      return;
    }
    var button = $("#price-save");
    busy(button, true);
    try {
      await Promise.all([
        api("/api/admin/products/" + noir.id, { method: "PATCH", body: { price: priceNoir } }),
        api("/api/admin/products/" + blanc.id, { method: "PATCH", body: { price: priceBlanc } }),
        api("/api/admin/settings", { method: "PATCH", body: { pairDiscount: discount } })
      ]);
      await Promise.all([loadProducts(), loadOverview()]);
      $("#prices-status").textContent = "تم الحفظ — الأسعار الجديدة ظاهرة الآن في المتجر.";
      toast("تم حفظ الأسعار وتحديث المتجر.", "ok");
    } catch (err) {
      toast(errorText(err), "err");
    } finally {
      busy(button, false, "حفظ الأسعار");
    }
  }

  // --------------------------------------------------------------- analytics
  async function loadAnalytics(range, month, year) {
    var monthSel = $("#an-month");
    if (monthSel && !monthSel.options.length) {
      for (var i = 1; i <= 12; i++) {
        var o = document.createElement("option");
        o.value = i; o.textContent = i; monthSel.appendChild(o);
      }
      var yearSel = $("#an-year");
      var now = new Date();
      for (var y = now.getFullYear() - 3; y <= now.getFullYear() + 1; y++) {
        var o2 = document.createElement("option");
        o2.value = y; o2.textContent = y; yearSel.appendChild(o2);
      }
      monthSel.value = now.getMonth() + 1;
      yearSel.value = now.getFullYear();
    }
    if (range) state.analyticsRange = range;
    range = range || state.analyticsRange || "daily";
    $$("#range-tabs button").forEach(function (button) {
      button.classList.toggle("is-on", button.dataset.range === range);
    });
    var label = range === "daily" ? "آخر 14 يوماً" : range === "weekly" ? "آخر 8 أسابيع" : "آخر 6 أشهر";
    var query = "range=" + encodeURIComponent(range);
    if (month && year) {
      query = "month=" + encodeURIComponent(month) + "&year=" + encodeURIComponent(year);
      label = "الشهر " + month + " / " + year;
    }
    $("#an-range-label").textContent = label;
    try {
      var data = await api("/api/admin/analytics?" + query);
      var labels = (data.series || []).map(function (row) { return shortDate(row.bucket); });
      window.ROVA_CHARTS.bars($("#analytics-revenue"), (data.series || []).map(function (row) {
        return { label: shortDate(row.bucket), value: row.revenue };
      }), { label: "الإيرادات", color: "#7f6334", unit: " DZD", height: 260 });
      window.ROVA_CHARTS.bars($("#analytics-orders-chart"), (data.series || []).map(function (row) {
        return { label: shortDate(row.bucket), value: row.orders };
      }), { label: "عدد الطلبات", color: "#0b0b0c", unit: " طلب", height: 200 });

      var split = data.split || {};
      window.ROVA_CHARTS.donut($("#analytics-donut"), [
        { label: "ROVA Noir", value: split.noir ? split.noir.units : 0, color: "#0b0b0c" },
        { label: "ROVA Blanc", value: split.blanc ? split.blanc.units : 0, color: "#c8ab79" }
      ], { caption: "وحدة مطلوبة" });

      var legend = $("#analytics-legend");
      legend.innerHTML =
        '<div class="legend-row"><span class="legend-dot" style="background:#0b0b0c"></span>ROVA Noir' +
          '<b>' + num(split.noir ? split.noir.units : 0) + " · " + pct(split.noir_pct || 0) + "</b></div>" +
        '<div class="legend-row"><span class="legend-dot" style="background:#c8ab79"></span>ROVA Blanc' +
          '<b>' + num(split.blanc ? split.blanc.units : 0) + " · " + pct(split.blanc_pct || 0) + "</b></div>";

      $("#an-total-revenue").textContent = money(data.total_revenue);
      $("#an-total-units").textContent = num(data.total_units);
      var best = state.overview && state.overview.best_seller;
      $("#an-best").textContent = best ? (best.slug === "noir" ? "ROVA Noir" : "ROVA Blanc") + " · " + num(best.units) : "—";
      $("#an-split-note").textContent = data.total_units
        ? "ROVA Noir " + pct(split.noir_pct || 0) + " مقابل ROVA Blanc " + pct(split.blanc_pct || 0) + " من الوحدات المطلوبة."
        : "لا توجد مبيعات بعد — ستظهر التحليلات تلقائياً مع أول طلب.";
      state.loaded.analytics = true;
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  // ---------------------------------------------------------------- settings
  async function loadSettings() {
    if (!state.products.length) await loadProducts();
    renderLowInputs();
    $("#session-expires").textContent = state.expires ? fmtDate(state.expires, true) : "—";
  }

  function renderLowInputs() {
    var noir = productBySlug("noir");
    var blanc = productBySlug("blanc");
    if (noir && document.activeElement !== $("#low-noir")) $("#low-noir").value = noir.low_stock;
    if (blanc && document.activeElement !== $("#low-blanc")) $("#low-blanc").value = blanc.low_stock;
  }

  async function saveLow() {
    var noir = productBySlug("noir");
    var blanc = productBySlug("blanc");
    if (!noir || !blanc) return;
    var lowNoir = parseInt($("#low-noir").value, 10);
    var lowBlanc = parseInt($("#low-blanc").value, 10);
    if (!isFinite(lowNoir) || lowNoir < 0 || !isFinite(lowBlanc) || lowBlanc < 0) {
      toast("أدخل حداً صالحاً.", "err");
      return;
    }
    var button = $("#low-save");
    busy(button, true);
    try {
      await Promise.all([
        api("/api/admin/products/" + noir.id, { method: "PATCH", body: { low_stock: lowNoir } }),
        api("/api/admin/products/" + blanc.id, { method: "PATCH", body: { low_stock: lowBlanc } })
      ]);
      await Promise.all([loadProducts(), loadOverview()]);
      toast("تم حفظ حدود التنبيه.", "ok");
    } catch (err) {
      toast(errorText(err), "err");
    } finally {
      busy(button, false, "حفظ الحدود");
    }
  }

  async function changePassword(event) {
    event.preventDefault();
    var current = $("#pwd-current").value;
    var next = $("#pwd-new").value;
    var confirmValue = $("#pwd-confirm").value;
    if (next.length < 8) {
      toast("كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل.", "err");
      return;
    }
    if (next !== confirmValue) {
      toast("تأكيد كلمة المرور غير مطابق.", "err");
      return;
    }
    var button = $("#pwd-save");
    busy(button, true);
    try {
      var data = await api("/api/admin/password", { method: "POST", body: { current: current, next: next } });
      state.csrf = data.csrf;
      $("#pwd-form").reset();
      toast("تم تغيير كلمة المرور. الجلسات الأخرى أُلغيت.", "ok");
    } catch (err) {
      toast(errorText(err), "err");
    } finally {
      busy(button, false, "حفظ كلمة المرور");
    }
  }

  async function logout() {
    try {
      await api("/api/admin/logout", { method: "POST", body: {} });
    } catch (err) {
      // Session may already be gone.
    }
    location.replace("/admin/login.html");
  }

  // ------------------------------------------------------------- products admin
  async function loadProductsAdmin() {
    try {
      var data = await api("/api/admin/products");
      state.products = data.products;
      renderProductsAdmin();
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  function renderProductsAdmin() {
    var tbody = $("#products-tbody");
    tbody.innerHTML = "";
    $("#products-empty").hidden = state.products.length > 0;
    state.products.forEach(function (p) {
      var tr = document.createElement("tr");
      tr.innerHTML =
        '<td>' + (p.image ? '<img src="' + escapeHtml(p.image) + '" style="width:48px;height:48px;object-fit:cover;border-radius:8px">' : '—') + '</td>' +
        '<td><b>' + escapeHtml(p.name_fr) + '</b><div class="muted">' + escapeHtml(p.name_ar) + '</div></td>' +
        '<td class="num">' + money(p.price) + '</td>' +
        '<td class="num">' + (p.promo_price ? money(p.promo_price) : '—') + '</td>' +
        '<td class="num">' + num(p.available) + ' / ' + num(p.initial_stock) + '</td>' +
        '<td><span class="badge ' + (p.active ? 'delivered' : 'cancelled') + '">' + (p.active ? 'نشط' : 'غير نشط') + '</span></td>' +
        '<td>' +
          '<button class="btn btn-ghost btn-sm" data-edit-product="' + p.id + '" type="button">تعديل</button> ' +
          '<button class="btn btn-ghost btn-sm" data-delete-product="' + p.id + '" type="button">حذف</button>' +
        '</td>';
      tbody.appendChild(tr);
    });
  }

  function resetProductForm() {
    $("#pf-id").value = "";
    $("#product-form-title").textContent = "منتج جديد";
    $("#pf-name-ar").value = "";
    $("#pf-name-fr").value = "";
    $("#pf-desc-ar").value = "";
    $("#pf-desc-fr").value = "";
    $("#pf-price").value = 4000;
    $("#pf-promo").value = "";
    $("#pf-category").value = "perfume";
    $("#pf-color").value = "";
    $("#pf-stock").value = 0;
    $("#pf-low").value = 5;
    $("#pf-sort").value = 99;
    $("#pf-active").value = "1";
    $("#pf-image").value = "";
    $("#pf-image-file").value = "";
    $("#pf-image-preview").textContent = "لا توجد صورة";
    $("#product-form-panel").hidden = false;
  }

  async function saveProductForm(event) {
    event.preventDefault();
    var id = $("#pf-id").value;
    var fileInput = $("#pf-image-file");
    var imageUrl = $("#pf-image").value;
    if (fileInput.files && fileInput.files[0]) {
      var fd = new FormData();
      fd.append("file", fileInput.files[0]);
      try {
        var upRes = await fetch("/api/admin/upload", {
          method: "POST",
          credentials: "same-origin",
          headers: { "X-CSRF-Token": state.csrf },
          body: fd
        });
        var upData = await upRes.json();
        if (!upRes.ok) throw new Error(upData.error || "upload_failed");
        imageUrl = upData.url;
        $("#pf-image").value = imageUrl;
      } catch (err) {
        toast("فشل رفع الصورة.", "err");
        return;
      }
    }
    var payload = {
      name_ar: $("#pf-name-ar").value.trim(),
      name_fr: $("#pf-name-fr").value.trim(),
      description_ar: $("#pf-desc-ar").value.trim(),
      description_fr: $("#pf-desc-fr").value.trim(),
      price: parseInt($("#pf-price").value, 10),
      promo_price: $("#pf-promo").value === "" ? null : parseInt($("#pf-promo").value, 10),
      category: $("#pf-category").value.trim() || "perfume",
      variant_color: $("#pf-color").value.trim(),
      image: imageUrl,
      initial_stock: parseInt($("#pf-stock").value, 10) || 0,
      low_stock: parseInt($("#pf-low").value, 10) || 0,
      sort: parseInt($("#pf-sort").value, 10) || 99,
      active: $("#pf-active").value === "1"
    };
    try {
      if (id) {
        await api("/api/admin/products/" + id, { method: "PATCH", body: payload });
        toast("تم تحديث المنتج.", "ok");
      } else {
        await api("/api/admin/products", { method: "POST", body: payload });
        toast("تم إضافة المنتج.", "ok");
      }
      $("#product-form-panel").hidden = true;
      await loadProductsAdmin();
      await loadProducts();
    } catch (err) {
      toast(errorText(err), "err");
    }
  }

  async function editProduct(id) {
    var product = state.products.filter(function (p) { return p.id == id; })[0];
    if (!product) {
      try {
        var data = await api("/api/admin/products");
        product = (data.products || []).filter(function (p) { return p.id == id; })[0];
      } catch (e) {}
    }
    if (!product) return;
    resetProductForm();
    $("#pf-id").value = product.id;
    $("#product-form-title").textContent = "تعديل المنتج";
    $("#pf-name-ar").value = product.name_ar || "";
    $("#pf-name-fr").value = product.name_fr || "";
    $("#pf-desc-ar").value = product.description_ar || "";
    $("#pf-desc-fr").value = product.description_fr || "";
    $("#pf-price").value = product.price;
    $("#pf-promo").value = product.promo_price != null ? product.promo_price : "";
    $("#pf-category").value = product.category || "perfume";
    $("#pf-color").value = product.variant_color || "";
    $("#pf-stock").value = product.initial_stock;
    $("#pf-low").value = product.low_stock;
    $("#pf-sort").value = product.sort || 99;
    $("#pf-active").value = product.active ? "1" : "0";
    $("#pf-image").value = product.image || "";
    $("#pf-image-preview").textContent = product.image ? product.image : "لا توجد صورة";
    $("#product-form-panel").hidden = false;
    window.scrollTo({ top: $("#product-form-panel").offsetTop, behavior: "smooth" });
  }

  async function deleteProduct(id) {
    if (!confirm("حذف/أرشفة هذا المنتج؟")) return;
    try {
      var res = await api("/api/admin/products/" + id, { method: "DELETE" });
      toast(res.archived ? "تم أرشفة المنتج (مرتبط بطلبات)." : "تم حذف المنتج.", "ok");
      await loadProductsAdmin();
      await loadProducts();
    } catch (err) {
      toast(errorText(err), "err");
    }
  }

  // ------------------------------------------------------------- customers
  async function loadCustomers() {
    try {
      var data = await api("/api/admin/customers");
      var tbody = $("#customers-tbody");
      tbody.innerHTML = "";
      $("#customers-count").textContent = (data.customers || []).length + " عميل";
      (data.customers || []).forEach(function (c) {
        var tr = document.createElement("tr");
        tr.innerHTML =
          '<td>' + escapeHtml(c.customer_name) + '</td>' +
          '<td>' + escapeHtml(c.phone) + '</td>' +
          '<td>' + escapeHtml(c.email) + '</td>' +
          '<td>' + escapeHtml(c.wilaya_code) + ' — ' + escapeHtml(c.wilaya_name) + '</td>' +
          '<td class="num">' + num(c.orders) + '</td>' +
          '<td class="num">' + money(c.spent) + '</td>' +
          '<td>' + fmtDate(c.last_order, true) + '</td>';
        tbody.appendChild(tr);
      });
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  // ------------------------------------------------------------- site customization
  async function loadSite() {
    try {
      var data = await api("/api/admin/site");
      var s = data.settings || {};
      $("#s-brand").value = s.brand_name || "";
      $("#s-logo").value = s.logo_url || "";
      $("#s-primary").value = s.primary_color || "#0b0b0c";
      $("#s-accent").value = s.accent_color || "#c8ab79";
      $("#s-hero1-ar").value = s.hero_title1_ar || "";
      $("#s-hero1-fr").value = s.hero_title1_fr || "";
      $("#s-hero2-ar").value = s.hero_title2_ar || "";
      $("#s-hero2-fr").value = s.hero_title2_fr || "";
      $("#s-herotext-ar").value = s.hero_text_ar || "";
      $("#s-herotext-fr").value = s.hero_text_fr || "";
      $("#s-heroimage").value = s.hero_image || "";
      $("#s-whatsapp").value = s.whatsapp || "";
      $("#s-email").value = s.email || "";
      $("#s-phone").value = s.phone_display || "";
      $("#s-instagram").value = s.instagram || "";
      $("#s-facebook").value = s.facebook || "";
      $("#s-footer-ar").value = s.footer_text_ar || "";
      $("#s-footer-fr").value = s.footer_text_fr || "";
      $("#s-copyright").value = s.copyright || "";
    } catch (err) {
      if (err.status !== 401) toast(errorText(err), "err");
    }
  }

  async function saveSite(event) {
    event.preventDefault();
    var payload = {
      brand_name: $("#s-brand").value.trim(),
      logo_url: $("#s-logo").value.trim(),
      primary_color: $("#s-primary").value,
      accent_color: $("#s-accent").value,
      hero_title1_ar: $("#s-hero1-ar").value.trim(),
      hero_title1_fr: $("#s-hero1-fr").value.trim(),
      hero_title2_ar: $("#s-hero2-ar").value.trim(),
      hero_title2_fr: $("#s-hero2-fr").value.trim(),
      hero_text_ar: $("#s-herotext-ar").value.trim(),
      hero_text_fr: $("#s-herotext-fr").value.trim(),
      hero_image: $("#s-heroimage").value.trim(),
      whatsapp: $("#s-whatsapp").value.trim(),
      email: $("#s-email").value.trim(),
      phone_display: $("#s-phone").value.trim(),
      instagram: $("#s-instagram").value.trim(),
      facebook: $("#s-facebook").value.trim(),
      footer_text_ar: $("#s-footer-ar").value.trim(),
      footer_text_fr: $("#s-footer-fr").value.trim(),
      copyright: $("#s-copyright").value.trim()
    };
    try {
      await api("/api/admin/site", { method: "PATCH", body: payload });
      $("#site-status").textContent = "تم الحفظ. التغييرات ظاهرة على الموقع.";
      toast("تم حفظ تخصيص الموقع.", "ok");
    } catch (err) {
      toast(errorText(err), "err");
    }
  }

  // -------------------------------------------------------------------- init
  function bind() {
    $$(".nav a[data-section], [data-section].btn").forEach(function (link) {
      link.addEventListener("click", function (event) {
        event.preventDefault();
        showSection(link.dataset.section);
      });
    });

    $("#menu-btn").addEventListener("click", function () {
      $("#app").classList.toggle("nav-open");
    });
    $("#app").addEventListener("click", function (event) {
      if (event.target === $("#app")) $("#app").classList.remove("nav-open");
    });

    $("#refresh-btn").addEventListener("click", function () {
      loadSection(state.section);
      toast("تم التحديث.");
    });

    $("#logout-btn").addEventListener("click", logout);
    $("#logout-btn-2").addEventListener("click", logout);

    // orders
    var searchTimer = null;
    $("#order-search").addEventListener("input", function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () {
        state.orders.q = $("#order-search").value.trim();
        state.orders.offset = 0;
        loadOrders();
      }, 320);
    });
    $("#order-status").addEventListener("change", function () {
      state.orders.status = $("#order-status").value;
      state.orders.offset = 0;
      loadOrders();
    });
    $("#order-sort").addEventListener("change", function () {
      state.orders.sort = $("#order-sort").value;
      state.orders.offset = 0;
      loadOrders();
    });
    $("#orders-refresh").addEventListener("click", function () {
      state.orders.q = $("#order-search").value.trim();
      state.orders.status = $("#order-status").value;
      state.orders.sort = $("#order-sort").value;
      state.orders.offset = 0;
      loadOrders();
    });
    $("#orders-prev").addEventListener("click", function () {
      state.orders.offset = Math.max(0, state.orders.offset - state.orders.limit);
      loadOrders();
    });
    $("#orders-next").addEventListener("click", function () {
      if (state.orders.offset + state.orders.limit < state.orders.total) {
        state.orders.offset += state.orders.limit;
        loadOrders();
      }
    });
    $("#orders-tbody").addEventListener("change", function (event) {
      var select = event.target.closest("select[data-id]");
      if (!select) return;
      changeStatus(select.dataset.id, select.value, select);
    });
    $("#orders-tbody").addEventListener("click", function (event) {
      var button = event.target.closest("[data-view]");
      if (button) openOrder(button.dataset.view);
    });

    // modal
    $("#modal-close").addEventListener("click", closeModal);
    $("#order-modal").addEventListener("click", function (event) {
      if (event.target === $("#order-modal")) closeModal();
    });
    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeModal();
    });

    // stock
    $("#stock-grid").addEventListener("submit", function (event) {
      event.preventDefault();
      var form = event.target;
      if (form.dataset.addForm) addStock(form);
      else if (form.dataset.setForm) setStock(form);
    });
    $("#movement-product").addEventListener("change", loadMovements);

    // prices
    ["#price-noir", "#price-blanc", "#price-discount"].forEach(function (sel) {
      $(sel).addEventListener("input", updatePairPreviews);
    });
    $("#price-save").addEventListener("click", savePrices);

    // analytics
    $("#range-tabs").addEventListener("click", function (event) {
      var button = event.target.closest("button[data-range]");
      if (button) loadAnalytics(button.dataset.range);
    });
    $("#an-apply-month").addEventListener("click", function () {
      loadAnalytics(null, $("#an-month").value, $("#an-year").value);
    });

    // settings
    $("#pwd-form").addEventListener("submit", changePassword);
    $("#low-save").addEventListener("click", saveLow);

    // products admin
    $("#product-add-btn").addEventListener("click", resetProductForm);
    $("#product-form").addEventListener("submit", saveProductForm);
    $("#pf-cancel").addEventListener("click", function () { $("#product-form-panel").hidden = true; });
    $("#products-tbody").addEventListener("click", function (event) {
      var editBtn = event.target.closest("[data-edit-product]");
      var delBtn = event.target.closest("[data-delete-product]");
      if (editBtn) editProduct(editBtn.dataset.editProduct);
      if (delBtn) deleteProduct(delBtn.dataset.deleteProduct);
    });
    $("#pf-image-file").addEventListener("change", function () {
      if (this.files && this.files[0]) $("#pf-image-preview").textContent = this.files[0].name;
    });

    // site customization
    $("#site-form").addEventListener("submit", saveSite);

    window.addEventListener("hashchange", function () {
      var name = (location.hash || "#overview").slice(1);
      if (name !== state.section) showSection(name, true);
    });
  }

  async function init() {
    try {
      var session = await api("/api/admin/session");
      state.csrf = session.csrf;
      state.expires = session.expires;
    } catch (err) {
      return;
    }
    bind();
    var initial = (location.hash || "#overview").slice(1);
    showSection(SECTIONS[initial] ? initial : "overview", true);

    setInterval(function () {
      if (document.visibilityState === "visible" && state.section === "overview") loadOverview();
    }, 60000);
  }

  init();
})();
