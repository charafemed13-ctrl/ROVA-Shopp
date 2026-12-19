/* ROVA — live storefront bridge.
 * When the site is served by server.py, this file loads the current prices
 * and stock from the database. On a static host (or when opened as a file)
 * it silently falls back to the values in config.js + Formspree.
 */
(function () {
  "use strict";

  var cfg = window.ROVA_CONFIG;
  var http = location.protocol === "http:" || location.protocol === "https:";

  var api = {
    enabled: false,
    ready: Promise.resolve(null)
  };

  function apply(data) {
    if (!data || !data.products) return false;
    var noir = data.products.noir;
    var blanc = data.products.blanc;

    if (noir && Number(noir.price) > 0) cfg.price.noir = Number(noir.price);
    if (blanc && Number(blanc.price) > 0) cfg.price.blanc = Number(blanc.price);

    if (data.pairDiscount != null) cfg.price.pairDiscount = Math.max(0, Number(data.pairDiscount) || 0);
    if (data.maxQty) cfg.price.maxQty = Math.max(1, parseInt(data.maxQty, 10) || 10);

    cfg.price.unit = Math.min(cfg.price.noir, cfg.price.blanc);
    cfg.price.pair = Math.max(0, cfg.price.unit * 2 - cfg.price.pairDiscount);

    cfg.stock = {
      noir: noir ? { available: Math.max(0, Number(noir.available) || 0), active: noir.active !== false } : null,
      blanc: blanc ? { available: Math.max(0, Number(blanc.available) || 0), active: blanc.active !== false } : null
    };

    cfg.delivery = data.delivery || cfg.delivery;
    api.enabled = true;

    if (window.ROVA) {
      try { window.ROVA.applyI18n(); } catch (err) {}
    }
    document.dispatchEvent(new CustomEvent("rova:config", { detail: data }));
    return true;
  }

  function load() {
    if (!http) return Promise.resolve(null);
    return fetch("/api/public/config", {
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json" }
    })
      .then(function (res) {
        if (!res.ok) return null;
        return res.json();
      })
      .then(function (data) {
        apply(data);
        return data;
      })
      .catch(function () { return null; });
  }

  api.ready = load();

  api.createOrder = function (payload) {
    return fetch("/api/orders", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          throw Object.assign(new Error(data.error || "order_failed"), {
            status: res.status,
            data: data
          });
        }
        return data.order;
      });
    });
  };

  api.refresh = load;

  window.ROVA_API = api;
})();
