/* ROVA — live site content bridge (admin customization).
 * Loads the hero copy, image and brand colours stored in the database and
 * re-applies them whenever the visitor switches between Arabic and French.
 */
(function () {
  "use strict";

  var http = location.protocol === "http:" || location.protocol === "https:";
  if (!http) return;

  var settings = null;

  function lang() {
    return document.documentElement.getAttribute("data-lang") === "fr" ? "fr" : "ar";
  }

  function pick(base) {
    if (!settings) return "";
    var value = settings[base + "_" + lang()];
    if (value == null || value === "") value = settings[base + "_ar"];
    return value || "";
  }

  function setText(id, value) {
    if (!value) return;
    var el = document.getElementById(id);
    if (el) el.textContent = value;
  }

  function isColor(value) {
    return /^#[0-9a-fA-F]{3,8}$/.test(String(value || "").trim());
  }

  function apply() {
    if (!settings) return;

    setText("site-hero-eyebrow", pick("hero_eyebrow"));
    setText("site-hero-title1", pick("hero_title1"));
    setText("site-hero-title2", pick("hero_title2"));
    setText("site-hero-text", pick("hero_text"));

    var image = document.getElementById("site-hero-image");
    if (image && settings.hero_image) {
      image.setAttribute("src", settings.hero_image);
      image.removeAttribute("srcset");
    }

    if (isColor(settings.primary_color)) {
      document.documentElement.style.setProperty("--ink", settings.primary_color);
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", settings.primary_color);
    }
    if (isColor(settings.accent_color)) {
      document.documentElement.style.setProperty("--gold", settings.accent_color);
    }
  }

  document.addEventListener("rova:lang", apply);

  fetch("/api/public/site", { cache: "no-store", headers: { Accept: "application/json" } })
    .then(function (res) { return res.ok ? res.json() : null; })
    .then(function (data) {
      if (!data || !data.settings) return;
      settings = data.settings;
      apply();
    })
    .catch(function () {});
})();
