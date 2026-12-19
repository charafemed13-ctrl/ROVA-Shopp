/* ROVA — order confirmation page. */
(function () {
  "use strict";

  var R = window.ROVA;
  var order = R.getLastOrder();

  var card = document.getElementById("success-card");
  var empty = document.getElementById("success-empty");
  var refEl = document.getElementById("success-ref");
  var details = document.getElementById("success-details");
  var wa = document.getElementById("success-wa");
  var printBtn = document.getElementById("success-print");
  var copyBtn = document.getElementById("success-copy");

  if (!order) {
    if (card) card.hidden = true;
    if (empty) empty.hidden = false;
    return;
  }

  // The order is placed: empty the cart for the next visit.
  try { R.setCart({ noir: 0, blanc: 0 }); } catch (e) {}

  function row(label, value) {
    if (!value) return "";
    return "<div><dt>" + R.escapeHtml(label) + "</dt><dd>" + R.escapeHtml(value) + "</dd></div>";
  }

  function render() {
    var lang = R.getLang();
    refEl.textContent = order.ref;

    var items = (order.lines || []).map(function (l) {
      var name = l.color === "noir" ? "ROVA Noir" : "ROVA Blanc";
      return name + " × " + l.qty + " — " + R.money(l.total);
    }).join(" · ");

    details.innerHTML =
      '<dl class="detail-list">' +
        row(R.t("form.name", lang), order.name) +
        row(R.t("form.phone", lang), order.phone) +
        row(R.t("form.email", lang), order.email) +
        row(R.t("form.wilaya", lang), order.wilayaLabel) +
        row(R.t("form.commune", lang), order.commune) +
        row(R.t("form.delivery", lang), order.deliveryType === "desk"
          ? R.t("form.deliveryDesk", lang) : R.t("form.deliveryHome", lang)) +
        row(R.t("form.address", lang), order.address) +
        row(R.t("summary.products", lang), items) +
        row(R.t("summary.delivery", lang), order.delivery ? R.money(order.delivery) : R.t("common.free", lang)) +
        row(R.t("summary.total", lang), R.money(order.total)) +
      "</dl>";

    wa.href = R.whatsappLink(R.orderText(order));
  }

  wa.addEventListener("click", function (e) {
    // keep href in sync if the language changed after render
    wa.href = R.whatsappLink(R.orderText(order));
  });

  printBtn.addEventListener("click", function () { window.print(); });

  copyBtn.addEventListener("click", function () {
    var text = R.orderText(order);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        R.toast(R.t("success.copied"));
      }).catch(function () {
        R.toast(R.t("err.generic"));
      });
    } else {
      R.toast(R.t("err.generic"));
    }
  });

  document.addEventListener("rova:lang", render);
  render();
})();
