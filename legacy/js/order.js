/* ROVA — order page: wilaya/commune cascade, live summary, validation, submit. */
(function () {
  "use strict";

  var cfg = window.ROVA_CONFIG;
  var P = window.ROVA_PRICING;
  var R = window.ROVA;

  var form = document.getElementById("order-form");
  if (!form) return;

  var els = {
    wilaya: document.getElementById("wilaya"),
    commune: document.getElementById("commune"),
    name: document.getElementById("name"),
    phone: document.getElementById("phone"),
    email: document.getElementById("email"),
    address: document.getElementById("address"),
    addressField: document.getElementById("address-field"),
    notes: document.getElementById("notes"),
    lines: document.getElementById("summary-lines"),
    products: document.getElementById("sum-products"),
    delivery: document.getElementById("sum-delivery"),
    discountRow: document.getElementById("sum-discount-row"),
    discount: document.getElementById("sum-discount"),
    total: document.getElementById("sum-total"),
    submit: document.getElementById("submit-btn"),
    submitLabel: document.getElementById("submit-label")
  };

  var submitting = false;

  /* ------------------------------------------------------------- wilaya/commune */
  function buildWilayaOptions() {
    var lang = R.getLang();
    var current = els.wilaya.value;
    var html = '<option value="">' + R.escapeHtml(R.t("form.wilaya.ph", lang)) + "</option>";
    R.wilayas().forEach(function (w) {
      var label = w.code + " — " + (lang === "fr" ? w.fr : w.ar);
      html += '<option value="' + w.code + '">' + R.escapeHtml(label) + "</option>";
    });
    els.wilaya.innerHTML = html;
    if (current) els.wilaya.value = current;
  }

  function buildCommuneOptions(code) {
    var lang = R.getLang();
    var w = R.wilayaByCode(code);
    if (!w) {
      els.commune.innerHTML = '<option value="">' + R.escapeHtml(R.t("form.commune.phDisabled", lang)) + "</option>";
      els.commune.disabled = true;
      return;
    }
    var html = '<option value="">' + R.escapeHtml(R.t("form.commune.ph", lang)) + "</option>";
    w.communes.forEach(function (c) {
      var label = lang === "fr" ? c.fr : c.ar;
      html += '<option value="' + R.escapeHtml(c.fr) + '">' + R.escapeHtml(label) + "</option>";
    });
    els.commune.innerHTML = html;
    els.commune.disabled = false;
  }

  function selectedWilaya() {
    return R.wilayaByCode(els.wilaya.value);
  }

  function selectedCommune() {
    var w = selectedWilaya();
    if (!w || !els.commune.value) return null;
    return w.communes.filter(function (c) { return c.fr === els.commune.value; })[0] || null;
  }

  function deliveryType() {
    var checked = form.querySelector('input[name="deliveryType"]:checked');
    return checked ? checked.value : "home";
  }

  /* ---------------------------------------------------------------- delivery fee */
  function currentFee() {
    var w = selectedWilaya();
    if (!w) return null;
    var fee = R.deliveryFee(w.code, deliveryType());
    var free = R.freeDeliveryOver();
    if (free && P.compute(R.getCart(), 0).productsTotal >= free) return 0;
    return fee;
  }

  function updateFeeLabels() {
    var w = selectedWilaya();
    var free = R.freeDeliveryOver();
    var products = P.compute(R.getCart(), 0).productsTotal;
    ["home", "desk"].forEach(function (type) {
      var node = form.querySelector('[data-fee="' + type + '"]');
      if (!node) return;
      if (!w) {
        node.textContent = "—";
      } else if (free && products >= free) {
        node.textContent = R.t("common.free");
      } else {
        node.textContent = R.money(R.deliveryFee(w.code, type));
      }
    });
  }

  function updateAddressVisibility() {
    var home = deliveryType() === "home";
    els.addressField.hidden = !home;
    if (!home) {
      els.address.value = "";
      clearError("address");
    }
  }

  /* -------------------------------------------------------------------- summary */
  function lineHtml(color, qty, total, saving) {
    var lang = R.getLang();
    var name = color === "noir" ? "ROVA Noir" : "ROVA Blanc";
    var img = color === "noir" ? "images/noir.jpg" : "images/blanc.jpg";
    return '<div class="sum-line">' +
        '<img class="sum-img" src="' + img + '" alt="' + name + '" width="60" height="80" loading="lazy">' +
        '<div class="sum-info">' +
          '<strong>' + name + '</strong>' +
          '<span>' + R.money(P.unitPrice(color)) + " · " + R.t("common.perBottle", lang) + '</span>' +
          (saving > 0 ? '<em class="sum-save">' + R.t("common.save", lang) + " " + R.money(saving) + '</em>' : "") +
        '</div>' +
        '<div class="qty qty--sm">' +
          '<button type="button" data-step="-1" data-line="' + color + '" aria-label="−">−</button>' +
          '<span aria-live="polite">' + qty + '</span>' +
          '<button type="button" data-step="1" data-line="' + color + '" aria-label="+">+</button>' +
        '</div>' +
        '<div class="sum-line-total">' + R.money(total) + '</div>' +
      '</div>';
  }

  function renderSummary() {
    var cart = R.getCart();
    var fee = currentFee();
    var calc = P.compute(cart, fee == null ? 0 : fee);

    if (!calc.lines.length) {
      els.lines.innerHTML =
        '<div class="summary-empty">' +
          '<p>' + R.escapeHtml(R.t("summary.empty")) + '</p>' +
          '<a class="link-arrow" href="shop.html">' + R.escapeHtml(R.t("nav.shop")) + '</a>' +
        '</div>';
    } else {
      els.lines.innerHTML = calc.lines.map(function (l) {
        return lineHtml(l.color, l.qty, l.total, l.saving);
      }).join("");
    }

    els.products.textContent = R.money(calc.productsTotal);

    if (fee == null) {
      els.delivery.textContent = R.t("summary.chooseWilaya");
      els.delivery.classList.add("is-muted");
    } else if (fee === 0) {
      els.delivery.textContent = R.t("common.free");
      els.delivery.classList.remove("is-muted");
    } else {
      els.delivery.textContent = R.money(fee);
      els.delivery.classList.remove("is-muted");
    }

    if (calc.savings > 0) {
      els.discountRow.hidden = false;
      els.discount.textContent = "− " + R.money(calc.savings);
    } else {
      els.discountRow.hidden = true;
    }

    els.total.textContent = R.money(calc.total);
    els.submit.disabled = calc.lines.length === 0;

    updateFeeLabels();
  }

  /* --------------------------------------------------------------------- errors */
  var ERROR_IDS = {
    name: "err-name",
    wilaya: "err-wilaya",
    commune: "err-commune",
    phone: "err-phone",
    email: "err-email",
    address: "err-address"
  };

  function setError(name, key) {
    var field = form.querySelector('[data-field="' + name + '"]');
    if (!field) return;
    field.classList.add("is-invalid");
    var control = field.querySelector("input, select, textarea");
    if (control) control.setAttribute("aria-invalid", "true");
    var err = document.getElementById(ERROR_IDS[name]);
    if (err) err.textContent = R.t(key);
  }

  function clearError(name) {
    var field = form.querySelector('[data-field="' + name + '"]');
    if (!field) return;
    field.classList.remove("is-invalid");
    var control = field.querySelector("input, select, textarea");
    if (control) control.removeAttribute("aria-invalid");
    var err = document.getElementById(ERROR_IDS[name]);
    if (err) err.textContent = "";
  }

  function clearAllErrors() {
    Object.keys(ERROR_IDS).forEach(clearError);
  }

  function validate() {
    clearAllErrors();
    var first = null;

    function fail(name, key) {
      setError(name, key);
      if (!first) first = name;
    }

    var name = els.name.value.trim();
    if (!name) fail("name", "err.name.required");
    else if (name.length < 3 || /\d/.test(name)) fail("name", "err.name.short");

    if (!els.wilaya.value) fail("wilaya", "err.wilaya");
    else if (!selectedCommune()) fail("commune", "err.commune");

    if (!R.validPhone(els.phone.value)) fail("phone", "err.phone");
    if (!R.validEmail(els.email.value)) fail("email", "err.email");

    if (deliveryType() === "home" && els.address.value.trim().length < 5) {
      fail("address", "err.address");
    }

    if (P.compute(R.getCart(), 0).lines.length === 0) {
      R.toast(R.t("err.qty"));
      return false;
    }

    if (first) {
      var field = form.querySelector('[data-field="' + first + '"]');
      var control = field && field.querySelector("input, select, textarea");
      if (control) {
        control.focus({ preventScroll: false });
        control.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return false;
    }
    return true;
  }

  /* --------------------------------------------------------------------- submit */
  function buildOrder() {
    var lang = R.getLang();
    var w = selectedWilaya();
    var c = selectedCommune();
    var fee = currentFee();
    var calc = P.compute(R.getCart(), fee == null ? 0 : fee);
    var type = deliveryType();

    return {
      ref: R.orderRef(),
      date: new Date().toISOString(),
      name: els.name.value.trim(),
      phone: R.canonicalPhone(els.phone.value),
      email: els.email.value.trim(),
      wilayaCode: w ? w.code : "",
      wilayaName: w ? w.fr : "",
      wilayaNameAr: w ? w.ar : "",
      wilayaLabel: w ? R.wilayaLabel(w, lang) : "",
      commune: c ? (lang === "fr" ? c.fr : c.ar) : "",
      communeFr: c ? c.fr : "",
      deliveryType: type,
      address: type === "home" ? els.address.value.trim() : "",
      notes: els.notes.value.trim(),
      lines: calc.lines,
      productsTotal: calc.productsTotal,
      savings: calc.savings,
      delivery: calc.delivery,
      total: calc.total,
      status: "new",
      lang: lang
    };
  }

  function setSending(on) {
    submitting = on;
    els.submit.disabled = on;
    els.submitLabel.textContent = on ? R.t("form.sending") : R.t("form.submit");
    els.submit.classList.toggle("is-loading", on);
  }

  function finish(order) {
    var text = R.orderText(order);
    var wa = R.whatsappLink(text);
    try { window.open(wa, "_blank", "noopener"); } catch (e) {}
    setTimeout(function () { location.href = "success.html"; }, 300);
  }

  /* ------------------------------------------------------------- central orders */
  // Flat payload: easy to read in the Formspree e-mail and in a CSV export.
  function endpointPayload(order) {
    var typeLabel = order.deliveryType === "desk" ? "Bureau / مكتب" : "Domicile / منزل";
    var items = (order.lines || []).map(function (l) {
      return (l.color === "noir" ? "ROVA Noir" : "ROVA Blanc") +
        " × " + l.qty + " = " + R.money(l.total);
    }).join(" | ");
    return {
      _subject: "ROVA — " + order.ref + " — " + order.name + " — " + R.money(order.total),
      ref: order.ref,
      date: order.date,
      name: order.name,
      phone: order.phone,
      email: order.email,
      wilaya: order.wilayaLabel,
      commune: order.commune,
      delivery_type: typeLabel,
      address: order.address || "—",
      items: items,
      products_total: order.productsTotal,
      delivery_fee: order.delivery,
      total: order.total,
      notes: order.notes || "—",
      lang: order.lang
    };
  }

  function sendOrder(order) {
    var controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    var timer = controller ? setTimeout(function () { controller.abort(); }, 12000) : null;
    return fetch(cfg.orderEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify(endpointPayload(order)),
      signal: controller ? controller.signal : undefined
    }).then(function (res) {
      if (timer) clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      return res;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  function fallback(order) {
    if (!cfg.orderEndpoint || typeof fetch === "undefined") {
      finish(order);
      return;
    }
    sendOrder(order).then(function () {
      R.updateOrder(order.ref, { status: "sent", syncedAt: new Date().toISOString() });
      location.href = "success.html";
    }).catch(function () {
      // The order is already stored locally: never block the customer.
      R.updateOrder(order.ref, { status: "new", syncError: true });
      setSending(false);
      R.toast(R.t("err.send"));
      finish(order);
    });
  }

  form.addEventListener("submit", function (e) {
    e.preventDefault();
    if (submitting) return;
    if (!validate()) return;

    var order = buildOrder();

    /* Live server: the database is the source of truth. Stock is reserved
     * atomically and prices are recomputed server-side. A rejected stock
     * check must NOT fall back to Formspree (that would oversell). */
    if (window.ROVA_API && window.ROVA_API.enabled) {
      var cart = R.getCart();
      setSending(true);
      window.ROVA_API.createOrder({
        name: order.name,
        email: order.email,
        phone: order.phone,
        wilayaCode: order.wilayaCode,
        communeFr: order.communeFr,
        deliveryType: order.deliveryType,
        address: order.address,
        notes: order.notes,
        items: { noir: cart.noir, blanc: cart.blanc },
        lang: order.lang
      }).then(function (serverOrder) {
        R.saveOrder(serverOrder);
        location.href = "success.html";
      }).catch(function (err) {
        setSending(false);
        if (err && err.status === 409) {
          var available = err.data && err.data.available != null ? err.data.available : 0;
          var lang = R.getLang();
          R.toast(lang === "fr"
            ? "Stock insuffisant — disponible : " + available
            : "الكمية غير متوفرة — المتاح: " + available);
          if (window.ROVA_API.refresh) {
            window.ROVA_API.refresh().then(renderSummary);
          } else {
            renderSummary();
          }
          return;
        }
        if (err && err.status === 422) {
          R.toast(R.t("err.send"));
          return;
        }
        // Network or server failure: preserve the order through the fallback.
        R.saveOrder(order);
        fallback(order);
      });
      return;
    }

    R.saveOrder(order);
    fallback(order);
  });

  /* -------------------------------------------------------------------- events */
  els.wilaya.addEventListener("change", function () {
    clearError("wilaya");
    clearError("commune");
    buildCommuneOptions(els.wilaya.value);
    renderSummary();
  });

  els.commune.addEventListener("change", function () {
    clearError("commune");
    renderSummary();
  });

  form.querySelectorAll('input[name="deliveryType"]').forEach(function (input) {
    input.addEventListener("change", function () {
      updateAddressVisibility();
      renderSummary();
    });
  });

  els.name.addEventListener("input", function () { clearError("name"); });
  els.phone.addEventListener("input", function () { clearError("phone"); });
  els.email.addEventListener("input", function () { clearError("email"); });
  els.address.addEventListener("input", function () { clearError("address"); });

  els.lines.addEventListener("click", function (e) {
    var btn = e.target.closest("[data-step]");
    if (!btn) return;
    var color = btn.getAttribute("data-line");
    var delta = parseInt(btn.getAttribute("data-step"), 10);
    var cart = R.getCart();
    cart[color] = Math.max(0, Math.min(P.maxFor(color), (cart[color] || 0) + delta));
    R.setCart(cart);
    renderSummary();
  });

  document.addEventListener("rova:lang", function () {
    buildWilayaOptions();
    if (els.wilaya.value) {
      var keep = els.commune.value;
      buildCommuneOptions(els.wilaya.value);
      if (keep) els.commune.value = keep;
    }
    renderSummary();
  });

  document.addEventListener("rova:cart", renderSummary);

  /* Stock and prices arrive asynchronously from the database. Re-clamp the
   * cart and refresh the summary as soon as the live configuration lands. */
  function ensureCartHasSomething() {
    var cart = R.getCart();
    if (cart.noir || cart.blanc) return;
    if (!P.soldOut("noir")) {
      R.setCart({ noir: 1, blanc: 0 });
    } else if (!P.soldOut("blanc")) {
      R.setCart({ noir: 0, blanc: 1 });
    }
  }

  function requestedColor() {
    var color = (new URLSearchParams(location.search).get("color") || "").toLowerCase();
    return color === "noir" || color === "blanc" ? color : "";
  }

  function fillEmptyCart() {
    var cart = R.getCart();
    var color = requestedColor();
    if (!cart.noir && !cart.blanc && color && !P.soldOut(color)) {
      R.setCart({ noir: color === "noir" ? 1 : 0, blanc: color === "blanc" ? 1 : 0 });
      return;
    }
    ensureCartHasSomething();
  }

  document.addEventListener("rova:config", function () {
    fillEmptyCart();
    renderSummary();
  });

  /* ---------------------------------------------------------------------- init */
  fillEmptyCart();

  buildWilayaOptions();
  els.commune.disabled = true;
  updateAddressVisibility();
  renderSummary();
})();
