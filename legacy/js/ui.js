/* ROVA — shared UI: language, header/footer, cart, formatting, helpers. */
(function () {
  "use strict";

  var cfg = window.ROVA_CONFIG;
  var I18N = window.ROVA_I18N;
  var P = window.ROVA_PRICING;
  var LS = {
    lang: "rova_lang",
    cart: "rova_cart",
    last: "rova_last_order",
    orders: "rova_orders"
  };

  /* ---------------------------------------------------------------- language */
  function getLang() {
    var l = null;
    try { l = localStorage.getItem(LS.lang); } catch (e) {}
    return l === "fr" ? "fr" : "ar";
  }

  function t(key, lang) {
    lang = lang || getLang();
    var dict = I18N[lang] || I18N.ar;
    return dict[key] != null ? dict[key] : (I18N.ar[key] != null ? I18N.ar[key] : key);
  }

  function hasKey(key, lang) {
    return (I18N[lang] && I18N[lang][key] != null) || (I18N.ar && I18N.ar[key] != null);
  }

  function applyI18n() {
    var lang = getLang();
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
    document.documentElement.setAttribute("data-lang", lang);

    document.querySelectorAll("[data-i18n]").forEach(function (el) {
      var key = el.getAttribute("data-i18n");
      if (hasKey(key, lang)) el.textContent = t(key, lang);
    });
    document.querySelectorAll("[data-i18n-ph]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-ph");
      if (hasKey(key, lang)) el.setAttribute("placeholder", t(key, lang));
    });
    document.querySelectorAll("[data-i18n-aria]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-aria");
      if (hasKey(key, lang)) el.setAttribute("aria-label", t(key, lang));
    });
    document.querySelectorAll("[data-i18n-title]").forEach(function (el) {
      var key = el.getAttribute("data-i18n-title");
      if (hasKey(key, lang)) el.setAttribute("title", t(key, lang));
    });
    document.querySelectorAll("[data-lang-toggle]").forEach(function (el) {
      el.textContent = lang === "ar" ? "FR" : "AR";
      el.setAttribute("aria-label", lang === "ar" ? "FR — Passer au français" : "AR — التبديل إلى العربية");
    });

    document.querySelectorAll("[data-currency]").forEach(function (el) {
      el.textContent = t("common.currency", lang);
    });

    var minUnit = P ? Math.min(P.unitPrice("noir"), P.unitPrice("blanc")) : Number(cfg.price.unit) || 4000;
    var minPair = P ? Math.max(0, minUnit * 2 - P.discount()) : Number(cfg.price.pair) || 7000;

    document.querySelectorAll('[data-price="unit"]').forEach(function (el) {
      var color = el.getAttribute("data-price-color");
      el.textContent = money(color && P ? P.unitPrice(color) : minUnit);
    });
    document.querySelectorAll('[data-price="pair"]').forEach(function (el) {
      el.textContent = money(minPair);
    });
    document.querySelectorAll('[data-price="pair-old"]').forEach(function (el) {
      el.textContent = money(minUnit * 2);
    });

    // re-render dynamic prices / summaries
    document.dispatchEvent(new CustomEvent("rova:lang", { detail: { lang: lang } }));
  }

  function setLang(lang) {
    try { localStorage.setItem(LS.lang, lang); } catch (e) {}
    applyI18n();
  }

  function toggleLang() {
    setLang(getLang() === "ar" ? "fr" : "ar");
  }

  /* ------------------------------------------------------------------ format */
  function formatNumber(n) {
    n = Math.round(Number(n) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, "\u202F");
  }

  function money(n) {
    return formatNumber(n) + "\u00A0" + t("common.currency");
  }

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /* -------------------------------------------------------------------- cart */
  function clampCart(cart) {
    cart = cart || {};
    return {
      noir: P ? P.clampQty(cart.noir, "noir") : Math.max(0, Math.min(cfg.price.maxQty, parseInt(cart.noir, 10) || 0)),
      blanc: P ? P.clampQty(cart.blanc, "blanc") : Math.max(0, Math.min(cfg.price.maxQty, parseInt(cart.blanc, 10) || 0))
    };
  }

  function getCart() {
    var cart = null;
    try { cart = JSON.parse(localStorage.getItem(LS.cart) || "null"); } catch (e) {}
    if (!cart || typeof cart !== "object") cart = {};
    return clampCart(cart);
  }

  function setCart(cart) {
    var clean = clampCart(cart);
    try { localStorage.setItem(LS.cart, JSON.stringify(clean)); } catch (e) {}
    updateBadge();
    document.dispatchEvent(new CustomEvent("rova:cart", { detail: clean }));
    return clean;
  }

  function addToCart(color, qty) {
    var cart = getCart();
    var max = P ? P.maxFor(color) : cfg.price.maxQty;
    cart[color] = Math.min(max, (cart[color] || 0) + (parseInt(qty, 10) || 1));
    return setCart(cart);
  }

  function cartCount() {
    var c = getCart();
    return c.noir + c.blanc;
  }

  function updateBadge() {
    var n = cartCount();
    document.querySelectorAll("[data-cart-badge]").forEach(function (el) {
      el.textContent = n;
      el.hidden = n === 0;
    });
  }

  /* ---------------------------------------------------------------- delivery */
  function deliveryData() {
    return window.DELIVERY || { enabled: true, freeOver: null, fees: {} };
  }

  function deliveryFee(wilayaCode, type) {
    var d = deliveryData();
    if (d.enabled === false) return 0;
    var row = d.fees && d.fees[wilayaCode];
    if (!row) {
      row = cfg.deliveryFallback;
    }
    return type === "desk" ? Number(row.desk) || 0 : Number(row.home) || 0;
  }

  function freeDeliveryOver() {
    var d = deliveryData();
    return d.enabled !== false && d.freeOver ? Number(d.freeOver) : null;
  }

  /* ------------------------------------------------------------------ wilaya */
  function wilayas() {
    return (window.ALGERIA && window.ALGERIA.wilayas) || [];
  }

  function wilayaByCode(code) {
    return wilayas().filter(function (w) { return w.code === code; })[0] || null;
  }

  function wilayaLabel(w, lang) {
    if (!w) return "";
    return w.code + " — " + (lang === "fr" ? w.fr : w.ar);
  }

  function communeLabel(c, lang) {
    if (!c) return "";
    return lang === "fr" ? c.fr : c.ar;
  }

  /* --------------------------------------------------------------- validation */
  function normalizePhone(v) {
    return String(v || "").replace(/[\s\-().]/g, "");
  }

  function canonicalPhone(v) {
    return normalizePhone(v).replace(/^\+?213/, "0").replace(/^00213/, "0");
  }

  function validPhone(v) {
    return /^0[567]\d{8}$/.test(canonicalPhone(v));
  }

  function validEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(String(v || "").trim());
  }

  /* ------------------------------------------------------------------ orders */
  function orderRef() {
    var d = new Date();
    var y = String(d.getFullYear()).slice(2);
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    var r = Math.floor(1000 + Math.random() * 9000);
    return "ROVA-" + y + m + day + "-" + r;
  }

  function saveOrder(order) {
    var list = [];
    try { list = JSON.parse(localStorage.getItem(LS.orders) || "[]") || []; } catch (e) {}
    list.unshift(order);
    try {
      localStorage.setItem(LS.orders, JSON.stringify(list.slice(0, 300)));
      localStorage.setItem(LS.last, JSON.stringify(order));
    } catch (e) {}
  }

  function getOrders() {
    try { return JSON.parse(localStorage.getItem(LS.orders) || "[]") || []; } catch (e) { return []; }
  }

  function getLastOrder() {
    try { return JSON.parse(localStorage.getItem(LS.last) || "null"); } catch (e) { return null; }
  }

  function updateOrder(ref, patch) {
    function merge(o) {
      if (!o || o.ref !== ref) return o;
      Object.keys(patch).forEach(function (k) { o[k] = patch[k]; });
      return o;
    }
    try {
      var list = getOrders().map(merge);
      localStorage.setItem(LS.orders, JSON.stringify(list));
    } catch (e) {}
    try {
      var last = getLastOrder();
      if (last && last.ref === ref) {
        localStorage.setItem(LS.last, JSON.stringify(merge(last)));
      }
    } catch (e) {}
  }

  /* ---------------------------------------------------------------- whatsapp */
  function orderText(order, lang) {
    lang = lang || getLang();
    var fr = lang === "fr";
    var L = [];
    L.push(fr ? "Nouvelle commande ROVA" : "طلب جديد — ROVA");
    L.push((fr ? "Réf. : " : "الرقم: ") + order.ref);
    L.push((fr ? "Nom : " : "الاسم: ") + order.name);
    L.push((fr ? "Téléphone : " : "الهاتف: ") + order.phone);
    L.push((fr ? "E-mail : " : "البريد: ") + order.email);
    L.push((fr ? "Wilaya : " : "الولاية: ") + order.wilayaLabel);
    L.push((fr ? "Commune : " : "البلدية: ") + order.commune);
    L.push((fr ? "Livraison : " : "التوصيل: ") +
      (order.deliveryType === "desk"
        ? (fr ? "bureau de livraison" : "مكتب التوصيل")
        : (fr ? "à domicile" : "إلى المنزل")));
    if (order.address) L.push((fr ? "Adresse : " : "العنوان: ") + order.address);
    L.push("");
    L.push(fr ? "Produits :" : "الطلب:");
    (order.lines || []).forEach(function (l) {
      var name = l.color === "noir" ? "ROVA Noir" : "ROVA Blanc";
      L.push("• " + name + " × " + l.qty + " — " + formatNumber(l.total) + " " + t("common.currency", lang));
    });
    L.push("");
    L.push((fr ? "Sous-total : " : "المنتجات: ") + formatNumber(order.productsTotal) + " " + t("common.currency", lang));
    L.push((fr ? "Livraison : " : "التوصيل: ") + (order.delivery ? formatNumber(order.delivery) : t("common.free", lang)) + " " + t("common.currency", lang));
    L.push((fr ? "TOTAL : " : "المجموع: ") + formatNumber(order.total) + " " + t("common.currency", lang));
    if (order.notes) L.push((fr ? "Remarque : " : "ملاحظة: ") + order.notes);
    return L.join("\n");
  }

  function whatsappLink(text) {
    return "https://wa.me/" + cfg.whatsapp + "?text=" + encodeURIComponent(text);
  }

  /* ------------------------------------------------------------------- toast */
  var toastTimer = null;
  function toast(message) {
    var el = document.querySelector(".toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = message;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("is-visible"); }, 2600);
  }

  /* ------------------------------------------------------------------ header */
  function currentPage() {
    var file = (location.pathname.split("/").pop() || "index.html").toLowerCase();
    return file.replace(".html", "") || "index";
  }

  function renderHeader() {
    var host = document.getElementById("site-header");
    if (!host) return;
    var page = currentPage();
    function active(p) { return page === p ? ' aria-current="page"' : ""; }

    host.className = "site-header";
    host.innerHTML =
      '<div class="header-inner container">' +
        '<a class="brand" href="index.html">' +
          '<span class="brand-name">ROVA</span>' +
          '<span class="brand-sub" data-i18n="brand.tagline">عطر الحضور</span>' +
        '</a>' +
        '<nav class="nav" aria-label="Main">' +
          '<a href="index.html" data-nav="index"' + active("index") + ' data-i18n="nav.home">الرئيسية</a>' +
          '<a href="shop.html" data-nav="shop"' + active("shop") + ' data-i18n="nav.shop">المتجر</a>' +
          '<a href="about.html" data-nav="about"' + active("about") + ' data-i18n="nav.about">العلامة</a>' +
          '<a href="delivery.html" data-nav="delivery"' + active("delivery") + ' data-i18n="nav.delivery">التوصيل</a>' +
          '<a href="contact.html" data-nav="contact"' + active("contact") + ' data-i18n="nav.contact">اتصل بنا</a>' +
        '</nav>' +
        '<div class="header-actions">' +
          '<button class="lang-switch" type="button" data-lang-toggle>FR</button>' +
          '<a class="btn btn--sm btn--order" href="order.html">' +
            '<span data-i18n="nav.order">اطلب الآن</span>' +
            '<span class="cart-badge" data-cart-badge hidden>0</span>' +
          '</a>' +
          '<button class="menu-toggle" type="button" aria-expanded="false" aria-controls="mobile-nav" data-i18n-aria="nav.menu">' +
            '<span></span><span></span><span></span>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="mobile-nav" id="mobile-nav" hidden>' +
        '<nav aria-label="Mobile">' +
          '<a href="index.html" data-i18n="nav.home">الرئيسية</a>' +
          '<a href="shop.html" data-i18n="nav.shop">المتجر</a>' +
          '<a href="about.html" data-i18n="nav.about">العلامة</a>' +
          '<a href="delivery.html" data-i18n="nav.delivery">التوصيل</a>' +
          '<a href="contact.html" data-i18n="nav.contact">اتصل بنا</a>' +
          '<a href="order.html" class="mobile-nav-cta" data-i18n="nav.order">اطلب الآن</a>' +
        '</nav>' +
      '</div>';

    var toggle = host.querySelector(".menu-toggle");
    var drawer = host.querySelector(".mobile-nav");
    toggle.addEventListener("click", function () {
      var open = drawer.hasAttribute("hidden");
      if (open) { drawer.removeAttribute("hidden"); } else { drawer.setAttribute("hidden", ""); }
      toggle.setAttribute("aria-expanded", String(open));
      document.body.classList.toggle("menu-open", open);
    });
    drawer.querySelectorAll("a").forEach(function (a) {
      a.addEventListener("click", function () {
        drawer.setAttribute("hidden", "");
        toggle.setAttribute("aria-expanded", "false");
        document.body.classList.remove("menu-open");
      });
    });

    // Inner pages start on a light background: keep the bar solid.
    var alwaysSolid = currentPage() !== "index";
    if (alwaysSolid) host.classList.add("is-solid");

    var onScroll = function () {
      if (!alwaysSolid) host.classList.toggle("is-solid", window.scrollY > 24);
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
  }

  function renderFooter() {
    var host = document.getElementById("site-footer");
    if (!host) return;
    var year = new Date().getFullYear();
    host.className = "site-footer";
    host.innerHTML =
      '<div class="container footer-grid">' +
        '<div class="footer-brand">' +
          '<span class="brand-name">ROVA</span>' +
          '<p data-i18n="footer.about">' + t("footer.about") + '</p>' +
          '<p class="footer-made"><span class="dot"></span><span data-i18n="footer.madein">' + t("footer.madein") + '</span></p>' +
        '</div>' +
        '<div class="footer-col">' +
          '<p class="footer-heading" data-i18n="footer.shop">' + t("footer.shop") + '</p>' +
          '<a href="shop.html" data-i18n="nav.shop">' + t("nav.shop") + '</a>' +
          '<a href="order.html" data-i18n="nav.order">' + t("nav.order") + '</a>' +
          '<a href="delivery.html" data-i18n="nav.delivery">' + t("nav.delivery") + '</a>' +
        '</div>' +
        '<div class="footer-col">' +
          '<p class="footer-heading" data-i18n="footer.help">' + t("footer.help") + '</p>' +
          '<a href="contact.html" data-i18n="nav.contact">' + t("nav.contact") + '</a>' +
          '<a href="delivery.html#returns" data-i18n="delivery.returns.title">' + t("delivery.returns.title") + '</a>' +
          '<a href="index.html#faq" data-i18n="home.faq.title">' + t("home.faq.title") + '</a>' +
        '</div>' +
        '<div class="footer-col">' +
          '<p class="footer-heading" data-i18n="footer.legal">' + t("footer.legal") + '</p>' +
          '<a href="legal.html" data-i18n="footer.terms">' + t("footer.terms") + '</a>' +
          '<a href="legal.html#privacy" data-i18n="footer.privacy">' + t("footer.privacy") + '</a>' +
          '<a href="mailto:' + cfg.email + '">' + cfg.email + '</a>' +
        '</div>' +
      '</div>' +
      '<div class="container footer-bottom">' +
        '<p>© ' + year + ' ROVA. <span data-i18n="footer.rights">' + t("footer.rights") + '</span></p>' +
        '<p class="footer-links">' +
          '<a href="https://wa.me/' + cfg.whatsapp + '" target="_blank" rel="noopener">WhatsApp</a>' +
          (cfg.instagram
            ? '<a href="https://instagram.com/' + cfg.instagram + '" target="_blank" rel="noopener">Instagram</a>'
            : '') +
        '</p>' +
      '</div>';
  }

  /* ------------------------------------------------------------------ reveal */
  function initReveal() {
    var els = document.querySelectorAll(".reveal");
    if (!els.length) return;
    if (!("IntersectionObserver" in window)) {
      els.forEach(function (el) { el.classList.add("is-in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-in");
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
    els.forEach(function (el) { io.observe(el); });
  }

  /* -------------------------------------------------------------------- init */
  function init() {
    renderHeader();
    renderFooter();
    applyI18n();
    updateBadge();
    initReveal();

    document.addEventListener("click", function (e) {
      var tgl = e.target.closest("[data-lang-toggle]");
      if (tgl) { e.preventDefault(); toggleLang(); }
    });

    document.addEventListener("rova:cart", updateBadge);
  }

  window.ROVA = {
    t: t,
    getLang: getLang,
    setLang: setLang,
    applyI18n: applyI18n,
    formatNumber: formatNumber,
    money: money,
    escapeHtml: escapeHtml,
    getCart: getCart,
    setCart: setCart,
    addToCart: addToCart,
    cartCount: cartCount,
    deliveryFee: deliveryFee,
    freeDeliveryOver: freeDeliveryOver,
    wilayas: wilayas,
    wilayaByCode: wilayaByCode,
    wilayaLabel: wilayaLabel,
    communeLabel: communeLabel,
    validPhone: validPhone,
    validEmail: validEmail,
    normalizePhone: normalizePhone,
    canonicalPhone: canonicalPhone,
    orderRef: orderRef,
    saveOrder: saveOrder,
    getOrders: getOrders,
    getLastOrder: getLastOrder,
    updateOrder: updateOrder,
    orderText: orderText,
    whatsappLink: whatsappLink,
    toast: toast,
    init: init
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
