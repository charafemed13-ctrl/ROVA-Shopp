/* ROVA — delivery fees table. */
(function () {
  "use strict";

  var R = window.ROVA;
  var body = document.getElementById("fee-body");
  var search = document.getElementById("wilaya-search");
  if (!body) return;

  function render() {
    var lang = R.getLang();
    var q = (search.value || "").trim().toLowerCase();
    var rows = "";

    R.wilayas().forEach(function (w) {
      var label = w.code + " — " + (lang === "fr" ? w.fr : w.ar);
      var hay = (w.code + " " + w.fr + " " + w.ar).toLowerCase();
      if (q && hay.indexOf(q) === -1) return;
      rows += "<tr>" +
        "<td><span class=\"fee-code\">" + w.code + "</span>" + R.escapeHtml(lang === "fr" ? w.fr : w.ar) + "</td>" +
        "<td>" + R.money(R.deliveryFee(w.code, "home")) + "</td>" +
        "<td>" + R.money(R.deliveryFee(w.code, "desk")) + "</td>" +
      "</tr>";
    });

    if (!rows) {
      rows = '<tr><td colspan="3" class="table-empty">—</td></tr>';
    }
    body.innerHTML = rows;
  }

  search.addEventListener("input", render);
  document.addEventListener("rova:lang", render);
  render();
})();
