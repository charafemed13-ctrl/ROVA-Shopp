/* ROVA — pricing engine.
 * Defaults: 1 bottle = 4 000 DZD, two bottles of the same colour = 7 000 DZD.
 * Prices can be changed from the admin dashboard; api.js feeds the live values
 * into ROVA_CONFIG.price.noir / .blanc / .pairDiscount and ROVA_CONFIG.stock.
 *
 * For any quantity q of one colour:
 *   total = floor(q / 2) * pairPrice + (q % 2) * unitPrice
 */
(function () {
  "use strict";

  var cfg = window.ROVA_CONFIG;

  function unitPrice(color) {
    var value = cfg.price[color];
    if (value == null) value = cfg.price.unit;
    value = Number(value);
    return isFinite(value) && value > 0 ? value : 4000;
  }

  function discount() {
    var value = Number(cfg.price.pairDiscount);
    if (!isFinite(value) || value < 0) {
      var fallbackPair = Number(cfg.price.pair);
      var fallbackUnit = Number(cfg.price.unit) || 4000;
      value = isFinite(fallbackPair) ? Math.max(0, fallbackUnit * 2 - fallbackPair) : 1000;
    }
    return value;
  }

  function pairPrice(color) {
    return Math.max(0, unitPrice(color) * 2 - discount());
  }

  function maxQty() {
    return Math.max(1, parseInt(cfg.price.maxQty, 10) || 10);
  }

  /* Stock is only known when the site is served by server.py. */
  function available(color) {
    var stock = cfg.stock && cfg.stock[color];
    if (!stock || stock.available == null) return null;
    return Math.max(0, Number(stock.available) || 0);
  }

  function active(color) {
    var stock = cfg.stock && cfg.stock[color];
    return !stock || stock.active !== false;
  }

  function maxFor(color) {
    var max = maxQty();
    var avail = available(color);
    if (avail != null) max = Math.min(max, avail);
    if (!active(color)) max = 0;
    return Math.max(0, max);
  }

  function soldOut(color) {
    return maxFor(color) === 0;
  }

  function clampQty(qty, color) {
    qty = parseInt(qty, 10);
    if (!isFinite(qty) || qty < 0) return 0;
    return Math.min(qty, maxFor(color));
  }

  function lineTotal(qty, color) {
    qty = clampQty(qty, color);
    return Math.floor(qty / 2) * pairPrice(color) + (qty % 2) * unitPrice(color);
  }

  function lineSaving(qty, color) {
    qty = clampQty(qty, color);
    return qty * unitPrice(color) - lineTotal(qty, color);
  }

  /* cart = { noir: 2, blanc: 1 } */
  function compute(cart, deliveryFee) {
    cart = cart || {};
    var lines = [];
    var productsTotal = 0;
    var savings = 0;

    ["noir", "blanc"].forEach(function (color) {
      var qty = clampQty(cart[color] || 0, color);
      if (!qty) return;
      var unit = unitPrice(color);
      var total = lineTotal(qty, color);
      lines.push({ color: color, qty: qty, total: total, saving: qty * unit - total });
      productsTotal += total;
      savings += qty * unit - total;
    });

    // Optional pooled discount across colours (disabled by default).
    if (cfg.mixedDiscount) {
      var totalQty = lines.reduce(function (n, l) { return n + l.qty; }, 0);
      var pooled = productsTotal - Math.floor(totalQty / 2) * discount();
      if (totalQty > 1 && pooled < productsTotal && pooled >= 0) {
        savings += productsTotal - pooled;
        productsTotal = pooled;
      }
    }

    var fee = Math.max(0, Number(deliveryFee) || 0);
    return {
      lines: lines,
      count: lines.reduce(function (n, l) { return n + l.qty; }, 0),
      productsTotal: productsTotal,
      savings: savings,
      delivery: fee,
      total: productsTotal + fee
    };
  }

  var api = {
    unitPrice: unitPrice,
    pairPrice: pairPrice,
    discount: discount,
    maxQty: maxQty,
    maxFor: maxFor,
    available: available,
    active: active,
    soldOut: soldOut,
    clampQty: clampQty,
    lineTotal: lineTotal,
    lineSaving: lineSaving,
    compute: compute
  };

  // Backwards-compatible aliases (older pages read P.UNIT / P.PAIR / P.MAX).
  Object.defineProperty(api, "UNIT", { get: function () { return Math.min(unitPrice("noir"), unitPrice("blanc")); } });
  Object.defineProperty(api, "PAIR", { get: function () { return pairPrice("noir"); } });
  Object.defineProperty(api, "MAX", { get: function () { return maxQty(); } });

  window.ROVA_PRICING = api;
})();
