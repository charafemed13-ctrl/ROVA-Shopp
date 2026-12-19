/* ROVA — product page. */
(function () {
  "use strict";

  var P = window.ROVA_PRICING;
  var R = window.ROVA;

  var PRODUCTS = {
    noir: {
      image: "images/noir.jpg",
      tag: "NOIR",
      nameKey: "noir.name",
      familyKey: "noir.family",
      descKey: "noir.desc",
      notesKey: "noir.notes",
      alt: "ROVA Noir"
    },
    blanc: {
      image: "images/blanc.jpg",
      tag: "BLANC",
      nameKey: "blanc.name",
      familyKey: "blanc.family",
      descKey: "blanc.desc",
      notesKey: "blanc.notes",
      alt: "ROVA Blanc"
    }
  };

  var state = { color: "noir", qty: 1 };

  var el = {
    image: document.getElementById("shop-image"),
    tag: document.getElementById("gallery-tag"),
    name: document.getElementById("detail-name"),
    family: document.getElementById("detail-family"),
    desc: document.getElementById("detail-desc"),
    notes: document.getElementById("detail-notes"),
    price: document.getElementById("shop-price"),
    sub: document.getElementById("shop-sub"),
    save: document.getElementById("shop-save"),
    saveText: document.getElementById("shop-save-text"),
    qty: document.getElementById("qty"),
    order: document.getElementById("shop-order"),
    add: document.getElementById("shop-add"),
    stock: document.getElementById("shop-stock"),
    hint: document.getElementById("shop-price-hint")
  };

  if (!el.image) return;

  function readUrl() {
    var params = new URLSearchParams(location.search);
    var c = (params.get("color") || "").toLowerCase();
    if (!PRODUCTS[c]) {
      c = location.hash.replace("#", "").toLowerCase();
    }
    if (PRODUCTS[c]) state.color = c;
    var q = parseInt(params.get("qty"), 10);
    if (q >= 1) state.qty = Math.min(P.maxFor(state.color), q);
  }

  function render() {
    var p = PRODUCTS[state.color];
    var lang = R.getLang();
    var max = P.maxFor(state.color);
    var soldOut = max === 0;

    if (soldOut) state.qty = 0;
    else if (state.qty < 1) state.qty = 1;
    else state.qty = Math.min(state.qty, max);

    el.image.src = p.image;
    el.image.alt = p.alt;
    el.tag.textContent = p.tag;
    el.name.textContent = R.t(p.nameKey, lang);
    el.family.textContent = R.t(p.familyKey, lang);
    el.desc.textContent = R.t(p.descKey, lang);
    el.notes.textContent = R.t(p.notesKey, lang);

    var total = state.qty > 0 ? P.lineTotal(state.qty, state.color) : P.unitPrice(state.color);
    var saving = state.qty > 0 ? P.lineSaving(state.qty, state.color) : 0;

    el.price.textContent = R.money(total);
    el.qty.value = state.qty;

    if (state.qty <= 1) {
      el.sub.textContent = R.t("common.perBottle", lang);
    } else {
      el.sub.textContent = state.qty + " × " + R.money(P.unitPrice(state.color));
    }

    if (saving > 0) {
      el.save.hidden = false;
      el.saveText.textContent = R.t("common.save", lang) + " " + R.money(saving);
    } else {
      el.save.hidden = true;
    }

    if (el.stock) {
      var avail = P.available(state.color);
      if (avail == null) {
        el.stock.hidden = true;
      } else if (avail === 0) {
        el.stock.hidden = false;
        el.stock.className = "shop-stock is-out";
        el.stock.textContent = lang === "fr" ? "Rupture de stock — bientôt de retour" : "نفد المخزون — سيعود قريباً";
      } else if (avail <= 5) {
        el.stock.hidden = false;
        el.stock.className = "shop-stock is-low";
        el.stock.textContent = lang === "fr" ? "Plus que " + avail + " en stock" : "متبقي " + avail + " فقط في المخزون";
      } else {
        el.stock.hidden = false;
        el.stock.className = "shop-stock";
        el.stock.textContent = lang === "fr" ? "En stock — expédition 24–72 h" : "متوفر — يُشحن خلال 24–72 ساعة";
      }
    }

    if (el.hint) {
      el.hint.textContent = lang === "fr"
        ? "1 flacon = " + R.money(P.unitPrice(state.color)) + " · 2 flacons = " + R.money(P.pairPrice(state.color))
        : "1 زجاجة = " + R.money(P.unitPrice(state.color)) + " · زجاجتان بنفس اللون = " + R.money(P.pairPrice(state.color));
    }

    [el.add, el.order].forEach(function (button) {
      if (!button) return;
      button.disabled = soldOut;
      button.setAttribute("aria-disabled", soldOut ? "true" : "false");
    });

    document.querySelectorAll("[data-color]").forEach(function (b) {
      var on = b.getAttribute("data-color") === state.color;
      b.classList.toggle("is-active", on);
      b.setAttribute("aria-checked", on ? "true" : "false");
    });
    document.querySelectorAll("[data-thumb]").forEach(function (b) {
      b.classList.toggle("is-active", b.getAttribute("data-thumb") === state.color);
    });
  }

  function choose(color) {
    if (!PRODUCTS[color]) return;
    state.color = color;
    var max = P.maxFor(color);
    state.qty = max === 0 ? 0 : Math.max(1, Math.min(state.qty || 1, max));
    render();
  }

  function changeQty(delta) {
    var max = P.maxFor(state.color);
    if (max === 0) return;
    state.qty = Math.max(1, Math.min(max, (state.qty || 1) + delta));
    render();
  }

  document.querySelectorAll("[data-color], [data-thumb]").forEach(function (b) {
    b.addEventListener("click", function () {
      choose(b.getAttribute("data-color") || b.getAttribute("data-thumb"));
    });
  });

  document.querySelectorAll("[data-qty]").forEach(function (b) {
    b.addEventListener("click", function () {
      changeQty(parseInt(b.getAttribute("data-qty"), 10));
    });
  });

  if (el.add) {
    el.add.addEventListener("click", function () {
      if (P.soldOut(state.color)) {
        R.toast(R.getLang() === "fr" ? "Produit en rupture de stock." : "نفد المخزون حالياً.");
        return;
      }
      R.addToCart(state.color, state.qty);
      R.toast(R.t("cta.add") + " ✓");
    });
  }

  if (el.order) {
    el.order.addEventListener("click", function () {
      if (P.soldOut(state.color)) {
        R.toast(R.getLang() === "fr" ? "Produit en rupture de stock." : "نفد المخزون حالياً.");
        return;
      }
      R.addToCart(state.color, state.qty);
      location.href = "order.html";
    });
  }

  document.addEventListener("rova:lang", render);
  document.addEventListener("rova:cart", render);
  document.addEventListener("rova:config", render);

  readUrl();
  render();
})();
