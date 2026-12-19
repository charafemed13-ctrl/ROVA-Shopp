/* ROVA — tiny dependency-free SVG charts for the admin dashboard. */
(function () {
  "use strict";

  var NS = "http://www.w3.org/2000/svg";

  function node(name, attrs) {
    var el = document.createElementNS(NS, name);
    Object.keys(attrs || {}).forEach(function (key) {
      el.setAttribute(key, attrs[key]);
    });
    return el;
  }

  function shortNumber(value) {
    var n = Number(value) || 0;
    if (n >= 1000000) return (n / 1000000).toFixed(1).replace(/\.0$/, "") + "M";
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(Math.round(n));
  }

  function bars(container, series, opts) {
    opts = opts || {};
    container.innerHTML = "";
    if (!series || !series.length) {
      container.innerHTML = '<p class="empty small">لا توجد بيانات بعد.</p>';
      return;
    }

    var W = 680;
    var H = opts.height || 250;
    var pad = { top: 18, right: 12, bottom: 36, left: 54 };
    var plotW = W - pad.left - pad.right;
    var plotH = H - pad.top - pad.bottom;
    var max = Math.max.apply(null, series.map(function (d) { return Number(d.value) || 0; }));
    max = max > 0 ? max : 1;

    var svg = node("svg", {
      viewBox: "0 0 " + W + " " + H,
      role: "img",
      "aria-label": opts.label || "مخطط"
    });

    // Horizontal grid + value labels
    for (var g = 0; g <= 4; g += 1) {
      var y = pad.top + (plotH / 4) * g;
      svg.appendChild(node("line", {
        x1: pad.left, x2: W - pad.right, y1: y, y2: y,
        stroke: "#e3ddd2", "stroke-width": 1,
        "stroke-dasharray": g === 4 ? "0" : "3 4"
      }));
      var label = node("text", {
        x: pad.left - 8, y: y + 4, "text-anchor": "end",
        "font-size": 10, fill: "#8a8478", "font-family": "Inter, sans-serif"
      });
      label.textContent = shortNumber(max - (max / 4) * g);
      svg.appendChild(label);
    }

    var slot = plotW / series.length;
    var barW = Math.min(38, slot * 0.58);
    var showEvery = series.length > 10 ? Math.ceil(series.length / 8) : 1;

    series.forEach(function (d, i) {
      var value = Math.max(0, Number(d.value) || 0);
      var h = (value / max) * plotH;
      var x = pad.left + slot * i + (slot - barW) / 2;
      var y = pad.top + plotH - h;

      var bar = node("rect", {
        x: x, y: y, width: barW, height: Math.max(h, value > 0 ? 2 : 0),
        rx: 4,
        fill: opts.color || "#7f6334",
        opacity: d.highlight === false ? 0.45 : 0.92
      });
      var title = node("title");
      title.textContent = (d.label || "") + " — " + shortNumber(value) + (opts.unit || "");
      bar.appendChild(title);
      svg.appendChild(bar);

      if (value > 0 && series.length <= 14) {
        var v = node("text", {
          x: x + barW / 2, y: y - 6, "text-anchor": "middle",
          "font-size": 9.5, fill: "#6f6a61", "font-family": "Inter, sans-serif"
        });
        v.textContent = shortNumber(value);
        svg.appendChild(v);
      }

      if (i % showEvery === 0) {
        var t = node("text", {
          x: x + barW / 2, y: H - 14, "text-anchor": "middle",
          "font-size": 9.5, fill: "#8a8478", "font-family": "Inter, sans-serif"
        });
        t.textContent = d.label || "";
        svg.appendChild(t);
      }
    });

    container.appendChild(svg);
  }

  function donut(container, parts, opts) {
    opts = opts || {};
    container.innerHTML = "";
    var total = parts.reduce(function (n, p) { return n + (Number(p.value) || 0); }, 0);
    if (!total) {
      container.innerHTML = '<p class="empty small">لا توجد مبيعات بعد.</p>';
      return;
    }

    var size = 190;
    var stroke = 26;
    var radius = (size - stroke) / 2;
    var circ = 2 * Math.PI * radius;
    var svg = node("svg", {
      viewBox: "0 0 " + size + " " + size,
      role: "img",
      "aria-label": opts.label || "توزيع المبيعات",
      style: "max-width:" + size + "px;margin:0 auto"
    });

    svg.appendChild(node("circle", {
      cx: size / 2, cy: size / 2, r: radius,
      fill: "none", stroke: "#efeae1", "stroke-width": stroke
    }));

    var offset = 0;
    parts.forEach(function (part) {
      var value = Math.max(0, Number(part.value) || 0);
      if (!value) return;
      var length = (value / total) * circ;
      var arc = node("circle", {
        cx: size / 2, cy: size / 2, r: radius,
        fill: "none",
        stroke: part.color || "#7f6334",
        "stroke-width": stroke,
        "stroke-dasharray": length + " " + (circ - length),
        "stroke-dashoffset": -offset,
        transform: "rotate(-90 " + size / 2 + " " + size / 2 + ")",
        "stroke-linecap": "butt"
      });
      var title = node("title");
      title.textContent = (part.label || "") + " — " + value;
      arc.appendChild(title);
      svg.appendChild(arc);
      offset += length;
    });

    var main = node("text", {
      x: size / 2, y: size / 2 - 2, "text-anchor": "middle",
      "font-size": 24, "font-weight": 700, fill: "#0b0b0c",
      "font-family": "Inter, sans-serif"
    });
    main.textContent = shortNumber(total);
    svg.appendChild(main);

    var caption = node("text", {
      x: size / 2, y: size / 2 + 18, "text-anchor": "middle",
      "font-size": 10, fill: "#8a8478", "font-family": "Tajawal, sans-serif"
    });
    caption.textContent = opts.caption || "وحدة";
    svg.appendChild(caption);

    container.appendChild(svg);
  }

  window.ROVA_CHARTS = { bars: bars, donut: donut, shortNumber: shortNumber };
})();
