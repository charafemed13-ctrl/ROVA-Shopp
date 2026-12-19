/* ==========================================================================
   ROVA SHOP — storefront application
   Dependency-free history API SPA. All markup is generated here so the
   public HTML shell stays static and cacheable.
   ========================================================================== */
(function () {
  "use strict";

  var CART_KEY = "rova.cart.v1";
  var WISH_KEY = "rova.wishlist.v1";
  var CHECKOUT_KEY = "rova.checkout.v1";
  var ORDERS_KEY = "rova.orders.v1";
  var REDUCED = window.matchMedia("(prefers-reduced-motion: reduce)");

  var state = {
    catalog: null,
    delivery: null,
    settings: {},
    cart: readJSON(CART_KEY, []),
    wishlist: readJSON(WISH_KEY, []),
    pdp: null,
    quick: null,
    lightbox: null,
    checkout: null,
    searchIndex: [],
    lastOrder: null,
    loading: true
  };

  /* -----------------------------------------------------------------------
     Small utilities
     ----------------------------------------------------------------------- */

  function $(selector, root) {
    return (root || document).querySelector(selector);
  }

  function $$(selector, root) {
    return Array.prototype.slice.call((root || document).querySelectorAll(selector));
  }

  function esc(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function attr(value) {
    return esc(value).replace(/`/g, "&#96;");
  }

  function money(value) {
    var n = Math.round(Number(value) || 0);
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " DA";
  }

  function num(value) {
    var n = Number(value);
    return isFinite(n) ? n : 0;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writeJSON(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      /* storage can be unavailable in private mode */
    }
  }

  function uid(prefix) {
    var random = "";
    if (window.crypto && window.crypto.getRandomValues) {
      var bytes = new Uint8Array(10);
      window.crypto.getRandomValues(bytes);
      random = Array.prototype.map.call(bytes, function (b) {
        return ("0" + b.toString(16)).slice(-2);
      }).join("");
    } else {
      random = Math.random().toString(16).slice(2) + Date.now().toString(16);
    }
    return (prefix || "rv") + "-" + random;
  }

  function slug(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
  }

  function formatDate(value) {
    if (!value) return "";
    var date = new Date(String(value).replace(" ", "T"));
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }) +
      " · " + date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  function formatDay(value) {
    if (!value) return "";
    var date = new Date(String(value).replace(" ", "T"));
    if (isNaN(date.getTime())) return String(value);
    return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  }

  function digits(value) {
    return String(value || "").replace(/\D/g, "");
  }

  function normPhone(value) {
    var d = digits(value);
    if (d.indexOf("213") === 0 && d.length === 12) d = "0" + d.slice(3);
    return d;
  }

  function svg(name) {
    var icons = {
      arrow: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15"></path><path d="M13 6l6 6-6 6"></path></svg>',
      back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H5"></path><path d="M11 6l-6 6 6 6"></path></svg>',
      heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7.5-4.6-7.5-9.6A4.4 4.4 0 0 1 12 7.4a4.4 4.4 0 0 1 7.5 3C19.5 15.4 12 20 12 20z"></path></svg>',
      bag: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8h12l1 12H5L6 8z"></path><path d="M9 8V6a3 3 0 0 1 6 0v2"></path></svg>',
      check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7"></path></svg>',
      lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="1"></rect><path d="M8 10V7a4 4 0 0 1 8 0v3"></path></svg>',
      truck: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h11v11H3z"></path><path d="M14 10h4l3 3v4h-7"></path><circle cx="7" cy="18" r="1.6"></circle><circle cx="18" cy="18" r="1.6"></circle></svg>',
      return: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h11a5 5 0 0 1 0 10H8"></path><path d="M8 5L4 9l4 4"></path></svg>',
      phone: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4l3 4-2 2a12 12 0 0 0 6 6l2-2 4 3-2 3c-7 1-14-6-13-13z"></path></svg>'
    };
    return icons[name] || "";
  }

  function plain(value) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim();
  }

  /* -----------------------------------------------------------------------
     API
     ----------------------------------------------------------------------- */

  function api(path, options) {
    options = options || {};
    var init = {
      method: options.method || "GET",
      credentials: "same-origin",
      headers: {}
    };
    if (options.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(options.body);
    }
    return fetch(path, init).then(function (response) {
      return response.json().catch(function () {
        return { ok: false, error: "server_error" };
      }).then(function (body) {
        if (!response.ok || !body || body.ok === false) {
          var error = new Error((body && body.error) || "request_failed");
          error.code = (body && body.error) || "request_failed";
          error.status = response.status;
          error.payload = body;
          throw error;
        }
        return body;
      });
    });
  }

  function errorMessage(error, fallback) {
    var messages = {
      invalid_name: "Please enter your full name (at least two characters).",
      invalid_phone: "Please enter a valid Algerian mobile number, for example 0550 12 34 56.",
      invalid_email: "Please check the email address, or leave it empty.",
      invalid_wilaya: "Please choose your wilaya.",
      invalid_commune: "Please choose a commune in your wilaya.",
      invalid_delivery: "Please choose a delivery method.",
      invalid_address: "Please enter an address of at least five characters.",
      empty_order: "Your bag is empty.",
      too_many_items: "Your bag contains too many different pieces.",
      max_quantity: "The maximum quantity per size is 10.",
      product_unavailable: "A piece in your bag is no longer available.",
      color_unavailable: "A colour in your bag is no longer available.",
      size_unavailable: "A size in your bag is no longer available.",
      variant_unavailable: "That size and colour are no longer available.",
      out_of_stock: "That size has just sold out. Please choose another size.",
      promo_invalid: "This promotion code is not valid.",
      promo_expired: "This promotion code has expired.",
      promo_not_started: "This promotion code is not active yet.",
      promo_exhausted: "This promotion code has reached its limit.",
      promo_minimum: "Your subtotal does not yet meet this code's minimum.",
      order_not_found: "We could not find an order with that number and phone.",
      delivery_unavailable: "Delivery is not available to this wilaya yet.",
      home_delivery_unavailable: "Home delivery is not available for this commune.",
      desk_delivery_unavailable: "Stop Desk delivery is not available for this commune.",
      too_many_requests: "Too many attempts. Please wait a few minutes and try again.",
      server_error: "Something went wrong on our side. Please try again."
    };
    return messages[(error && error.code) || ""] || (error && error.message) || fallback || "Something went wrong. Please try again.";
  }

  function trackError(error) {
    var code = (error && error.code) || "";
    if (code === "order_not_found") {
      return "No order matches that number and phone. Check both and try again.";
    }
    if (code === "missing_fields") {
      return "Enter your order number and the phone number used at checkout.";
    }
    return errorMessage(error, "We could not look up this order right now.");
  }

  /* -----------------------------------------------------------------------
     Toasts, overlays and body locking
     ----------------------------------------------------------------------- */

  function toast(message, kind) {
    var root = $("#toast-root");
    if (!root) return;
    var node = document.createElement("div");
    node.className = "toast" + (kind === "error" ? " error" : "");
    node.textContent = message;
    root.appendChild(node);
    window.requestAnimationFrame(function () {
      node.classList.add("is-visible");
    });
    window.setTimeout(function () {
      node.classList.remove("is-visible");
      window.setTimeout(function () {
        if (node.parentNode) node.parentNode.removeChild(node);
      }, 420);
    }, 4200);
  }

  function lockBody() {
    var open = $(".drawer-layer.is-open") || $(".overlay.is-open") || $(".bag-layer.is-open") || $(".modal-layer.is-open") || $(".lightbox.is-open");
    document.body.classList.toggle("is-locked", Boolean(open));
  }

  function closeNav() {
    var layer = $("#nav-layer");
    if (!layer) return;
    layer.classList.remove("is-open");
    layer.setAttribute("aria-hidden", "true");
    $("#nav-toggle").setAttribute("aria-expanded", "false");
    lockBody();
  }

  function openNav() {
    var layer = $("#nav-layer");
    if (!layer) return;
    layer.classList.add("is-open");
    layer.setAttribute("aria-hidden", "false");
    $("#nav-toggle").setAttribute("aria-expanded", "true");
    lockBody();
  }

  function openSearch() {
    var overlay = $("#search-overlay");
    if (!overlay) return;
    overlay.classList.add("is-open");
    overlay.setAttribute("aria-hidden", "false");
    renderSearchResults($("#search-input") ? $("#search-input").value : "");
    lockBody();
    window.setTimeout(function () {
      var input = $("#search-input");
      if (input) input.focus();
    }, 80);
  }

  function closeSearch() {
    var overlay = $("#search-overlay");
    if (!overlay) return;
    overlay.classList.remove("is-open");
    overlay.setAttribute("aria-hidden", "true");
    lockBody();
  }

  function openBag() {
    renderBag();
    var layer = $("#bag-root");
    if (!layer) return;
    layer.classList.add("bag-layer", "is-open");
    $("#bag-toggle").setAttribute("aria-expanded", "true");
    lockBody();
    window.setTimeout(function () {
      var close = $("[data-act='close-bag']", layer);
      if (close) close.focus();
    }, 80);
  }

  function closeBag() {
    var layer = $("#bag-root");
    if (!layer) return;
    layer.classList.remove("is-open");
    $("#bag-toggle").setAttribute("aria-expanded", "false");
    lockBody();
  }

  function openModal(html) {
    var root = $("#modal-root");
    if (!root) return;
    root.innerHTML = '<div class="modal-layer" role="dialog" aria-modal="true">' +
      '<button class="scrim" data-act="close-modal" aria-label="Close"></button>' +
      '<div class="modal-card">' + html + "</div></div>";
    var layer = $(".modal-layer", root);
    window.requestAnimationFrame(function () {
      layer.classList.add("is-open");
    });
    lockBody();
  }

  function closeModal() {
    var root = $("#modal-root");
    if (!root) return;
    var layer = $(".modal-layer", root);
    if (!layer) return;
    layer.classList.remove("is-open");
    lockBody();
    window.setTimeout(function () {
      if (!layer.classList.contains("is-open")) root.innerHTML = "";
    }, 420);
  }

  /* -----------------------------------------------------------------------
     Product photo lightbox
     ----------------------------------------------------------------------- */

  var LIGHTBOX_ZOOM_MIN = 1;
  var LIGHTBOX_ZOOM_MAX = 4;
  var LIGHTBOX_ZOOM_STEP = 0.5;
  var LIGHTBOX_DOUBLE_ZOOM = 2.5;

  function lightboxIcon(name) {
    var icons = {
      close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12"></path><path d="M18 6L6 18"></path></svg>',
      prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4l-8 8 8 8"></path></svg>',
      next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4l8 8-8 8"></path></svg>',
      "zoom-in": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5L21 21"></path><path d="M10.5 7.5v6"></path><path d="M7.5 10.5h6"></path></svg>',
      "zoom-out": '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"></circle><path d="M15.5 15.5L21 21"></path><path d="M7.5 10.5h6"></path></svg>',
      reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 2.2 5.6"></path><path d="M4 5v5h5"></path></svg>'
    };
    return icons[name] || "";
  }

  function lightboxImages() {
    return state.lightbox && state.lightbox.images ? state.lightbox.images : [];
  }

  function openLightbox(images, index, name) {
    if (!images || !images.length) return;
    var start = Number(index);
    if (!isFinite(start) || start < 0 || start >= images.length) start = 0;
    var root = $("#lightbox-root");
    if (!root) return;
    state.lightbox = {
      images: images.slice(),
      index: start,
      zoom: 1,
      x: 0,
      y: 0,
      name: name || "",
      trigger: document.activeElement
    };
    renderLightbox();
    root.classList.add("is-open");
    root.setAttribute("aria-hidden", "false");
    lockBody();
    function focusClose() {
      var closeBtn = $(".lightbox-close", root);
      if (closeBtn && root.classList.contains("is-open")) closeBtn.focus();
    }
    window.requestAnimationFrame(focusClose);
    window.setTimeout(focusClose, 80);
  }

  function openProductLightbox(index) {
    if (!state.pdp) return;
    openLightbox(pdpImages(), index, state.pdp.product.name);
  }

  function openQuickLightbox(index) {
    if (!state.quick) return;
    var product = state.quick.product;
    var color = findColor(product, state.quick.colorId);
    openLightbox(colorImages(product, color), index, product.name);
  }

  function closeLightbox(restoreFocus) {
    var root = $("#lightbox-root");
    if (!root) return;
    var lightbox = state.lightbox;
    var wasOpen = root.classList.contains("is-open");
    if (!wasOpen && !lightbox) return;
    root.classList.remove("is-open");
    root.setAttribute("aria-hidden", "true");
    root.innerHTML = "";
    state.lightbox = null;
    lockBody();
    if (wasOpen && restoreFocus !== false) {
      var focusTarget = lightbox && lightbox.trigger;
      if (!focusTarget || focusTarget === document.body || focusTarget === document.documentElement || !document.contains(focusTarget)) {
        focusTarget = $(".pdp-main") || $(".modal-media-btn");
      }
      if (focusTarget && typeof focusTarget.focus === "function") {
        try { focusTarget.focus({ preventScroll: true }); } catch (error) { focusTarget.focus(); }
      }
    }
  }

  function renderLightbox() {
    var root = $("#lightbox-root");
    var lightbox = state.lightbox;
    if (!root || !lightbox) return;
    var multiple = lightbox.images.length > 1;
    var brand = (state.settings.brand_name || "ROVA") + " " + (state.settings.brand_suffix || "SHOP");

    root.innerHTML =
      '<div class="lightbox-top">' +
        '<span class="lightbox-brand">' + esc(brand) + "</span>" +
        '<span class="lightbox-counter" id="lightbox-counter"></span>' +
        '<button class="lightbox-close" type="button" data-act="lightbox-close" aria-label="Close photo viewer">' + lightboxIcon("close") + "</button>" +
      "</div>" +
      '<div class="lightbox-stage" id="lightbox-stage">' +
        '<img id="lightbox-image" alt="" draggable="false">' +
      "</div>" +
      (multiple
        ? '<button class="lightbox-nav prev" type="button" data-act="lightbox-prev" aria-label="Previous photo">' + lightboxIcon("prev") + "</button>" +
          '<button class="lightbox-nav next" type="button" data-act="lightbox-next" aria-label="Next photo">' + lightboxIcon("next") + "</button>"
        : "") +
      '<div class="lightbox-tools" role="group" aria-label="Zoom controls">' +
        '<button type="button" data-act="lightbox-zoom-out" aria-label="Zoom out">' + lightboxIcon("zoom-out") + "</button>" +
        '<span class="lightbox-zoom-label" id="lightbox-zoom-label">100%</span>' +
        '<button type="button" data-act="lightbox-zoom-in" aria-label="Zoom in">' + lightboxIcon("zoom-in") + "</button>" +
        '<button type="button" data-act="lightbox-reset" aria-label="Reset zoom">' + lightboxIcon("reset") + "</button>" +
      "</div>" +
      (multiple
        ? '<div class="lightbox-thumbs" id="lightbox-thumbs">' + lightbox.images.map(function (src, index) {
            return '<button class="lightbox-thumb" type="button" data-act="lightbox-thumb" data-index="' + index + '" aria-label="Show photo ' + (index + 1) + '">' +
              '<img src="' + attr(src) + '" alt="" loading="' + (index === lightbox.index ? "eager" : "lazy") + '">' +
            "</button>";
          }).join("") + "</div>"
        : "");

    var image = $("#lightbox-image");
    if (image) {
      image.addEventListener("load", function () {
        clampLightboxPan();
        applyLightboxTransform();
      });
    }
    paintLightbox();
  }

  function paintLightbox() {
    var lightbox = state.lightbox;
    if (!lightbox) return;
    var image = $("#lightbox-image");
    var counter = $("#lightbox-counter");
    var zoomLabel = $("#lightbox-zoom-label");
    var stage = $("#lightbox-stage");
    var src = lightbox.images[lightbox.index];

    if (image && image.getAttribute("data-index") !== String(lightbox.index)) {
      image.setAttribute("data-index", String(lightbox.index));
      image.setAttribute("src", src);
      image.setAttribute("alt", lightbox.name ? lightbox.name + " — photo " + (lightbox.index + 1) : "Product photo " + (lightbox.index + 1));
    }
    if (counter) counter.textContent = (lightbox.index + 1) + " / " + lightbox.images.length;
    if (zoomLabel) zoomLabel.textContent = Math.round(lightbox.zoom * 100) + "%";
    if (stage) stage.classList.toggle("is-zoomed", lightbox.zoom > 1);
    $$(".lightbox-thumb", $("#lightbox-root")).forEach(function (thumb, index) {
      var active = index === lightbox.index;
      thumb.classList.toggle("is-active", active);
      thumb.setAttribute("aria-pressed", active ? "true" : "false");
    });
    applyLightboxTransform();
  }

  function applyLightboxTransform() {
    var lightbox = state.lightbox;
    var image = $("#lightbox-image");
    if (!lightbox || !image) return;
    image.style.transform = "translate3d(" + lightbox.x + "px," + lightbox.y + "px,0) scale(" + lightbox.zoom + ")";
  }

  function clampLightboxPan() {
    var lightbox = state.lightbox;
    var stage = $("#lightbox-stage");
    var image = $("#lightbox-image");
    if (!lightbox || !stage || !image) return;
    var maxX = Math.max(0, (image.clientWidth * lightbox.zoom - stage.clientWidth) / 2);
    var maxY = Math.max(0, (image.clientHeight * lightbox.zoom - stage.clientHeight) / 2);
    lightbox.x = clamp(lightbox.x, -maxX, maxX);
    lightbox.y = clamp(lightbox.y, -maxY, maxY);
  }

  function setLightboxZoom(value) {
    var lightbox = state.lightbox;
    if (!lightbox) return;
    var next = clamp(value, LIGHTBOX_ZOOM_MIN, LIGHTBOX_ZOOM_MAX);
    if (next <= LIGHTBOX_ZOOM_MIN) {
      lightbox.zoom = 1;
      lightbox.x = 0;
      lightbox.y = 0;
    } else {
      lightbox.zoom = next;
      clampLightboxPan();
    }
    paintLightbox();
  }

  function selectLightboxImage(index) {
    var lightbox = state.lightbox;
    if (!lightbox) return;
    var next = Number(index);
    if (!isFinite(next) || next < 0 || next >= lightbox.images.length) return;
    lightbox.index = next;
    lightbox.zoom = 1;
    lightbox.x = 0;
    lightbox.y = 0;
    paintLightbox();
    if (state.pdp) {
      state.pdp.imageIndex = next;
      paintPdpGallery();
    }
  }

  function stepLightbox(step) {
    var lightbox = state.lightbox;
    if (!lightbox || lightbox.images.length < 2) return;
    var next = (lightbox.index + step + lightbox.images.length) % lightbox.images.length;
    selectLightboxImage(next);
  }

  function bindLightbox() {
    var root = $("#lightbox-root");
    if (!root) return;

    root.addEventListener("click", function (event) {
      if (!state.lightbox) return;
      if (event.target === root || event.target.id === "lightbox-stage") closeLightbox();
    });

    root.addEventListener("wheel", function (event) {
      if (!state.lightbox) return;
      event.preventDefault();
      var delta = event.deltaY < 0 ? LIGHTBOX_ZOOM_STEP : -LIGHTBOX_ZOOM_STEP;
      setLightboxZoom(state.lightbox.zoom + delta);
    }, { passive: false });

    root.addEventListener("dblclick", function (event) {
      if (!state.lightbox) return;
      if (event.target.closest && event.target.closest("[data-act]")) return;
      if (!event.target.closest || !event.target.closest("#lightbox-stage")) return;
      event.preventDefault();
      setLightboxZoom(state.lightbox.zoom > 1 ? LIGHTBOX_ZOOM_MIN : LIGHTBOX_DOUBLE_ZOOM);
    });

    var dragging = null;
    root.addEventListener("pointerdown", function (event) {
      var lightbox = state.lightbox;
      if (!lightbox || lightbox.zoom <= 1) return;
      var stage = event.target.closest ? event.target.closest("#lightbox-stage") : null;
      if (!stage) return;
      dragging = { id: event.pointerId, x: event.clientX, y: event.clientY, ox: lightbox.x, oy: lightbox.y };
      stage.classList.add("is-dragging");
      if (stage.setPointerCapture) {
        try { stage.setPointerCapture(event.pointerId); } catch (error) { /* noop */ }
      }
    });

    root.addEventListener("pointermove", function (event) {
      if (!dragging || event.pointerId !== dragging.id) return;
      var lightbox = state.lightbox;
      if (!lightbox) return;
      lightbox.x = dragging.ox + (event.clientX - dragging.x);
      lightbox.y = dragging.oy + (event.clientY - dragging.y);
      clampLightboxPan();
      applyLightboxTransform();
    });

    function endDrag(event) {
      if (dragging && event.pointerId !== dragging.id) return;
      dragging = null;
      var stage = $("#lightbox-stage");
      if (stage) stage.classList.remove("is-dragging");
    }
    root.addEventListener("pointerup", endDrag);
    root.addEventListener("pointercancel", endDrag);

    var swipe = null;
    root.addEventListener("touchstart", function (event) {
      var lightbox = state.lightbox;
      if (!lightbox || lightbox.zoom > 1 || event.touches.length !== 1) {
        swipe = null;
        return;
      }
      swipe = { x: event.touches[0].clientX, y: event.touches[0].clientY };
    }, { passive: true });

    root.addEventListener("touchend", function (event) {
      if (!swipe) return;
      var touch = event.changedTouches[0];
      var dx = touch.clientX - swipe.x;
      var dy = touch.clientY - swipe.y;
      swipe = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy)) {
        stepLightbox(dx < 0 ? 1 : -1);
      }
    }, { passive: true });
  }

  function closeAllOverlays() {
    closeNav();
    closeSearch();
    closeBag();
    closeModal();
    closeLightbox(false);
  }

  /* -----------------------------------------------------------------------
     Routing
     ----------------------------------------------------------------------- */

  function currentPath() {
    var path = window.location.pathname.replace(/\/+$/, "");
    return path || "/";
  }

  function navigate(path, options) {
    options = options || {};
    if (!path) return;
    if (options.replace) {
      window.history.replaceState({}, "", path);
    } else {
      window.history.pushState({}, "", path);
    }
    closeAllOverlays();
    renderRoute();
    if (!options.keepScroll) {
      window.scrollTo({ top: 0, left: 0, behavior: REDUCED.matches ? "auto" : "smooth" });
    }
  }

  function bindNavigation() {
    document.addEventListener("click", function (event) {
      var anchor = event.target.closest ? event.target.closest("a[href]") : null;
      if (!anchor) return;
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      var href = anchor.getAttribute("href");
      if (!href || href.charAt(0) === "#") return;
      var url;
      try {
        url = new URL(anchor.href, window.location.href);
      } catch (error) {
        return;
      }
      if (url.origin !== window.location.origin) return;
      if (url.pathname.indexOf("/admin") === 0) return;
      if (url.pathname === window.location.pathname && url.search === window.location.search) {
        event.preventDefault();
        closeAllOverlays();
        return;
      }
      event.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    });

    window.addEventListener("popstate", function () {
      closeAllOverlays();
      renderRoute();
    });
  }

  /* -----------------------------------------------------------------------
     Storefront shell: settings, header, newsletter, search chrome
     ----------------------------------------------------------------------- */

  function setText(selector, value) {
    var node = $(selector);
    if (node && value != null && value !== "") node.textContent = value;
  }

  function setHref(selector, value) {
    var node = $(selector);
    if (node && value) node.setAttribute("href", value);
  }

  function applySettings() {
    var settings = state.settings || {};
    var tagline = settings.tagline || "Quiet luxury, made for every day.";
    var phone = settings.phone || "+213 540 60 20 19";
    var email = settings.email || "bonjour@rova.dz";
    var instagram = settings.instagram || "rova.shop";
    var whatsapp = digits(settings.whatsapp || "213540602019");

    setText("#announcement-text", settings.announcement);
    setText("#footer-tagline", tagline);
    setText("#footer-city", settings.city || "Alger, Algérie");
    setText("#footer-hours", settings.support_hours || "Sunday – Thursday, 9:00 – 18:00");
    setText("#footer-return", (settings.return_window || "14 days") + " returns");
    setText("#drawer-phone", phone);
    setText("#drawer-email", email);
    setText("#footer-phone", phone);
    setText("#footer-email", email);
    setHref("#drawer-phone", "tel:" + phone.replace(/[^\d+]/g, ""));
    setHref("#footer-phone", "tel:" + phone.replace(/[^\d+]/g, ""));
    setHref("#drawer-email", "mailto:" + email);
    setHref("#footer-email", "mailto:" + email);
    setHref("#footer-instagram", "https://instagram.com/" + instagram.replace(/^@/, ""));
    setHref("#whatsapp-fab", "https://wa.me/" + (whatsapp || "213540602019"));
    var year = $("#footer-year");
    if (year) year.textContent = String(new Date().getFullYear());
    var footerNote = $(".footer-note");
    if (footerNote && settings.brand_suffix) {
      footerNote.innerHTML = "Timeless pieces designed for modern women.<br>Made with care, delivered across Algeria.";
    }
    if (settings.brand_name) {
      try {
        document.title = "ROVA SHOP — Elegance Is Always in Style";
      } catch (error) {
        /* noop */
      }
    }
  }

  function initHeader() {
    var header = $("#site-header");
    function onScroll() {
      if (header) header.classList.toggle("is-scrolled", window.scrollY > 12);
      updateParallax();
    }
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    var navToggle = $("#nav-toggle");
    if (navToggle) {
      navToggle.addEventListener("click", function () {
        if ($("#nav-layer").classList.contains("is-open")) closeNav();
        else openNav();
      });
    }
    var searchToggle = $("#search-toggle");
    if (searchToggle) searchToggle.addEventListener("click", openSearch);
    var searchClose = $("#search-close");
    if (searchClose) searchClose.addEventListener("click", closeSearch);
    var searchScrim = $("#search-scrim");
    if (searchScrim) searchScrim.addEventListener("click", closeSearch);
    var bagToggle = $("#bag-toggle");
    if (bagToggle) {
      bagToggle.addEventListener("click", function () {
        if ($("#bag-root").classList.contains("is-open")) closeBag();
        else openBag();
      });
    }
    var searchInput = $("#search-input");
    if (searchInput) {
      searchInput.addEventListener("input", function () {
        renderSearchResults(searchInput.value);
      });
    }
    var newsletter = $("#newsletter-form");
    if (newsletter) {
      newsletter.addEventListener("submit", function (event) {
        event.preventDefault();
        var input = $("#newsletter-email");
        var value = input ? input.value.trim() : "";
        if (!/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(value)) {
          toast("Please enter a valid email address.", "error");
          if (input) input.focus();
          return;
        }
        input.value = "";
        toast("Thank you — you are on the list.");
      });
    }
  }

  function bindGlobalEvents() {
    document.addEventListener("click", function (event) {
      var trigger = event.target.closest ? event.target.closest("[data-act]") : null;
      if (!trigger) return;
      var act = trigger.getAttribute("data-act");
      if (!act) return;

      if (act === "close-nav") { event.preventDefault(); closeNav(); return; }
      if (act === "open-nav") { event.preventDefault(); openNav(); return; }
      if (act === "close-search") { event.preventDefault(); closeSearch(); return; }
      if (act === "open-search") { event.preventDefault(); openSearch(); return; }
      if (act === "close-bag") { event.preventDefault(); closeBag(); return; }
      if (act === "open-bag") { event.preventDefault(); openBag(); return; }
      if (act === "close-modal") { event.preventDefault(); closeModal(); return; }
      if (act === "open-lightbox") { event.preventDefault(); openProductLightbox(Number(trigger.getAttribute("data-index")) || 0); return; }
      if (act === "open-quick-lightbox") { event.preventDefault(); openQuickLightbox(Number(trigger.getAttribute("data-index")) || 0); return; }
      if (act === "lightbox-close") { event.preventDefault(); closeLightbox(); return; }
      if (act === "lightbox-prev") { event.preventDefault(); stepLightbox(-1); return; }
      if (act === "lightbox-next") { event.preventDefault(); stepLightbox(1); return; }
      if (act === "lightbox-zoom-in") { event.preventDefault(); setLightboxZoom((state.lightbox ? state.lightbox.zoom : 1) + LIGHTBOX_ZOOM_STEP); return; }
      if (act === "lightbox-zoom-out") { event.preventDefault(); setLightboxZoom((state.lightbox ? state.lightbox.zoom : 1) - LIGHTBOX_ZOOM_STEP); return; }
      if (act === "lightbox-reset") { event.preventDefault(); setLightboxZoom(LIGHTBOX_ZOOM_MIN); return; }
      if (act === "lightbox-thumb") { event.preventDefault(); selectLightboxImage(trigger.getAttribute("data-index")); return; }
      if (act === "wish") { event.preventDefault(); toggleWishlist(trigger.getAttribute("data-product")); return; }
      if (act === "quick") { event.preventDefault(); openQuickView(trigger.getAttribute("data-slug")); return; }
      if (act === "pdp-color") { event.preventDefault(); selectPdpColor(trigger.getAttribute("data-color")); return; }
      if (act === "pdp-size") { event.preventDefault(); selectPdpSize(trigger.getAttribute("data-size")); return; }
      if (act === "pdp-thumb") { event.preventDefault(); selectPdpImage(trigger.getAttribute("data-image")); return; }
      if (act === "pdp-qty") { event.preventDefault(); changePdpQty(Number(trigger.getAttribute("data-step")) || 0); return; }
      if (act === "add-pdp") { event.preventDefault(); addPdpToBag(trigger); return; }
      if (act === "quick-color") { event.preventDefault(); selectQuickColor(trigger.getAttribute("data-color")); return; }
      if (act === "quick-size") { event.preventDefault(); selectQuickSize(trigger.getAttribute("data-size")); return; }
      if (act === "add-quick") { event.preventDefault(); addQuickToBag(trigger); return; }
      if (act === "bag-inc") { event.preventDefault(); changeBagQty(trigger.getAttribute("data-key"), 1); return; }
      if (act === "bag-dec") { event.preventDefault(); changeBagQty(trigger.getAttribute("data-key"), -1); return; }
      if (act === "bag-remove") { event.preventDefault(); removeBagLine(trigger.getAttribute("data-key")); return; }
      if (act === "cart-inc") { event.preventDefault(); changeBagQty(trigger.getAttribute("data-key"), 1); return; }
      if (act === "cart-dec") { event.preventDefault(); changeBagQty(trigger.getAttribute("data-key"), -1); return; }
      if (act === "cart-remove") { event.preventDefault(); removeBagLine(trigger.getAttribute("data-key")); return; }
      if (act === "copy-ref") { event.preventDefault(); copyText(trigger.getAttribute("data-value")); return; }
      if (act === "remove-promo") { event.preventDefault(); clearPromo(); return; }
    });

    document.addEventListener("keydown", function (event) {
      if (state.lightbox) {
        if (event.key === "Escape") { event.preventDefault(); closeLightbox(); return; }
        if (event.key === "ArrowLeft") { event.preventDefault(); stepLightbox(-1); return; }
        if (event.key === "ArrowRight") { event.preventDefault(); stepLightbox(1); return; }
        if (event.key === "+" || event.key === "=") { event.preventDefault(); setLightboxZoom(state.lightbox.zoom + LIGHTBOX_ZOOM_STEP); return; }
        if (event.key === "-" || event.key === "_") { event.preventDefault(); setLightboxZoom(state.lightbox.zoom - LIGHTBOX_ZOOM_STEP); return; }
        if (event.key === "0") { event.preventDefault(); setLightboxZoom(LIGHTBOX_ZOOM_MIN); return; }
      }
      if (event.key === "Escape") {
        closeAllOverlays();
      }
    });

    bindNavigation();
  }

  function copyText(value) {
    if (!value) return;
    var done = function () { toast("Copied to clipboard."); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done, function () {
        toast("Copy the order number manually.", "error");
      });
    } else {
      toast("Copy the order number manually.", "error");
    }
  }

  /* -----------------------------------------------------------------------
     Catalogue helpers
     ----------------------------------------------------------------------- */

  function allProducts() {
    return state.catalog && state.catalog.products ? state.catalog.products : [];
  }

  function allCategories() {
    return state.catalog && state.catalog.categories ? state.catalog.categories : [];
  }

  function findProduct(value) {
    var products = allProducts();
    var key = String(value);
    for (var i = 0; i < products.length; i += 1) {
      if (String(products[i].id) === key || products[i].slug === key) return products[i];
    }
    return null;
  }

  function findColor(product, colorId) {
    if (!product || !product.colors) return null;
    var key = String(colorId);
    for (var i = 0; i < product.colors.length; i += 1) {
      if (String(product.colors[i].id) === key) return product.colors[i];
    }
    return product.colors[0] || null;
  }

  function defaultColor(product) {
    if (!product || !product.colors || !product.colors.length) return null;
    for (var i = 0; i < product.colors.length; i += 1) {
      if (product.colors[i].available > 0) return product.colors[i];
    }
    return product.colors[0];
  }

  function colorImages(product, color) {
    if (color && color.images && color.images.length) return color.images;
    if (product && product.images && product.images.length) return product.images;
    return ["/images/editorial/look-ivory.jpg"];
  }

  function productImage(product) {
    if (!product) return "/images/editorial/look-ivory.jpg";
    var color = defaultColor(product);
    return colorImages(product, color)[0];
  }

  function productSecondaryImage(product) {
    if (!product) return productImage(product);
    var images = product.images || [];
    if (images.length > 1) return images[1];
    var colors = product.colors || [];
    for (var i = 0; i < colors.length; i += 1) {
      if (colors[i].images && colors[i].images.length) {
        var image = colors[i].images[0];
        if (image !== productImage(product)) return image;
      }
    }
    return productImage(product);
  }

  function variantFor(color, size) {
    if (!color || !color.variants) return null;
    for (var i = 0; i < color.variants.length; i += 1) {
      if (String(color.variants[i].size) === String(size)) return color.variants[i];
    }
    return null;
  }

  function findCategory(value) {
    var categories = allCategories();
    var key = String(value);
    for (var i = 0; i < categories.length; i += 1) {
      if (String(categories[i].id) === key || categories[i].slug === key) return categories[i];
    }
    return null;
  }

  function categoryForProduct(product) {
    if (!product) return null;
    return product.category || findCategory(product.categoryId);
  }

  function priceBlock(product, className) {
    var price = product.currentPrice || product.price;
    var compare = product.compareAt && product.compareAt > price ? product.compareAt : 0;
    return '<span class="' + (className || "price") + '">' + money(price) +
      (compare ? "<s>" + money(compare) + "</s>" : "") + "</span>";
  }

  function badgeFor(product) {
    if (product.badge) return product.badge;
    if (product.onSale) return "Sale";
    if (product.newArrival) return "New";
    if (product.bestseller) return "Best seller";
    return "";
  }

  function buildSearchIndex() {
    state.searchIndex = allProducts().map(function (product) {
      var category = categoryForProduct(product);
      return {
        product: product,
        text: [
          product.name,
          product.description,
          product.details,
          category ? category.name : "",
          (product.colors || []).map(function (c) { return c.name; }).join(" ")
        ].join(" ").toLowerCase()
      };
    });
  }

  /* -----------------------------------------------------------------------
     Cart + wishlist
     ----------------------------------------------------------------------- */

  function cartKey(productId, colorId, size) {
    return String(productId) + ":" + String(colorId) + ":" + String(size);
  }

  function cartItemCount() {
    return state.cart.reduce(function (total, item) {
      return total + (Number(item.qty) || 0);
    }, 0);
  }

  function cartSubtotal() {
    return state.cart.reduce(function (total, item) {
      return total + (Number(item.price) || 0) * (Number(item.qty) || 0);
    }, 0);
  }

  function maxForItem(item) {
    var product = findProduct(item.productId);
    if (!product) return Number(item.available) || Number(item.qty) || 1;
    var color = findColor(product, item.colorId);
    var variant = variantFor(color, item.size);
    var available = variant ? Number(variant.available) || 0 : Number(item.available) || 0;
    return clamp(available, 0, 10);
  }

  function cartLineData(product, color, size) {
    var variant = variantFor(color, size);
    return {
      key: cartKey(product.id, color.id, size),
      productId: product.id,
      colorId: color.id,
      colorSlug: color.slug,
      colorName: color.name,
      size: String(size),
      name: product.name,
      slug: product.slug,
      image: colorImages(product, color)[0],
      price: Number(product.currentPrice || product.price) || 0,
      sku: variant ? variant.sku : "",
      available: variant ? Number(variant.available) || 0 : 0,
      qty: 1
    };
  }

  function addToCart(product, colorId, size, qty, options) {
    options = options || {};
    if (!product) return false;
    var color = findColor(product, colorId);
    if (!color) {
      toast("Please choose a colour.", "error");
      return false;
    }
    var variant = variantFor(color, size);
    if (!variant || variant.available < 1) {
      toast("That size is currently unavailable.", "error");
      return false;
    }
    var line = cartLineData(product, color, size);
    var max = clamp(variant.available, 0, 10);
    var key = line.key;
    var existing = null;
    for (var i = 0; i < state.cart.length; i += 1) {
      if (state.cart[i].key === key) existing = state.cart[i];
    }
    if (existing) {
      existing.qty = clamp((Number(existing.qty) || 0) + (Number(qty) || 1), 1, max);
      existing.price = line.price;
      existing.image = line.image;
      existing.available = line.available;
      existing.sku = line.sku;
    } else {
      line.qty = clamp(Number(qty) || 1, 1, max);
      state.cart.push(line);
    }
    saveCart();
    updateHeaderCounts(true);
    renderBag();
    toast(product.name + " added to your bag.");
    if (options.open !== false) openBag();
    return true;
  }

  function saveCart() {
    writeJSON(CART_KEY, state.cart);
  }

  function reconcileCart() {
    if (!state.catalog) return;
    var removed = 0;
    var changed = false;
    var next = [];
    state.cart.forEach(function (item) {
      var product = findProduct(item.productId);
      if (!product) {
        removed += 1;
        changed = true;
        return;
      }
      var color = findColor(product, item.colorId);
      if (!color) {
        removed += 1;
        changed = true;
        return;
      }
      var variant = variantFor(color, item.size);
      if (!variant || variant.available < 1) {
        removed += 1;
        changed = true;
        return;
      }
      var target = cartLineData(product, color, item.size);
      var qty = clamp(Number(item.qty) || 1, 1, clamp(variant.available, 1, 10));
      if (qty !== Number(item.qty)) changed = true;
      target.qty = qty;
      next.push(target);
    });
    state.cart = next;
    if (changed) saveCart();
    updateHeaderCounts();
    if (removed > 0) {
      toast(removed === 1 ? "One piece in your bag is no longer available and was removed." : removed + " pieces in your bag are no longer available and were removed.", "error");
    }
  }

  function changeBagQty(key, delta) {
    if (!key) return;
    var found = false;
    state.cart.forEach(function (item) {
      if (item.key !== key) return;
      found = true;
      var max = maxForItem(item);
      if (max < 1) {
        item.qty = 0;
        return;
      }
      item.qty = clamp((Number(item.qty) || 1) + delta, 0, max);
    });
    state.cart = state.cart.filter(function (item) { return Number(item.qty) > 0; });
    if (!found) return;
    saveCart();
    updateHeaderCounts();
    renderBag();
    if (currentPath() === "/cart") renderRoute({ keepScroll: true });
    if (currentPath() === "/checkout" && state.checkout) updateCheckoutSummary();
  }

  function removeBagLine(key) {
    var item = state.cart.filter(function (line) { return line.key === key; })[0];
    state.cart = state.cart.filter(function (line) { return line.key !== key; });
    saveCart();
    updateHeaderCounts();
    renderBag();
    if (item) toast(item.name + " removed from your bag.");
    if (currentPath() === "/cart") renderRoute({ keepScroll: true });
    if (currentPath() === "/checkout" && state.checkout) {
      if (!state.cart.length) {
        navigate("/cart", { replace: true });
      } else {
        updateCheckoutSummary();
      }
    }
  }

  function clearCart() {
    state.cart = [];
    saveCart();
    updateHeaderCounts();
    renderBag();
  }

  function isWished(productId) {
    return state.wishlist.some(function (id) { return String(id) === String(productId); });
  }

  function toggleWishlist(productId) {
    if (!productId) return;
    var id = Number(productId) || productId;
    var product = findProduct(productId);
    var exists = isWished(id);
    if (exists) {
      state.wishlist = state.wishlist.filter(function (item) { return String(item) !== String(id); });
    } else {
      state.wishlist.push(id);
    }
    writeJSON(WISH_KEY, state.wishlist);
    updateHeaderCounts(true);
    updateWishButtons();
    if (product) {
      toast(exists ? product.name + " removed from your wishlist." : product.name + " saved to your wishlist.");
    }
    if (currentPath() === "/wishlist") {
      var y = window.scrollY;
      renderRoute({ keepScroll: true });
      window.scrollTo(0, y);
    }
  }

  function updateWishButtons() {
    $$("[data-wish-product]").forEach(function (node) {
      var active = isWished(node.getAttribute("data-wish-product"));
      node.classList.toggle("is-active", active);
      node.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function updateHeaderCounts(bump) {
    var bagCount = $("#bag-count");
    var wishCount = $("#wish-count");
    var count = cartItemCount();
    var wishes = state.wishlist.length;
    if (bagCount) {
      bagCount.textContent = String(count);
      bagCount.hidden = count === 0;
      if (bump && count > 0) {
        bagCount.classList.remove("pop");
        void bagCount.offsetWidth;
        bagCount.classList.add("pop");
      }
    }
    if (wishCount) {
      wishCount.textContent = String(wishes);
      wishCount.hidden = wishes === 0;
      if (bump && wishes > 0) {
        wishCount.classList.remove("pop");
        void wishCount.offsetWidth;
        wishCount.classList.add("pop");
      }
    }
    var bagLabel = $("#bag-count-label");
    if (bagLabel) bagLabel.textContent = (count === 1 ? "1 piece" : count + " pieces");
  }

  /* -----------------------------------------------------------------------
     Bag drawer
     ----------------------------------------------------------------------- */

  function bagLineHtml(item) {
    return '<div class="bag-line">' +
      '<a class="bag-line-img" href="/product/' + attr(item.slug) + '"><img src="' + attr(item.image) + '" alt="' + attr(item.name) + '" loading="lazy"></a>' +
      '<div class="bag-line-info">' +
        '<a class="bag-line-name" href="/product/' + attr(item.slug) + '">' + esc(item.name) + "</a>" +
        '<span class="bag-line-meta">' + esc(item.colorName) + " · " + esc(item.size) + "</span>" +
        '<span class="bag-line-qty">' +
          '<button class="qty-mini" type="button" data-act="bag-dec" data-key="' + attr(item.key) + '" aria-label="Decrease quantity">−</button>' +
          "<span>" + Number(item.qty) + "</span>" +
          '<button class="qty-mini" type="button" data-act="bag-inc" data-key="' + attr(item.key) + '" aria-label="Increase quantity">+</button>' +
        "</span>" +
      "</div>" +
      '<div class="bag-line-price">' +
        "<span>" + money((Number(item.price) || 0) * (Number(item.qty) || 0)) + "</span>" +
        '<button class="bag-remove" type="button" data-act="bag-remove" data-key="' + attr(item.key) + '">Remove</button>' +
      "</div>" +
    "</div>";
  }

  function renderBag() {
    var root = $("#bag-root");
    if (!root) return;
    root.classList.add("bag-layer");
    var count = cartItemCount();
    var subtotal = cartSubtotal();
    var freeOver = state.delivery ? Number(state.delivery.freeOver) || 0 : 0;
    var remaining = Math.max(0, freeOver - subtotal);
    var body;

    if (!state.cart.length) {
      body = '<div class="bag-empty">' +
        "<h3>Your bag is empty</h3>" +
        "<p>Begin with a considered piece — a coat, a tailored trouser, a sculpted boot.</p>" +
        '<a class="btn ghost" href="/shop" data-act="close-bag">Discover the collection</a>' +
      "</div>";
      root.innerHTML = '<button class="scrim" data-act="close-bag" aria-label="Close bag"></button>' +
        '<aside class="bag-panel" role="dialog" aria-modal="true" aria-label="Shopping bag">' +
          '<div class="bag-head"><h2>Shopping Bag</h2><button class="icon-btn" data-act="close-bag" aria-label="Close bag">✕</button></div>' +
          body +
        "</aside>";
      updateHeaderCounts();
      return;
    }

    root.innerHTML = '<button class="scrim" data-act="close-bag" aria-label="Close bag"></button>' +
      '<aside class="bag-panel" role="dialog" aria-modal="true" aria-label="Shopping bag">' +
        '<div class="bag-head">' +
          "<h2>Shopping Bag</h2>" +
          '<span class="bag-count-label" id="bag-count-label">' + (count === 1 ? "1 piece" : count + " pieces") + "</span>" +
          '<button class="icon-btn" data-act="close-bag" aria-label="Close bag">✕</button>' +
        "</div>" +
        '<div class="bag-lines">' + state.cart.map(bagLineHtml).join("") + "</div>" +
        '<div class="bag-foot">' +
          '<div class="bag-subtotal"><span>Subtotal</span><span>' + money(subtotal) + "</span></div>" +
          '<p class="bag-note">' +
            (freeOver && remaining > 0
              ? "Add " + money(remaining) + " for complimentary delivery."
              : (freeOver ? "Complimentary delivery has been applied." : "Delivery is calculated at checkout.")) +
          "</p>" +
          '<div class="bag-actions">' +
            '<a class="btn ghost" href="/cart">View bag</a>' +
            '<a class="btn" href="/checkout">Checkout</a>' +
          "</div>" +
          '<p class="bag-note">Cash on delivery · ' + esc(state.settings.cod_note || "Pay in cash when your order arrives.") + "</p>" +
        "</div>" +
      "</aside>";
    updateHeaderCounts();
  }

  /* -----------------------------------------------------------------------
     Search
     ----------------------------------------------------------------------- */

  function searchResultHtml(product) {
    var category = categoryForProduct(product);
    return '<a class="search-hit" href="/product/' + attr(product.slug) + '">' +
      '<img src="' + attr(productImage(product)) + '" alt="" loading="lazy">' +
      '<span class="search-hit-name">' + esc(product.name) +
        "<small>" + esc(category ? category.name : "ROVA SHOP") + " · " + money(product.currentPrice || product.price) + "</small>" +
      "</span>" +
      '<span aria-hidden="true">↗</span>' +
    "</a>";
  }

  function renderSearchResults(query) {
    var root = $("#search-results");
    if (!root) return;
    var value = plain(query).toLowerCase();
    var matches;
    if (!value) {
      matches = allProducts().slice(0, 4);
      root.innerHTML = '<p class="search-empty">Popular pieces from the collection</p>' +
        matches.map(searchResultHtml).join("");
      return;
    }
    matches = state.searchIndex.filter(function (entry) {
      return entry.text.indexOf(value) !== -1;
    }).slice(0, 6).map(function (entry) { return entry.product; });

    if (!matches.length) {
      root.innerHTML = '<div class="search-empty"><p>No pieces match “' + esc(query) + '”.</p>' +
        '<p><a class="text-link" href="/shop">Browse the full collection</a></p></div>';
      return;
    }
    root.innerHTML = matches.map(searchResultHtml).join("");
  }

  /* -----------------------------------------------------------------------
     Motion: reveal + parallax
     ----------------------------------------------------------------------- */

  var revealObserver = null;
  var parallaxFrame = null;

  function initReveal(root) {
    if (revealObserver) revealObserver.disconnect();
    var nodes = $$("[data-reveal]", root || document);
    if (!nodes.length) return;
    if (REDUCED.matches || !("IntersectionObserver" in window)) {
      nodes.forEach(function (node) { node.classList.add("is-visible"); });
      return;
    }
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -8% 0px", threshold: 0.06 });
    nodes.forEach(function (node) { revealObserver.observe(node); });
  }

  function updateParallax() {
    if (REDUCED.matches || parallaxFrame) return;
    parallaxFrame = window.requestAnimationFrame(function () {
      parallaxFrame = null;
      $$(".parallax-media").forEach(function (media) {
        var rect = media.parentElement.getBoundingClientRect();
        if (rect.bottom < -100 || rect.top > window.innerHeight + 100) return;
        var offset = (rect.top + rect.height / 2 - window.innerHeight / 2) * -0.055;
        media.style.transform = "translate3d(0," + offset.toFixed(2) + "px,0)";
      });
    });
  }

  /* -----------------------------------------------------------------------
     Data loading
     ----------------------------------------------------------------------- */

  function loadCatalog() {
    return api("/api/catalog").then(function (body) {
      state.catalog = {
        categories: body.categories || [],
        products: body.products || []
      };
      state.settings = body.settings || {};
      buildSearchIndex();
      reconcileCart();
      applySettings();
    });
  }

  function loadDelivery() {
    return api("/api/delivery").then(function (body) {
      state.delivery = body || null;
    });
  }

  /* -----------------------------------------------------------------------
     Shared components
     ----------------------------------------------------------------------- */

  function sectionHead(eyebrow, title, subtitle, link, linkText) {
    return '<div class="section-head" data-reveal>' +
      "<div>" +
        '<p class="eyebrow">' + esc(eyebrow) + "</p>" +
        '<h2 class="display">' + esc(title) + "</h2>" +
        (subtitle ? '<p class="section-sub">' + esc(subtitle) + "</p>" : "") +
      "</div>" +
      (link ? '<a class="link-arrow" href="' + attr(link) + '">' + esc(linkText || "View all") + ' <span aria-hidden="true">→</span></a>' : "") +
    "</div>";
  }

  function swatchesHtml(product) {
    var colors = product.colors || [];
    return '<span class="swatches">' +
      colors.slice(0, 4).map(function (color) {
        return '<span class="swatch-dot" style="background:' + attr(color.hex) + '" title="' + attr(color.name) + '"></span>';
      }).join("") +
      (colors.length > 4 ? '<span class="swatch-more">+' + (colors.length - 4) + "</span>" : "") +
    "</span>";
  }

  function productCardHtml(product, index) {
    var badge = badgeFor(product);
    var category = categoryForProduct(product);
    var wished = isWished(product.id);
    return '<article class="product-card" data-reveal data-delay="' + ((index % 4) + 1) + '">' +
      '<a class="product-media" href="/product/' + attr(product.slug) + '" aria-label="' + attr(product.name) + '">' +
        (badge ? '<span class="product-badge">' + esc(badge) + "</span>" : "") +
        '<img class="primary" src="' + attr(productImage(product)) + '" alt="' + attr(product.name) + '" loading="lazy">' +
        '<img class="secondary" src="' + attr(productSecondaryImage(product)) + '" alt="" loading="lazy" aria-hidden="true">' +
      "</a>" +
      '<button class="wish-btn' + (wished ? " is-active" : "") + '" type="button" data-act="wish" data-product="' + attr(product.id) + '" data-wish-product="' + attr(product.id) + '" aria-label="Save ' + attr(product.name) + ' to wishlist" aria-pressed="' + (wished ? "true" : "false") + '">' + svg("heart") + "</button>" +
      '<button class="quick-btn" type="button" data-act="quick" data-slug="' + attr(product.slug) + '">Quick view</button>' +
      '<div class="product-info">' +
        '<a class="product-name" href="/product/' + attr(product.slug) + '">' + esc(product.name) + "</a>" +
        '<div class="product-meta">' +
          swatchesHtml(product) +
          priceBlock(product) +
        "</div>" +
        (product.available < 1
          ? '<span class="soldout-note">Currently sold out</span>'
          : (category ? '<span class="soldout-note" style="letter-spacing:.08em">' + esc(category.kicker || category.name) + "</span>" : "")) +
      "</div>" +
    "</article>";
  }

  function productGridHtml(products) {
    if (!products.length) {
      return '<div class="empty-state"><h2>Nothing here yet</h2><p>New pieces are on their way. Explore the full collection in the meantime.</p><a class="btn ghost" href="/shop">View all pieces</a></div>';
    }
    return '<div class="product-grid">' + products.map(productCardHtml).join("") + "</div>";
  }

  function pickProducts(key, limit) {
    var products = allProducts();
    var filtered = products.filter(function (product) { return Boolean(product[key]); });
    if (!filtered.length) filtered = products.slice();
    return filtered.slice(0, limit || filtered.length);
  }

  /* -----------------------------------------------------------------------
     Home
     ----------------------------------------------------------------------- */

  function heroSlides() {
    var settings = state.settings || {};
    var list = [
      { image: settings.hero_image || "/images/editorial/hero.jpg", label: "The signature coat" },
      { image: "/images/editorial/look-beige.jpg", label: "Soft tailoring, camel" },
      { image: "/images/editorial/look-black.jpg", label: "After dark, in black" },
      { image: "/images/editorial/look-grey.jpg", label: "Quiet grey mornings" }
    ];
    var seen = {};
    return list.filter(function (slide) {
      if (!slide.image || seen[slide.image]) return false;
      seen[slide.image] = true;
      return true;
    });
  }

  function renderHome(root) {
    var settings = state.settings || {};
    var title = settings.hero_title || "Elegance Is Always in Style.";
    var subtitle = settings.hero_subtitle || "Discover timeless pieces designed for modern women.";
    var kicker = settings.hero_kicker || "Autumn / Winter 2026";
    var slides = heroSlides();
    var newProducts = pickProducts("newArrival", 3);
    var bestsellers = pickProducts("bestseller", 3);
    var categories = allCategories();
    var freeOver = state.delivery ? Number(state.delivery.freeOver) || 0 : Number(settings.free_delivery_over) || 0;

    var tickerItems = [
      "Cash on delivery across Algeria",
      freeOver ? "Complimentary delivery over " + money(freeOver) : "Complimentary delivery on selected orders",
      "58 wilayas",
      (settings.return_window || "14 days") + " returns",
      "Considered pieces, made to last"
    ];
    var ticker = tickerItems.concat(tickerItems).map(function (item) {
      return "<span>" + esc(item) + "</span>";
    }).join("");

    root.innerHTML =
      '<section class="hero" id="hero" aria-label="Autumn Winter 2026">' +
        '<div class="hero-copy">' +
          '<div class="hero-top">' +
            '<p class="eyebrow">' + esc(kicker) + "</p>" +
            '<span class="hero-index" id="hero-index">01 / 0' + slides.length + "</span>" +
          "</div>" +
          '<div class="hero-texts">' +
            '<div class="hero-text is-active">' +
              '<p class="hero-kicker">' + esc(settings.brand_name || "ROVA") + " " + esc(settings.brand_suffix || "SHOP") + "</p>" +
              '<h1 class="hero-title">' + esc(title) + "</h1>" +
              '<p class="hero-sub">' + esc(subtitle) + "</p>" +
              '<a class="btn hero-cta" href="/shop">Discover the Collection <span aria-hidden="true">→</span></a>' +
            "</div>" +
          "</div>" +
          '<div class="hero-controls">' +
            '<div class="carousel-arrows">' +
              '<button class="arrow-btn" type="button" data-hero-step="-1" aria-label="Previous look">' + svg("back") + "</button>" +
              '<button class="arrow-btn" type="button" data-hero-step="1" aria-label="Next look">' + svg("arrow") + "</button>" +
            "</div>" +
            '<div class="hero-progress"><span></span></div>' +
          "</div>" +
        "</div>" +
        '<div class="hero-stage">' +
          slides.map(function (slide, index) {
            return '<div class="hero-slide' + (index === 0 ? " is-active" : "") + '">' +
              '<img src="' + attr(slide.image) + '" alt="' + attr(slide.label) + '" ' + (index === 0 ? 'fetchpriority="high"' : 'loading="lazy"') + ">" +
            "</div>";
          }).join("") +
          '<span class="film-layer" aria-hidden="true"></span>' +
          '<span class="hero-stage-label" id="hero-stage-label">' + esc(slides[0] ? slides[0].label : "The collection") + "</span>" +
          '<div class="hero-dots">' +
            slides.map(function (slide, index) {
              return '<button type="button" data-hero-dot="' + index + '" class="' + (index === 0 ? "is-active" : "") + '" aria-label="Show ' + attr(slide.label) + '"></button>';
            }).join("") +
          "</div>" +
        "</div>" +
      "</section>" +

      '<div class="ticker" aria-hidden="true"><div class="ticker-track">' + ticker + "</div></div>" +

      '<section class="section" id="collections">' +
        '<div class="wrap">' +
          sectionHead("The collection", "Three pieces, endless ways to wear them", "A tightly edited wardrobe of outerwear, tailoring and footwear — designed to live together.", "/shop", "Shop all pieces") +
          '<div class="collection-grid">' +
            categories.map(function (category, index) {
              return '<a class="collection-card" href="/shop/' + attr(category.slug) + '" data-reveal data-delay="' + (index + 1) + '">' +
                '<div class="collection-media"><img src="' + attr(category.image) + '" alt="' + attr(category.name) + '" loading="lazy"></div>' +
                '<div class="collection-caption">' +
                  "<div>" +
                    '<p class="kicker">' + esc(category.kicker || "ROVA SHOP") + "</p>" +
                    "<h3>" + esc(category.name) + "</h3>" +
                  "</div>" +
                  '<span class="collection-arrow">' + svg("arrow") + "</span>" +
                "</div>" +
              "</a>";
            }).join("") +
          "</div>" +
        "</div>" +
      "</section>" +

      '<section class="section alt" id="new-arrivals">' +
        '<div class="wrap">' +
          sectionHead("Just arrived", "New arrivals", "The latest pieces to enter the studio, ready for the season ahead.", "/shop/new", "New in") +
          productGridHtml(newProducts) +
        "</div>" +
      "</section>" +

      '<section class="editorial-banner" aria-label="The studio edit">' +
        '<div class="parallax-media"><img src="/images/editorial/look-black.jpg" alt="A quiet black look from the studio" loading="lazy"></div>' +
        '<span class="film-layer" aria-hidden="true"></span>' +
        '<div class="wrap">' +
          '<div class="editorial-content" data-reveal>' +
            '<p class="eyebrow on-dark">The studio edit</p>' +
            '<h2 class="display">The art of dressing quietly.</h2>' +
            "<p>Considered proportions, a restrained palette and fabrics that hold their shape. This is evening dressing without noise — a longline coat, a clean trouser, a sculpted heel.</p>" +
            '<a class="link-arrow" href="/shop/coats">Explore coats <span aria-hidden="true">→</span></a>' +
          "</div>" +
        "</div>" +
      "</section>" +

      '<section class="immersive" id="runway">' +
        '<div class="wrap">' +
          sectionHead("The runway edit", "In motion, in the studio", "A study in line and movement — swipe through the season.", "/shop", "Shop the looks") +
        "</div>" +
        '<div class="immersive-viewport" id="immersive-viewport">' +
          '<div class="immersive-track" id="immersive-track">' +
            [
              { image: "/images/editorial/hero.jpg", kicker: "Look 01", title: "The Signature Coat", href: "/shop/coats" },
              { image: "/images/editorial/look-beige.jpg", kicker: "Look 02", title: "Camel Tailoring", href: "/shop/coats" },
              { image: "/images/editorial/trousers.jpg", kicker: "Look 03", title: "The Long Line", href: "/shop/trousers" },
              { image: "/images/editorial/boots.jpg", kicker: "Look 04", title: "Sculpted Heels", href: "/shop/boots" },
              { image: "/images/editorial/look-grey.jpg", kicker: "Look 05", title: "Grey Study", href: "/shop" }
            ].map(function (look, index) {
              return '<a class="immersive-slide' + (index === 0 ? " is-active" : "") + '" href="' + attr(look.href) + '" data-index="' + index + '">' +
                '<img src="' + attr(look.image) + '" alt="' + attr(look.title) + '" loading="lazy">' +
                '<span class="immersive-caption">' +
                  "<span>" +
                    '<span class="kicker">' + esc(look.kicker) + "</span>" +
                    "<h3>" + esc(look.title) + "</h3>" +
                  "</span>" +
                  '<span class="collection-arrow">' + svg("arrow") + "</span>" +
                "</span>" +
              "</a>";
            }).join("") +
          "</div>" +
          '<span class="film-layer" aria-hidden="true"></span>' +
        "</div>" +
        '<div class="immersive-controls">' +
          '<div class="immersive-dots">' +
            [0, 1, 2, 3, 4].map(function (index) {
              return '<button type="button" data-immersive-dot="' + index + '" class="' + (index === 0 ? "is-active" : "") + '" aria-label="Look ' + (index + 1) + '"></button>';
            }).join("") +
          "</div>" +
          '<span class="immersive-count" id="immersive-count">01 / 05</span>' +
          '<div class="carousel-arrows">' +
            '<button class="arrow-btn on-dark" type="button" data-immersive-step="-1" aria-label="Previous look">' + svg("back") + "</button>" +
            '<button class="arrow-btn on-dark" type="button" data-immersive-step="1" aria-label="Next look">' + svg("arrow") + "</button>" +
          "</div>" +
        "</div>" +
      "</section>" +

      '<section class="section" id="best-sellers">' +
        '<div class="wrap">' +
          sectionHead("Most loved", "Best sellers", "The pieces our clients return to, season after season.", "/shop/bestsellers", "Shop best sellers") +
          productGridHtml(bestsellers) +
        "</div>" +
      "</section>" +

      '<section class="section" style="padding-top:0">' +
        '<div class="wrap">' +
          '<div class="split-editorial">' +
            '<a class="split-card" href="/shop/coats" data-reveal>' +
              '<img src="/images/editorial/look-grey.jpg" alt="A grey coat look" loading="lazy">' +
              '<span class="split-caption"><span class="eyebrow on-dark">Outerwear</span><h3>The everyday coat</h3><p>Soft wool, a longline cut and a palette that works with everything you already own.</p></span>' +
            "</a>" +
            '<a class="split-card" href="/shop/boots" data-reveal data-delay="1">' +
              '<img src="/images/editorial/boots.jpg" alt="Sculpted heel boots" loading="lazy">' +
              '<span class="split-caption"><span class="eyebrow on-dark">Footwear</span><h3>Grounded in leather</h3><p>A sculpted heel and an almond toe — the finishing note to every winter look.</p></span>' +
            "</a>" +
          "</div>" +
        "</div>" +
      "</section>" +

      '<section class="section alt">' +
        '<div class="wrap">' +
          '<div class="story">' +
            '<div class="story-media" data-reveal>' +
              '<div class="main-img"><img src="/images/editorial/story.jpg" alt="Inside the ROVA studio" loading="lazy"></div>' +
              '<div class="offset-img"><img src="/images/editorial/story-alt.jpg" alt="Fabric and finish detail" loading="lazy"></div>' +
            "</div>" +
            '<div class="story-copy" data-reveal data-delay="1">' +
              '<p class="eyebrow">The studio</p>' +
              '<h2 class="display">Made slowly, worn often.</h2>' +
              "<p>ROVA SHOP began with a simple idea: a woman should be able to open her wardrobe and find pieces that feel like her. We work with a tightly edited palette, considered cuts and fabrics chosen for how they fall, move and last.</p>" +
              '<ul class="story-values">' +
                "<li><span>Design</span><span>Algiers</span></li>" +
                "<li><span>Delivery</span><span>All 58 wilayas</span></li>" +
                "<li><span>Payment</span><span>Cash on delivery</span></li>" +
                "<li><span>Returns</span><span>" + esc(settings.return_window || "14 days") + "</span></li>" +
              "</ul>" +
            "</div>" +
          "</div>" +
        "</div>" +
      "</section>" +

      '<section class="end-card" data-reveal aria-label="ROVA SHOP end card">' +
        '<span class="film-layer" aria-hidden="true"></span>' +
        '<div class="end-card-inner">' +
          '<p class="eyebrow on-dark">The ROVA film · Autumn / Winter 2026</p>' +
          '<div class="end-wordmark" aria-hidden="true">' +
            '<span class="end-word">ROVA</span>' +
            '<span class="end-sub">SHOP</span>' +
          "</div>" +
          '<span class="end-rule" aria-hidden="true"></span>' +
          '<p class="end-line">Elegance Is Always in Style.</p>' +
          '<div class="end-actions">' +
            '<a class="btn on-dark" href="/shop">Discover the Collection <span aria-hidden="true">→</span></a>' +
            '<a class="link-arrow end-track" href="/track">Track an order <span aria-hidden="true">→</span></a>' +
          "</div>" +
        "</div>" +
        '<p class="end-foot" aria-hidden="true">Algiers · 36.7538° N, 3.0588° E</p>' +
      "</section>";

    initHero();
    initImmersive();
  }

  function initHero() {
    var hero = $("#hero");
    if (!hero) return;
    var slides = $$(".hero-slide", hero);
    var dots = $$("[data-hero-dot]", hero);
    var stageLabel = $("#hero-stage-label", hero);
    var indexLabel = $("#hero-index", hero);
    var index = 0;
    var playing = !REDUCED.matches && slides.length > 1;
    var timer = null;

    function show(next, restart) {
      index = (next + slides.length) % slides.length;
      slides.forEach(function (slide, i) { slide.classList.toggle("is-active", i === index); });
      dots.forEach(function (dot, i) { dot.classList.toggle("is-active", i === index); });
      if (stageLabel) {
        var label = slides[index].querySelector("img");
        stageLabel.textContent = label ? label.getAttribute("alt") : "The collection";
      }
      if (indexLabel) indexLabel.textContent = ("0" + (index + 1)).slice(-2) + " / 0" + slides.length;
      if (restart !== false) restartProgress();
    }

    function restartProgress() {
      hero.classList.remove("is-playing");
      void hero.offsetWidth;
      if (playing) hero.classList.add("is-playing");
    }

    function schedule() {
      if (timer) window.clearInterval(timer);
      if (!playing) return;
      timer = window.setInterval(function () { show(index + 1); }, 9000);
    }

    hero.addEventListener("click", function (event) {
      var arrow = event.target.closest("[data-hero-step]");
      if (arrow) {
        show(index + Number(arrow.getAttribute("data-hero-step")));
        schedule();
        return;
      }
      var dot = event.target.closest("[data-hero-dot]");
      if (dot) {
        show(Number(dot.getAttribute("data-hero-dot")));
        schedule();
      }
    });

    hero.addEventListener("mouseenter", function () {
      if (timer) window.clearInterval(timer);
      timer = null;
      hero.classList.remove("is-playing");
    });
    hero.addEventListener("mouseleave", function () {
      restartProgress();
      schedule();
    });

    show(0);
    schedule();
  }

  function initImmersive() {
    var viewport = $("#immersive-viewport");
    var track = $("#immersive-track");
    if (!viewport || !track) return;
    var slides = $$(".immersive-slide", track);
    if (!slides.length) return;
    var dots = $$("[data-immersive-dot]");
    var counter = $("#immersive-count");
    var active = 0;
    var drag = null;
    var baseShift = 0;
    var dragged = false;

    function metrics() {
      var width = slides[0].getBoundingClientRect().width;
      var styles = window.getComputedStyle(track);
      var gap = parseFloat(styles.columnGap || styles.gap) || 0;
      return { width: width, gap: gap };
    }

    function shiftFor(index) {
      var m = metrics();
      return viewport.clientWidth / 2 - m.width / 2 - index * (m.width + m.gap);
    }

    function paint(animate) {
      slides.forEach(function (slide, i) { slide.classList.toggle("is-active", i === active); });
      dots.forEach(function (dot, i) { dot.classList.toggle("is-active", i === active); });
      if (counter) counter.textContent = ("0" + (active + 1)).slice(-2) + " / 0" + slides.length;
      baseShift = shiftFor(active);
      track.style.transition = animate === false ? "none" : "";
      track.style.transform = "translate3d(" + baseShift + "px,0,0)";
    }

    function setActive(index) {
      active = clamp(index, 0, slides.length - 1);
      paint();
    }

    function onPointerDown(event) {
      if (event.button !== undefined && event.button !== 0) return;
      drag = { x: event.clientX, shift: baseShift, moved: false };
      dragged = false;
      viewport.classList.add("is-dragging");
      if (viewport.setPointerCapture) {
        try { viewport.setPointerCapture(event.pointerId); } catch (error) { /* noop */ }
      }
    }

    function onPointerMove(event) {
      if (!drag) return;
      var delta = event.clientX - drag.x;
      if (Math.abs(delta) > 6) {
        drag.moved = true;
        dragged = true;
      }
      track.style.transform = "translate3d(" + (drag.shift + delta) + "px,0,0)";
    }

    function onPointerUp(event) {
      if (!drag) return;
      var delta = event.clientX - drag.x;
      viewport.classList.remove("is-dragging");
      if (drag.moved) {
        var m = metrics();
        if (Math.abs(delta) > Math.min(120, m.width * 0.16)) {
          active = clamp(active + (delta < 0 ? 1 : -1), 0, slides.length - 1);
        }
        paint();
      } else {
        paint();
      }
      drag = null;
      window.setTimeout(function () { dragged = false; }, 30);
    }

    viewport.addEventListener("pointerdown", onPointerDown);
    viewport.addEventListener("pointermove", onPointerMove);
    viewport.addEventListener("pointerup", onPointerUp);
    viewport.addEventListener("pointercancel", onPointerUp);
    viewport.addEventListener("click", function (event) {
      if (!dragged) return;
      event.preventDefault();
      event.stopPropagation();
      dragged = false;
    }, true);

    $$("[data-immersive-step]").forEach(function (button) {
      button.addEventListener("click", function () {
        setActive(active + Number(button.getAttribute("data-immersive-step")));
      });
    });
    dots.forEach(function (dot) {
      dot.addEventListener("click", function () {
        setActive(Number(dot.getAttribute("data-immersive-dot")));
      });
    });
    window.addEventListener("resize", function () { paint(false); });
    paint(false);
    window.requestAnimationFrame(function () { paint(); });
  }

  /* -----------------------------------------------------------------------
     Shop
     ----------------------------------------------------------------------- */

  var SHOP_COPY = {
    all: {
      eyebrow: "The collection",
      title: "All pieces",
      description: "A considered wardrobe of coats, tailored trousers and sculpted boots. Designed to be worn together, season after season."
    },
    new: {
      eyebrow: "Just arrived",
      title: "New arrivals",
      description: "The newest additions to the studio — quiet shapes and refined finishes for the season ahead."
    },
    bestsellers: {
      eyebrow: "Most loved",
      title: "Best sellers",
      description: "The pieces our clients return to again and again. Timeless, versatile and made to last."
    }
  };

  function productsForShop(kind, categorySlug) {
    var products = allProducts();
    if (kind === "new") {
      var arrivals = products.filter(function (product) { return product.newArrival; });
      return arrivals.length ? arrivals : products;
    }
    if (kind === "bestsellers") {
      var best = products.filter(function (product) { return product.bestseller; });
      return best.length ? best : products;
    }
    if (kind === "category") {
      return products.filter(function (product) {
        var category = categoryForProduct(product);
        return category && category.slug === categorySlug;
      });
    }
    return products;
  }

  function shopFilters(activeKind, activeCategory) {
    var chips = [
      { label: "All pieces", href: "/shop", active: activeKind === "all" },
      { label: "New in", href: "/shop/new", active: activeKind === "new" }
    ];
    allCategories().forEach(function (category) {
      chips.push({
        label: category.name.replace(/^Classic |^Elegant /, ""),
        href: "/shop/" + category.slug,
        active: activeKind === "category" && activeCategory === category.slug
      });
    });
    chips.push({ label: "Best sellers", href: "/shop/bestsellers", active: activeKind === "bestsellers" });
    return '<div class="filter-row">' + chips.map(function (chip) {
      return '<a class="filter-chip' + (chip.active ? " is-active" : "") + '" href="' + attr(chip.href) + '">' + esc(chip.label) + "</a>";
    }).join("") + "</div>";
  }

  function renderShop(root, kind, categorySlug) {
    var category = kind === "category" ? findCategory(categorySlug) : null;
    if (kind === "category" && !category) {
      renderNotFound(root);
      return;
    }
    var copy = category ? {
      eyebrow: category.kicker || "The collection",
      title: category.name,
      description: category.description || ""
    } : (SHOP_COPY[kind] || SHOP_COPY.all);

    if (kind === "category") document.title = category.name + " — ROVA SHOP";
    else document.title = copy.title + " — ROVA SHOP";

    var products = productsForShop(kind, categorySlug);
    root.innerHTML =
      '<section class="page-head">' +
        '<div class="wrap">' +
          '<p class="eyebrow">' + esc(copy.eyebrow) + "</p>" +
          '<h1 class="display">' + esc(copy.title) + "</h1>" +
          (copy.description ? "<p>" + esc(copy.description) + "</p>" : "") +
        "</div>" +
      "</section>" +
      '<div class="wrap">' +
        '<div class="shop-toolbar">' +
          shopFilters(kind, categorySlug) +
          '<span class="shop-count">' + products.length + (products.length === 1 ? " piece" : " pieces") + "</span>" +
        "</div>" +
        productGridHtml(products) +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Product detail
     ----------------------------------------------------------------------- */

  function pdpImages() {
    var pdp = state.pdp;
    if (!pdp) return [];
    var color = findColor(pdp.product, pdp.colorId);
    return colorImages(pdp.product, color);
  }

  function pdpSelectedColor() {
    return state.pdp ? findColor(state.pdp.product, state.pdp.colorId) : null;
  }

  function pdpSelectedVariant() {
    if (!state.pdp || !state.pdp.size) return null;
    return variantFor(pdpSelectedColor(), state.pdp.size);
  }

  function pdpGalleryHtml() {
    var pdp = state.pdp;
    var images = pdpImages();
    var image = images[pdp.imageIndex] || images[0];
    return '<button class="pdp-main" type="button" data-act="open-lightbox" data-index="' + pdp.imageIndex + '" aria-label="View ' + attr(pdp.product.name) + ' photo in full screen">' +
        '<img id="pdp-main-image" src="' + attr(image) + '" alt="' + attr(pdp.product.name) + '">' +
        '<span class="pdp-zoom-hint" aria-hidden="true">' +
          '<svg viewBox="0 0 24 24"><path d="M9 4H4v5"></path><path d="M15 4h5v5"></path><path d="M20 15v5h-5"></path><path d="M4 15v5h5"></path></svg>' +
          "View full screen" +
        "</span>" +
      "</button>" +
      '<div class="pdp-thumbs">' + images.map(function (src, index) {
        return '<button class="pdp-thumb' + (index === pdp.imageIndex ? " is-active" : "") + '" type="button" data-act="pdp-thumb" data-image="' + attr(src) + '" aria-label="View image ' + (index + 1) + '">' +
          '<img src="' + attr(src) + '" alt="" loading="lazy">' +
        "</button>";
      }).join("") + "</div>";
  }

  function pdpInfoHtml() {
    var pdp = state.pdp;
    var product = pdp.product;
    var color = pdpSelectedColor();
    var variant = pdpSelectedVariant();
    var sizes = product.sizes || [];
    var colorAvailable = color ? Number(color.available) || 0 : 0;
    var note = "";
    var noteClass = "";
    if (!colorAvailable) {
      note = "This colour is currently sold out.";
      noteClass = " warn";
    } else if (variant) {
      if (variant.available <= (variant.lowStock || 3)) {
        note = "Low stock — only " + variant.available + " left in this size.";
        noteClass = " warn";
      } else {
        note = "In stock, ready to ship.";
      }
    } else {
      note = "Select a size to continue.";
    }

    return '<span class="pdp-badge">' + esc(badgeFor(product) || "ROVA SHOP") + "</span>" +
      '<h1 class="pdp-title display">' + esc(product.name) + "</h1>" +
      '<p class="pdp-price">' + money(product.currentPrice || product.price) +
        (product.compareAt && product.compareAt > product.currentPrice ? " <s style=\"color:var(--grey-light);margin-left:8px\">" + money(product.compareAt) + "</s>" : "") +
      "</p>" +
      '<p class="pdp-desc">' + esc(product.description) + "</p>" +

      '<div class="pdp-option">' +
        '<div class="option-head"><span class="option-label">Colour</span><span class="option-value">' + esc(color ? color.name : "") + "</span></div>" +
        '<div class="color-options">' + (product.colors || []).map(function (item) {
          return '<button class="color-option' + (String(item.id) === String(color.id) ? " is-active" : "") + (item.available < 1 ? " is-soldout" : "") + '" type="button" data-act="pdp-color" data-color="' + attr(item.id) + '" aria-pressed="' + (String(item.id) === String(color.id) ? "true" : "false") + '">' +
            '<span class="chip" style="background:' + attr(item.hex) + '"></span>' + esc(item.name) +
          "</button>";
        }).join("") + "</div>" +
      "</div>" +

      '<div class="pdp-option">' +
        '<div class="option-head"><span class="option-label">Size</span><span class="option-value">' + esc(pdp.size || "Select your size") + "</span></div>" +
        '<div class="size-options">' + sizes.map(function (size) {
          var v = variantFor(color, size.name);
          var disabled = !v || v.available < 1;
          return '<button class="size-option' + (pdp.size === size.name ? " is-active" : "") + '" type="button" data-act="pdp-size" data-size="' + attr(size.name) + '" ' + (disabled ? "disabled" : "") + ">" + esc(size.name) + "</button>";
        }).join("") + "</div>" +
        '<p class="size-note' + noteClass + '" id="pdp-size-note">' + esc(note) + "</p>" +
      "</div>" +

      '<div class="buy-row">' +
        '<div class="qty-stepper">' +
          '<button type="button" data-act="pdp-qty" data-step="-1" aria-label="Decrease quantity">−</button>' +
          "<span>" + pdp.qty + "</span>" +
          '<button type="button" data-act="pdp-qty" data-step="1" aria-label="Increase quantity">+</button>' +
        "</div>" +
        '<button class="btn" type="button" data-act="add-pdp" ' + (colorAvailable < 1 ? "disabled" : "") + ">" +
          (colorAvailable < 1 ? "Sold out" : "Add to bag") +
        "</button>" +
        '<button class="buy-wish' + (isWished(product.id) ? " is-active" : "") + '" type="button" data-act="wish" data-product="' + attr(product.id) + '" data-wish-product="' + attr(product.id) + '" aria-label="Save to wishlist" aria-pressed="' + (isWished(product.id) ? "true" : "false") + '">' + svg("heart") + "</button>" +
      "</div>" +

      '<div class="pdp-notes">' +
        "<details open><summary>Details &amp; composition</summary><div class=\"pdp-notes-body\">" + esc(product.details || "Considered construction and a refined finish.") + "</div></details>" +
        "<details><summary>Care</summary><div class=\"pdp-notes-body\">" + esc(product.care || "Handle with care. Store away from direct sunlight.") + "</div></details>" +
        "<details><summary>Size &amp; fit</summary><div class=\"pdp-notes-body\">Cut for a close, considered fit. If you are between sizes, we recommend taking the larger size for coats and the smaller size for trousers. Boots fit true to size.</div></details>" +
        "<details><summary>Delivery &amp; returns</summary><div class=\"pdp-notes-body\">" + esc(state.settings.delivery_note || "Delivery times are typically 2–5 working days after confirmation.") + " Cash on delivery is available across all 58 wilayas. Returns accepted within " + esc(state.settings.return_window || "14 days") + ".</div></details>" +
      "</div>" +

      '<div class="pdp-service">' +
        '<span class="service-chip">' + svg("truck") + " Cash on delivery</span>" +
        '<span class="service-chip">' + svg("return") + " " + esc(state.settings.return_window || "14 days") + " returns</span>" +
      "</div>";
  }

  function paintPdp() {
    var gallery = $("#pdp-gallery");
    var info = $("#pdp-info");
    if (!state.pdp || !gallery || !info) return;
    gallery.innerHTML = pdpGalleryHtml();
    info.innerHTML = pdpInfoHtml();
    updateWishButtons();
  }

  function paintPdpGallery() {
    var gallery = $("#pdp-gallery");
    if (!state.pdp || !gallery) return;
    gallery.innerHTML = pdpGalleryHtml();
  }

  function renderProductPage(root, slug) {
    var product = findProduct(slug);
    if (!product) {
      renderNotFound(root);
      return;
    }
    var color = defaultColor(product);
    state.pdp = {
      product: product,
      colorId: color ? color.id : null,
      size: null,
      qty: 1,
      imageIndex: 0
    };
    document.title = product.name + " — ROVA SHOP";
    var category = categoryForProduct(product);
    var related = allProducts().filter(function (item) {
      return item.id !== product.id && category && categoryForProduct(item) && categoryForProduct(item).id === category.id;
    });
    if (related.length < 3) {
      allProducts().forEach(function (item) {
        if (item.id !== product.id && related.indexOf(item) === -1) related.push(item);
      });
    }
    related = related.slice(0, 3);

    root.innerHTML =
      '<div class="wrap">' +
        '<nav class="breadcrumbs" aria-label="Breadcrumb">' +
          '<a href="/">Home</a><span class="sep">/</span>' +
          '<a href="/shop">Shop</a><span class="sep">/</span>' +
          (category ? '<a href="/shop/' + attr(category.slug) + '">' + esc(category.name) + "</a><span class=\"sep\">/</span>" : "") +
          "<span>" + esc(product.name) + "</span>" +
        "</nav>" +
        '<section class="pdp">' +
          '<div class="pdp-gallery" id="pdp-gallery"></div>' +
          '<div class="pdp-info" id="pdp-info"></div>' +
        "</section>" +
        '<section class="related">' +
          sectionHead("Complete the look", "Wear it with", "Pieces that share the same quiet line.", "/shop", "View all") +
          productGridHtml(related) +
        "</section>" +
      "</div>";
    paintPdp();
    updateWishButtons();
  }

  function selectPdpColor(colorId) {
    if (!state.pdp) return;
    state.pdp.colorId = colorId;
    state.pdp.size = null;
    state.pdp.qty = 1;
    state.pdp.imageIndex = 0;
    paintPdp();
  }

  function selectPdpSize(size) {
    if (!state.pdp) return;
    var color = pdpSelectedColor();
    var variant = variantFor(color, size);
    if (!variant || variant.available < 1) return;
    state.pdp.size = state.pdp.size === size ? null : size;
    state.pdp.qty = 1;
    paintPdp();
  }

  function selectPdpImage(image) {
    if (!state.pdp) return;
    var images = pdpImages();
    var index = images.indexOf(image);
    if (index < 0) return;
    state.pdp.imageIndex = index;
    paintPdpGallery();
  }

  function changePdpQty(step) {
    if (!state.pdp) return;
    var max = 10;
    var variant = pdpSelectedVariant();
    if (variant) max = clamp(variant.available, 1, 10);
    state.pdp.qty = clamp(state.pdp.qty + step, 1, max);
    var info = $("#pdp-info");
    if (info) {
      info.innerHTML = pdpInfoHtml();
      updateWishButtons();
    }
  }

  function showPdpWarning(message) {
    var note = $("#pdp-size-note");
    if (note) {
      note.textContent = message;
      note.classList.add("warn");
    }
  }

  function addPdpToBag() {
    if (!state.pdp) return;
    if (!state.pdp.size) {
      showPdpWarning("Please select a size before adding to your bag.");
      toast("Please select a size.", "error");
      return;
    }
    var color = pdpSelectedColor();
    addToCart(state.pdp.product, color.id, state.pdp.size, state.pdp.qty);
    state.pdp.qty = 1;
    var info = $("#pdp-info");
    if (info) {
      info.innerHTML = pdpInfoHtml();
      updateWishButtons();
    }
  }

  /* -----------------------------------------------------------------------
     Quick view
     ----------------------------------------------------------------------- */

  function quickMarkup() {
    var quick = state.quick;
    if (!quick) return "";
    var product = quick.product;
    var color = findColor(product, quick.colorId);
    var images = colorImages(product, color);
    var sizes = product.sizes || [];
    return '<button class="modal-close" type="button" data-act="close-modal" aria-label="Close quick view">✕</button>' +
      '<div class="modal-media"><button class="modal-media-btn" type="button" data-act="open-quick-lightbox" data-index="0" aria-label="View ' + attr(product.name) + ' photo in full screen"><img src="' + attr(images[0]) + '" alt="' + attr(product.name) + '"></button></div>' +
      '<div class="modal-body">' +
        '<p class="eyebrow">Quick view</p>' +
        '<h2 class="display">' + esc(product.name) + "</h2>" +
        '<p class="price">' + money(product.currentPrice || product.price) + "</p>" +
        '<p class="desc">' + esc(product.description) + "</p>" +
        '<div class="option-head"><span class="option-label">Colour</span><span class="option-value">' + esc(color ? color.name : "") + "</span></div>" +
        '<div class="color-options">' + (product.colors || []).map(function (item) {
          return '<button class="color-option' + (String(item.id) === String(quick.colorId) ? " is-active" : "") + (item.available < 1 ? " is-soldout" : "") + '" type="button" data-act="quick-color" data-color="' + attr(item.id) + '">' +
            '<span class="chip" style="background:' + attr(item.hex) + '"></span>' + esc(item.name) +
          "</button>";
        }).join("") + "</div>" +
        '<div class="option-head"><span class="option-label">Size</span><span class="option-value">' + esc(quick.size || "Select") + "</span></div>" +
        '<div class="size-options">' + sizes.map(function (size) {
          var variant = variantFor(color, size.name);
          var disabled = !variant || variant.available < 1;
          return '<button class="size-option' + (quick.size === size.name ? " is-active" : "") + '" type="button" data-act="quick-size" data-size="' + attr(size.name) + '" ' + (disabled ? "disabled" : "") + ">" + esc(size.name) + "</button>";
        }).join("") + "</div>" +
        '<div class="modal-actions">' +
          '<button class="btn" type="button" data-act="add-quick">Add to bag</button>' +
          '<a class="btn ghost" href="/product/' + attr(product.slug) + '">Full details</a>' +
        "</div>" +
      "</div>";
  }

  function paintQuick() {
    var card = $(".modal-card");
    if (!card) return;
    card.innerHTML = quickMarkup();
  }

  function openQuickView(slug) {
    var product = findProduct(slug);
    if (!product) return;
    var color = defaultColor(product);
    state.quick = { product: product, colorId: color ? color.id : null, size: null };
    openModal("");
    paintQuick();
  }

  function selectQuickColor(colorId) {
    if (!state.quick) return;
    state.quick.colorId = colorId;
    state.quick.size = null;
    paintQuick();
  }

  function selectQuickSize(size) {
    if (!state.quick) return;
    var color = findColor(state.quick.product, state.quick.colorId);
    var variant = variantFor(color, size);
    if (!variant || variant.available < 1) return;
    state.quick.size = state.quick.size === size ? null : size;
    paintQuick();
  }

  function addQuickToBag() {
    if (!state.quick) return;
    if (!state.quick.size) {
      toast("Please select a size.", "error");
      return;
    }
    var color = findColor(state.quick.product, state.quick.colorId);
    var product = state.quick.product;
    var size = state.quick.size;
    closeModal();
    addToCart(product, color.id, size, 1);
  }

  /* -----------------------------------------------------------------------
     Wishlist
     ----------------------------------------------------------------------- */

  function renderWishlist(root) {
    document.title = "Wishlist — ROVA SHOP";
    var products = state.wishlist.map(function (id) { return findProduct(id); }).filter(Boolean);
    root.innerHTML =
      '<section class="page-head">' +
        '<div class="wrap">' +
          '<p class="eyebrow">Saved for later</p>' +
          '<h1 class="display">Your wishlist</h1>' +
          '<p>Pieces you are considering. They stay here on this device until you remove them.</p>' +
        "</div>" +
      "</section>" +
      '<div class="wrap">' +
        (products.length
          ? productGridHtml(products)
          : '<div class="empty-state"><h2>Your wishlist is empty</h2><p>Tap the heart on any piece to keep it here while you decide.</p><a class="btn ghost" href="/shop">Discover the collection</a></div>') +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Cart page
     ----------------------------------------------------------------------- */

  function cartLineHtml(item) {
    return '<div class="cart-line">' +
      '<a class="cart-line-img" href="/product/' + attr(item.slug) + '"><img src="' + attr(item.image) + '" alt="' + attr(item.name) + '" loading="lazy"></a>' +
      '<div class="cart-line-info">' +
        '<a class="cart-line-name" href="/product/' + attr(item.slug) + '">' + esc(item.name) + "</a>" +
        '<span class="cart-line-meta">' + esc(item.colorName) + " · Size " + esc(item.size) + (item.sku ? " · " + esc(item.sku) : "") + "</span>" +
        '<div class="cart-line-actions">' +
          '<span class="qty-stepper" style="border:0">' +
            '<button type="button" data-act="cart-dec" data-key="' + attr(item.key) + '" aria-label="Decrease quantity">−</button>' +
            "<span>" + Number(item.qty) + "</span>" +
            '<button type="button" data-act="cart-inc" data-key="' + attr(item.key) + '" aria-label="Increase quantity">+</button>' +
          "</span>" +
          '<button class="text-link" type="button" data-act="cart-remove" data-key="' + attr(item.key) + '" style="font-size:9px;letter-spacing:.12em;text-transform:uppercase;color:var(--grey)">Remove</button>' +
        "</div>" +
      "</div>" +
      '<div class="cart-line-price">' + money((Number(item.price) || 0) * (Number(item.qty) || 0)) + "</div>" +
    "</div>";
  }

  function renderCart(root) {
    document.title = "Shopping bag — ROVA SHOP";
    var count = cartItemCount();
    var subtotal = cartSubtotal();
    var freeOver = state.delivery ? Number(state.delivery.freeOver) || 0 : 0;
    var remaining = Math.max(0, freeOver - subtotal);
    root.innerHTML =
      '<section class="page-head">' +
        '<div class="wrap">' +
          '<p class="eyebrow">Your selection</p>' +
          '<h1 class="display">Shopping bag</h1>' +
          '<p>' + (count ? (count === 1 ? "One piece" : count + " pieces") + " reserved in your bag. Complete your order with cash on delivery." : "Your bag is waiting for its first piece.") + "</p>" +
        "</div>" +
      "</section>" +
      '<div class="wrap">' +
        (!state.cart.length
          ? '<div class="empty-state"><h2>Your bag is empty</h2><p>Begin with a considered piece from the collection.</p><a class="btn ghost" href="/shop">Discover the collection</a></div>'
          : '<div class="cart-layout">' +
              '<div class="cart-lines">' + state.cart.map(cartLineHtml).join("") + "</div>" +
              '<aside class="summary-card">' +
                "<h2>Order summary</h2>" +
                '<div class="summary-rows">' +
                  '<div class="summary-row"><span>Subtotal</span><span>' + money(subtotal) + "</span></div>" +
                  '<div class="summary-row muted"><span>Delivery</span><span>Calculated at checkout</span></div>' +
                  (freeOver ? '<div class="summary-row muted"><span>Complimentary delivery</span><span>Over ' + money(freeOver) + "</span></div>" : "") +
                  '<div class="summary-row total"><span>Estimated total</span><span>' + money(subtotal) + "</span></div>" +
                "</div>" +
                '<p class="summary-note">' +
                  (freeOver && remaining > 0 ? "Add " + money(remaining) + " to unlock complimentary delivery. " : (freeOver ? "Your order qualifies for complimentary delivery. " : "")) +
                  "Cash on delivery is available across all 58 wilayas." +
                "</p>" +
                '<a class="btn" href="/checkout">Proceed to checkout</a>' +
                '<a class="summary-continue" href="/shop">Continue shopping</a>' +
              "</aside>" +
            "</div>") +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Checkout
     ----------------------------------------------------------------------- */

  function wilayas() {
    return state.delivery && state.delivery.wilayas ? state.delivery.wilayas : [];
  }

  function findWilaya(code) {
    var list = wilayas();
    for (var i = 0; i < list.length; i += 1) {
      if (String(list[i].code) === String(code)) return list[i];
    }
    return null;
  }

  function zoneOf(wilaya) {
    return wilaya && wilaya.zone ? wilaya.zone : null;
  }

  function methodEnabled(wilaya, method) {
    var zone = zoneOf(wilaya);
    if (!zone || !zone.active) return false;
    if (method === "home" && !zone.homeEnabled) return false;
    if (method === "desk" && !zone.deskEnabled) return false;
    return communesFor(wilaya, method).length > 0;
  }

  function communesFor(wilaya, method) {
    if (!wilaya || !wilaya.communes) return [];
    return wilaya.communes.filter(function (commune) {
      return method === "desk" ? commune.desk : commune.home;
    });
  }

  function methodFee(wilaya, method) {
    var zone = zoneOf(wilaya);
    if (!zone) return 0;
    return Number(method === "desk" ? zone.deskFee : zone.homeFee) || 0;
  }

  function freeDeliveryOver() {
    if (state.delivery) return Number(state.delivery.freeOver) || 0;
    return Number(state.settings.free_delivery_over) || 0;
  }

  function checkoutFee() {
    if (!state.checkout) return 0;
    var wilaya = findWilaya(state.checkout.wilaya);
    if (!wilaya) return 0;
    if (cartSubtotal() >= freeDeliveryOver() && freeDeliveryOver() > 0) return 0;
    return methodFee(wilaya, state.checkout.method);
  }

  function deliveryChoiceHtml(wilaya, method) {
    var free = cartSubtotal() >= freeDeliveryOver() && freeDeliveryOver() > 0;
    var homeAvailable = methodEnabled(wilaya, "home");
    var deskAvailable = methodEnabled(wilaya, "desk");
    var homeFee = methodFee(wilaya, "home");
    var deskFee = methodFee(wilaya, "desk");
    function card(type, label, description, fee, available) {
      var checked = method === type && available;
      return '<label class="method-card' + (checked ? " is-active" : "") + (available ? "" : " is-disabled") + '">' +
        '<input type="radio" name="deliveryType" value="' + type + '" ' + (checked ? "checked" : "") + " " + (available ? "" : "disabled") + ">" +
        '<span class="method-radio" aria-hidden="true"></span>' +
        "<span>" +
          '<span class="method-name">' + esc(label) + "</span>" +
          '<span class="method-price">' + (available ? (free ? "Complimentary" : money(fee)) : "Unavailable") + "</span>" +
          '<span class="method-desc">' + esc(description) + "</span>" +
        "</span>" +
      "</label>";
    }
    return card("home", "Home delivery", "To your door, across " + (wilaya ? wilaya.name : "Algeria") + ".", homeFee, homeAvailable) +
      card("desk", "Stop Desk", "Collect from a partner desk in your commune.", deskFee, deskAvailable);
  }

  function communeOptionsHtml(wilaya, method, selected) {
    var list = communesFor(wilaya, method);
    if (!list.length) {
      return '<option value="">No commune available for this method</option>';
    }
    return '<option value="">Select a commune</option>' + list.map(function (commune) {
      return '<option value="' + attr(commune.name) + '"' + (commune.name === selected ? " selected" : "") + ">" + esc(commune.name) + (commune.nameAr ? " — " + esc(commune.nameAr) : "") + "</option>";
    }).join("");
  }

  function checkoutItemHtml(item) {
    return '<div class="checkout-item">' +
      '<div class="checkout-item-img"><img src="' + attr(item.image) + '" alt="' + attr(item.name) + '" loading="lazy"></div>' +
      "<div>" +
        '<div class="checkout-item-name">' + esc(item.name) + "</div>" +
        '<div class="checkout-item-meta">' + esc(item.colorName) + " · " + esc(item.size) + " · ×" + Number(item.qty) + "</div>" +
      "</div>" +
      '<span class="checkout-item-price">' + money((Number(item.price) || 0) * (Number(item.qty) || 0)) + "</span>" +
    "</div>";
  }

  function checkoutDraft() {
    var draft = readJSON(CHECKOUT_KEY, {});
    return draft && typeof draft === "object" ? draft : {};
  }

  function saveCheckoutDraft() {
    if (!state.checkout) return;
    var form = $("#checkout-form");
    if (!form) return;
    function value(id) {
      var node = $("#" + id);
      return node ? node.value.trim() : "";
    }
    state.checkout.fields = {
      name: value("checkout-name"),
      phone: value("checkout-phone"),
      email: value("checkout-email"),
      wilaya: state.checkout.wilaya,
      commune: value("checkout-commune"),
      address: value("checkout-address"),
      notes: value("checkout-notes")
    };
    writeJSON(CHECKOUT_KEY, state.checkout.fields);
  }

  function cartSignature() {
    return state.cart.map(function (item) { return item.key + "x" + item.qty; }).sort().join("|");
  }

  function pendingKeyForCart() {
    var signature = cartSignature();
    var saved = readJSON("rova.pending.v1", null);
    if (saved && saved.signature === signature && saved.key) return saved.key;
    var key = uid("ord");
    writeJSON("rova.pending.v1", { signature: signature, key: key });
    return key;
  }

  function clearPendingKey() {
    writeJSON("rova.pending.v1", null);
  }

  function chooseInitialCheckout() {
    var draft = checkoutDraft();
    var list = wilayas();
    var wilaya = null;
    if (draft.wilaya) {
      wilaya = findWilaya(draft.wilaya);
      if (wilaya && !methodEnabled(wilaya, "home") && !methodEnabled(wilaya, "desk")) wilaya = null;
    }
    if (!wilaya) {
      for (var i = 0; i < list.length; i += 1) {
        if (methodEnabled(list[i], "home") || methodEnabled(list[i], "desk")) {
          wilaya = list[i];
          break;
        }
      }
    }
    if (!wilaya) wilaya = list[0] || null;
    var method = "home";
    if (!methodEnabled(wilaya, "home")) {
      method = methodEnabled(wilaya, "desk") ? "desk" : "home";
    }
    var communes = communesFor(wilaya, method);
    var commune = draft.commune || "";
    var valid = communes.some(function (item) { return item.name === commune; });
    if (!valid) commune = communes.length ? communes[0].name : "";
    return {
      fields: draft,
      wilaya: wilaya ? String(wilaya.code) : "",
      method: method,
      commune: commune,
      promo: null,
      promoError: "",
      submitting: false,
      key: pendingKeyForCart()
    };
  }

  function renderCheckout(root) {
    if (!state.cart.length) {
      navigate("/cart", { replace: true });
      return;
    }
    document.title = "Checkout — ROVA SHOP";
    state.checkout = chooseInitialCheckout();
    var draft = state.checkout.fields;
    var wilaya = findWilaya(state.checkout.wilaya);
    var method = state.checkout.method;
    var subtotal = cartSubtotal();

    root.innerHTML =
      '<section class="page-head">' +
        '<div class="wrap">' +
          '<p class="eyebrow">Secure checkout</p>' +
          '<h1 class="display">Complete your order</h1>' +
          '<p>Cash on delivery, across all 58 wilayas. No card required — pay when your order arrives.</p>' +
        "</div>" +
      "</section>" +
      '<div class="wrap">' +
        '<div class="checkout-layout">' +
          '<form class="checkout-form" id="checkout-form" novalidate>' +
            '<section class="form-section">' +
              '<div class="form-section-head"><span class="num">01</span><h2>Contact</h2></div>' +
              '<div class="field-grid">' +
                '<div class="field"><label for="checkout-name">Full name <span class="req">*</span></label><input id="checkout-name" name="name" autocomplete="name" value="' + attr(draft.name || "") + '" required><span class="field-error" id="err-name"></span></div>' +
                '<div class="field"><label for="checkout-phone">Mobile phone <span class="req">*</span></label><input id="checkout-phone" name="phone" inputmode="tel" autocomplete="tel" placeholder="0550 12 34 56" value="' + attr(draft.phone || "") + '" required><span class="field-error" id="err-phone"></span></div>' +
                '<div class="field full"><label for="checkout-email">Email (optional)</label><input id="checkout-email" name="email" type="email" autocomplete="email" value="' + attr(draft.email || "") + '"><span class="field-error" id="err-email"></span></div>' +
              "</div>" +
            "</section>" +

            '<section class="form-section">' +
              '<div class="form-section-head"><span class="num">02</span><h2>Delivery</h2></div>' +
              '<div class="field-grid">' +
                '<div class="field"><label for="checkout-wilaya">Wilaya <span class="req">*</span></label>' +
                  '<select id="checkout-wilaya" name="wilaya">' +
                    wilayas().map(function (item) {
                      var active = methodEnabled(item, "home") || methodEnabled(item, "desk");
                      return '<option value="' + attr(item.code) + '"' + (String(item.code) === state.checkout.wilaya ? " selected" : "") + (active ? "" : " disabled") + ">" + esc(item.code + " — " + item.name) + "</option>";
                    }).join("") +
                  "</select>" +
                  '<span class="field-error" id="err-wilaya"></span>' +
                "</div>" +
                '<div class="field"><label for="checkout-commune">Commune <span class="req">*</span></label>' +
                  '<select id="checkout-commune" name="commune">' + communeOptionsHtml(wilaya, method, state.checkout.commune) + "</select>" +
                  '<span class="field-error" id="err-commune"></span>' +
                "</div>" +
                '<div class="field full"><label for="checkout-address">Address <span class="req">*</span></label><input id="checkout-address" name="address" autocomplete="street-address" placeholder="Building, street, landmark" value="' + attr(draft.address || "") + '" required><span class="field-error" id="err-address"></span></div>' +
              "</div>" +
              '<div class="delivery-methods" id="delivery-methods">' + deliveryChoiceHtml(wilaya, method) + "</div>" +
              '<div class="field full" style="margin-top:16px"><label for="checkout-notes">Order note (optional)</label><textarea id="checkout-notes" name="notes" placeholder="A delivery instruction, a gift note…">' + esc(draft.notes || "") + '</textarea><span class="hint">Do not include payment details in this note.</span></div>' +
            "</section>" +

            '<section class="form-section">' +
              '<div class="form-section-head"><span class="num">03</span><h2>Payment</h2></div>' +
              '<div class="pay-card">' +
                '<span class="method-radio" aria-hidden="true" style="border-color:var(--ink)"></span>' +
                "<div><strong>Cash on delivery</strong><p>" + esc(state.settings.cod_note || "Pay in cash when your order arrives. No card required.") + "</p></div>" +
              "</div>" +
            "</section>" +
          "</form>" +

          '<aside class="checkout-side">' +
            '<div class="summary-card">' +
              "<h2>Order summary</h2>" +
              '<div class="checkout-items">' + state.cart.map(checkoutItemHtml).join("") + "</div>" +
              '<form class="promo-row" id="promo-form">' +
                '<label class="sr-only" for="promo-code">Promotion code</label>' +
                '<input id="promo-code" name="promo" placeholder="Promotion code" autocomplete="off">' +
                '<button type="submit">Apply</button>' +
              "</form>" +
              '<p class="promo-message" id="promo-message"></p>' +
              '<div class="free-shipping" id="free-shipping"></div>' +
              '<div class="summary-rows">' +
                '<div class="summary-row"><span>Subtotal</span><span id="summary-subtotal">' + money(subtotal) + "</span></div>" +
                '<div class="summary-row muted" id="summary-discount-row" hidden><span>Discount</span><span id="summary-discount">—</span></div>' +
                '<div class="summary-row muted"><span>Delivery</span><span id="summary-delivery">—</span></div>' +
                '<div class="summary-row total"><span>Total</span><span id="summary-total">' + money(subtotal) + "</span></div>" +
              "</div>" +
              '<p class="summary-note">' + esc(state.settings.delivery_note || "Delivery is typically 2–5 working days after confirmation.") + "</p>" +
              '<div class="checkout-error" id="checkout-error" hidden></div>' +
              '<button class="btn" type="submit" form="checkout-form" id="place-order">Place order · Cash on delivery</button>' +
              '<p class="secure-note">' + svg("lock") + " Your details stay private</p>" +
            "</div>" +
          "</aside>" +
        "</div>" +
      "</div>";
    updateCheckoutSummary();
  }

  function updateCheckoutSummary() {
    if (!state.checkout) return;
    var subtotal = cartSubtotal();
    var promo = state.checkout.promo;
    var discount = promo ? Number(promo.discount) || 0 : 0;
    var fee = checkoutFee();
    var freeOver = freeDeliveryOver();
    var remaining = Math.max(0, freeOver - subtotal);
    var total = Math.max(0, subtotal - discount) + fee;

    var subtotalNode = $("#summary-subtotal");
    var discountNode = $("#summary-discount");
    var discountRow = $("#summary-discount-row");
    var deliveryNode = $("#summary-delivery");
    var totalNode = $("#summary-total");
    var freeNode = $("#free-shipping");
    var message = $("#promo-message");

    if (subtotalNode) subtotalNode.textContent = money(subtotal);
    if (discountNode) discountNode.textContent = "−" + money(discount);
    if (discountRow) discountRow.hidden = discount <= 0;
    if (deliveryNode) deliveryNode.textContent = fee > 0 ? money(fee) : "Complimentary";
    if (totalNode) totalNode.textContent = money(total);
    if (freeNode) {
      freeNode.innerHTML = freeOver
        ? (remaining > 0
          ? "Add <strong>" + money(remaining) + "</strong> for complimentary delivery."
          : "<strong>Complimentary delivery</strong> has been applied.")
        : "Delivery is calculated from your wilaya.";
    }
    if (message) {
      if (promo) {
        message.className = "promo-message";
        message.textContent = promo.code + " applied — " + money(discount) + " off.";
      } else if (state.checkout.promoError) {
        message.className = "promo-message error";
        message.textContent = state.checkout.promoError;
      } else {
        message.className = "promo-message";
        message.textContent = "";
      }
    }
    var button = $("#place-order");
    if (button && !state.checkout.submitting) {
      button.textContent = "Place order · " + money(total);
    }
  }

  function refreshCheckoutDelivery() {
    if (!state.checkout) return;
    var wilaya = findWilaya(state.checkout.wilaya);
    var method = state.checkout.method;
    var communes = communesFor(wilaya, method);
    var selected = state.checkout.commune;
    if (!communes.some(function (item) { return item.name === selected; })) {
      selected = communes.length ? communes[0].name : "";
      state.checkout.commune = selected;
    }
    var communeSelect = $("#checkout-commune");
    if (communeSelect) communeSelect.innerHTML = communeOptionsHtml(wilaya, method, selected);
    var methods = $("#delivery-methods");
    if (methods) methods.innerHTML = deliveryChoiceHtml(wilaya, method);
    updateCheckoutSummary();
    saveCheckoutDraft();
  }

  function onCheckoutWilayaChange(value) {
    if (!state.checkout) return;
    var wilaya = findWilaya(value);
    if (!wilaya) return;
    state.checkout.wilaya = String(wilaya.code);
    if (!methodEnabled(wilaya, state.checkout.method)) {
      state.checkout.method = methodEnabled(wilaya, "home") ? "home" : (methodEnabled(wilaya, "desk") ? "desk" : "home");
    }
    state.checkout.commune = "";
    refreshCheckoutDelivery();
  }

  function onCheckoutMethodChange(value) {
    if (!state.checkout) return;
    state.checkout.method = value === "desk" ? "desk" : "home";
    $$("#delivery-methods .method-card").forEach(function (card) {
      var input = card.querySelector("input");
      card.classList.toggle("is-active", Boolean(input && input.checked));
    });
    refreshCheckoutDelivery();
  }

  function applyPromo() {
    if (!state.checkout) return;
    var input = $("#promo-code");
    var code = input ? input.value.trim().toUpperCase() : "";
    if (!code) {
      clearPromo();
      return;
    }
    var button = $("#promo-form button");
    if (button) button.disabled = true;
    api("/api/promo?code=" + encodeURIComponent(code) + "&subtotal=" + encodeURIComponent(String(cartSubtotal())))
      .then(function (body) {
        state.checkout.promo = body.promo;
        state.checkout.promoError = body.promo ? "" : "This promotion code is not valid.";
      })
      .catch(function (error) {
        state.checkout.promo = null;
        state.checkout.promoError = errorMessage(error);
      })
      .then(function () {
        if (button) button.disabled = false;
        updateCheckoutSummary();
      });
  }

  function clearPromo() {
    if (!state.checkout) return;
    state.checkout.promo = null;
    state.checkout.promoError = "";
    var input = $("#promo-code");
    if (input) input.value = "";
    updateCheckoutSummary();
  }

  function setFieldError(id, message) {
    var node = $("#err-" + id);
    if (node) node.textContent = message || "";
  }

  function validateCheckout() {
    var fields = {
      name: ($("#checkout-name") ? $("#checkout-name").value.trim() : ""),
      phone: normPhone($("#checkout-phone") ? $("#checkout-phone").value : ""),
      email: ($("#checkout-email") ? $("#checkout-email").value.trim() : ""),
      address: ($("#checkout-address") ? $("#checkout-address").value.trim() : ""),
      notes: ($("#checkout-notes") ? $("#checkout-notes").value.trim() : "")
    };
    var wilaya = findWilaya(state.checkout ? state.checkout.wilaya : "");
    var commune = state.checkout ? state.checkout.commune : "";
    var method = state.checkout ? state.checkout.method : "home";
    var valid = true;
    var firstFocus = null;

    ["name", "phone", "email", "address"].forEach(function (key) { setFieldError(key, ""); });
    setFieldError("wilaya", "");
    setFieldError("commune", "");

    if (fields.name.length < 2 || /^[\d\s]+$/.test(fields.name)) {
      setFieldError("name", "Please enter your full name.");
      valid = false;
      firstFocus = firstFocus || "checkout-name";
    }
    if (!/^0[5-7]\d{8}$/.test(fields.phone)) {
      setFieldError("phone", "Enter a valid Algerian mobile number.");
      valid = false;
      firstFocus = firstFocus || "checkout-phone";
    }
    if (fields.email && !/^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$/.test(fields.email)) {
      setFieldError("email", "Please check this email address.");
      valid = false;
      firstFocus = firstFocus || "checkout-email";
    }
    if (!wilaya || !methodEnabled(wilaya, method)) {
      setFieldError("wilaya", "Delivery is not available for this wilaya and method.");
      valid = false;
      firstFocus = firstFocus || "checkout-wilaya";
    }
    if (!commune || !communesFor(wilaya, method).some(function (item) { return item.name === commune; })) {
      setFieldError("commune", "Please choose an available commune.");
      valid = false;
      firstFocus = firstFocus || "checkout-commune";
    }
    if (fields.address.length < 5) {
      setFieldError("address", "Please enter a complete address.");
      valid = false;
      firstFocus = firstFocus || "checkout-address";
    }
    if (!state.cart.length) {
      showCheckoutError("Your bag is empty. Add a piece before checking out.");
      valid = false;
    }
    if (!valid && firstFocus) {
      var node = $("#" + firstFocus);
      if (node) node.focus();
    }
    return {
      valid: valid,
      customer: { name: fields.name, phone: fields.phone, email: fields.email },
      wilayaCode: wilaya ? String(wilaya.code) : "",
      commune: commune,
      address: fields.address,
      notes: fields.notes,
      promoCode: state.checkout && state.checkout.promo ? state.checkout.promo.code : "",
      deliveryType: method
    };
  }

  function showCheckoutError(message) {
    var node = $("#checkout-error");
    if (!node) return;
    node.textContent = message || "";
    node.hidden = !message;
  }

  function placeOrder() {
    if (!state.checkout || state.checkout.submitting) return;
    var result = validateCheckout();
    if (!result.valid) {
      showCheckoutError("Please review the highlighted fields.");
      return;
    }
    showCheckoutError("");
    saveCheckoutDraft();
    state.checkout.submitting = true;
    var button = $("#place-order");
    if (button) {
      button.disabled = true;
      button.textContent = "Placing order…";
    }
    var payload = {
      customer: result.customer,
      wilayaCode: result.wilayaCode,
      commune: result.commune,
      address: result.address,
      deliveryType: result.deliveryType,
      notes: result.notes,
      promoCode: result.promoCode,
      idempotencyKey: state.checkout.key,
      items: state.cart.map(function (item) {
        return {
          productId: item.productId,
          colorId: item.colorId,
          size: item.size,
          qty: item.qty
        };
      })
    };

    api("/api/orders", { method: "POST", body: payload })
      .then(function (body) {
        var order = body.order;
        rememberOrder(order);
        clearPendingKey();
        writeJSON(CHECKOUT_KEY, {
          name: result.customer.name,
          phone: result.customer.phone,
          email: result.customer.email,
          wilaya: result.wilayaCode,
          commune: result.commune,
          address: result.address,
          notes: result.notes
        });
        clearCart();
        state.checkout = null;
        navigate("/order/" + encodeURIComponent(order.ref), { replace: true });
      })
      .catch(function (error) {
        state.checkout.submitting = false;
        if (button) {
          button.disabled = false;
          updateCheckoutSummary();
        }
        showCheckoutError(errorMessage(error));
        if (["out_of_stock", "variant_unavailable", "product_unavailable", "color_unavailable", "size_unavailable"].indexOf(error.code) !== -1) {
          loadCatalog().then(function () {
            renderRoute({ keepScroll: true });
          }).catch(function () { /* keep current view */ });
        }
      });
  }

  /* -----------------------------------------------------------------------
     Order confirmation
     ----------------------------------------------------------------------- */

  function rememberOrder(order) {
    if (!order || !order.ref) return;
    var saved = readJSON(ORDERS_KEY, {});
    saved[order.ref] = order;
    var keys = Object.keys(saved);
    if (keys.length > 8) {
      keys.slice(0, keys.length - 8).forEach(function (key) { delete saved[key]; });
    }
    writeJSON(ORDERS_KEY, saved);
    state.lastOrder = order;
  }

  function rememberedOrder(ref) {
    var saved = readJSON(ORDERS_KEY, {});
    return saved[ref] || null;
  }

  function renderOrderSuccess(root, ref) {
    document.title = "Order received — ROVA SHOP";
    var order = rememberedOrder(ref);
    var name = order && order.customerName ? order.customerName.split(" ")[0] : "";
    var trackHref = "/track?ref=" + encodeURIComponent(ref);
    root.innerHTML =
      '<div class="wrap">' +
        '<section class="order-success">' +
          '<div class="success-mark">' + svg("check") + "</div>" +
          '<p class="eyebrow">Order received</p>' +
          '<h1 class="display">' + (name ? "Thank you, " + esc(name) + "." : "Thank you for your order.") + "</h1>" +
          "<p>Your order has been received and our team will confirm it shortly. Payment is in cash on delivery — no card is charged now.</p>" +
          '<div class="order-ref-card">' +
            '<div><span class="label">Your order number</span><strong>' + esc(ref.toUpperCase()) + "</strong></div>" +
            '<button class="text-link" type="button" data-act="copy-ref" data-value="' + attr(ref.toUpperCase()) + '" style="font-size:9px;letter-spacing:.12em;text-transform:uppercase;align-self:flex-end">Copy</button>' +
          "</div>" +
          (order
            ? '<div class="summary-rows" style="max-width:460px;margin:0 auto 26px;text-align:left">' +
                '<div class="summary-row"><span>Total</span><span>' + money(order.total) + "</span></div>" +
                '<div class="summary-row muted"><span>Delivery</span><span>' + (order.deliveryType === "desk" ? "Stop Desk" : "Home") + " · " + esc(order.wilayaName || "") + (order.deliveryFee ? " · " + money(order.deliveryFee) : " · Complimentary") + "</span></div>" +
                '<div class="summary-row muted"><span>Placed</span><span>' + esc(formatDay(order.createdAt)) + "</span></div>" +
              "</div>"
            : "<p>Keep your order number safe. Use it with your phone number to follow every step.</p>") +
          '<div class="order-success-actions">' +
            '<a class="btn" href="' + attr(trackHref) + '">Track my order</a>' +
            '<a class="btn ghost" href="/shop">Continue shopping</a>' +
          "</div>" +
          '<p style="margin-top:26px;font-size:11px;color:var(--grey)">Questions? Message us on WhatsApp or call ' + esc(state.settings.phone || "") + ".</p>" +
        "</section>" +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Tracking
     ----------------------------------------------------------------------- */

  function trackingImage(item) {
    var product = findProduct(item.productId);
    if (!product) return "/images/editorial/look-ivory.jpg";
    var color = null;
    for (var i = 0; i < (product.colors || []).length; i += 1) {
      if (product.colors[i].name === item.color) {
        color = product.colors[i];
        break;
      }
    }
    return colorImages(product, color)[0];
  }

  function trackingResultHtml(order) {
    var steps = order.steps || [];
    return '<div class="track-result-head">' +
        "<div>" +
          '<p class="eyebrow">Order ' + esc(order.ref) + "</p>" +
          "<h2>" + esc(order.statusLabel || order.status) + "</h2>" +
          "<p>Placed " + esc(formatDay(order.createdAt)) + " · " + esc(order.items.length) + (order.items.length === 1 ? " piece" : " pieces") + "</p>" +
        "</div>" +
        '<span class="status-badge ' + attr(order.status) + '">' + esc(order.statusLabel || order.status) + "</span>" +
      "</div>" +
      (order.status === "cancelled" || order.status === "returned"
        ? '<div class="checkout-error" style="margin:18px 24px 0">' + (order.status === "cancelled" ? "This order was cancelled. Contact us if you need help placing a new order." : "This order was returned. Stock has been restored and our team can help with a replacement.") + "</div>"
        : "") +
      '<div class="track-steps">' + steps.map(function (step) {
        return '<div class="track-step' + (step.done ? " done" : "") + (step.current ? " current" : "") + '">' +
          '<span class="track-dot"></span>' +
          "<span>" + esc(step.label) + "</span>" +
        "</div>";
      }).join("") + "</div>" +
      '<div class="track-detail">' +
        '<div class="track-block">' +
          "<h3>Your pieces</h3>" +
          order.items.map(function (item) {
            return '<div class="track-item">' +
              '<img src="' + attr(trackingImage(item)) + '" alt="' + attr(item.name) + '" loading="lazy">' +
              '<div><div class="track-item-name">' + esc(item.name) + "</div><small>" + esc(item.color) + " · " + esc(item.size) + " · ×" + item.qty + "</small></div>" +
              "<span>" + money(item.lineTotal) + "</span>" +
            "</div>";
          }).join("") +
          '<div class="summary-rows" style="padding-top:16px;border-bottom:0">' +
            '<div class="summary-row"><span>Subtotal</span><span>' + money(order.subtotal) + "</span></div>" +
            (order.discount ? '<div class="summary-row muted"><span>Discount' + (order.promoCode ? " · " + esc(order.promoCode) : "") + "</span><span>−" + money(order.discount) + "</span></div>" : "") +
            '<div class="summary-row muted"><span>Delivery</span><span>' + (order.deliveryFee ? money(order.deliveryFee) : "Complimentary") + "</span></div>" +
            '<div class="summary-row total"><span>Total</span><span>' + money(order.total) + "</span></div>" +
          "</div>" +
        "</div>" +
        '<div class="track-block">' +
          "<h3>Delivery</h3>" +
          '<div class="track-line"><span>Wilaya</span><span>' + esc(order.wilayaName) + "</span></div>" +
          '<div class="track-line"><span>Commune</span><span>' + esc(order.commune) + "</span></div>" +
          '<div class="track-line"><span>Method</span><span>' + (order.deliveryType === "desk" ? "Stop Desk" : "Home delivery") + "</span></div>" +
          '<div class="track-line"><span>Phone</span><span>' + esc(order.phone) + "</span></div>" +
          (order.carrier ? '<div class="track-line"><span>Carrier</span><span>' + esc(order.carrier.name) + "</span></div>" : "") +
          (order.trackingNumber ? '<div class="track-line"><span>Tracking</span><span>' + esc(order.trackingNumber) + "</span></div>" : "") +
          '<div class="track-line"><span>Payment</span><span>Cash on delivery</span></div>' +
        "</div>" +
      "</div>" +
      '<div class="track-events">' +
        "<h3>Order history</h3>" +
        (order.events && order.events.length
          ? order.events.map(function (event) {
              return '<div class="track-event"><time>' + esc(formatDate(event.date)) + "</time><span><strong>" + esc(event.label) + "</strong>" + (event.note ? " — " + esc(event.note) : "") + "</span></div>";
            }).join("")
          : '<div class="track-event"><time>—</time><span>No updates yet.</span></div>') +
      "</div>";
  }

  function renderTrack(root, prefillRef) {
    document.title = "Track my order — ROVA SHOP";
    root.innerHTML =
      '<section class="page-head">' +
        '<div class="wrap">' +
          '<p class="eyebrow">Client care</p>' +
          '<h1 class="display">Track my order</h1>' +
          '<p>Enter the order number from your confirmation together with the mobile number used at checkout. We will never show another client’s order.</p>' +
        "</div>" +
      "</section>" +
      '<div class="wrap">' +
        '<div class="track-shell">' +
          '<form class="track-form" id="track-form" novalidate>' +
            '<div class="field"><label for="track-ref">Order number</label><input id="track-ref" name="ref" autocomplete="off" placeholder="RV260101-ABCDE" value="' + attr(prefillRef || "") + '"></div>' +
            '<div class="field"><label for="track-phone">Mobile phone</label><input id="track-phone" name="phone" inputmode="tel" autocomplete="tel" placeholder="0550 12 34 56"></div>' +
            '<button class="btn" type="submit" id="track-submit">Track order</button>' +
          "</form>" +
          '<div class="checkout-error" id="track-error" hidden style="margin-top:18px"></div>' +
          '<div id="track-result"></div>' +
          '<div class="track-help"><span>Need a hand with an existing order?</span><a href="https://wa.me/' + attr(digits(state.settings.whatsapp || "213540602019")) + '" target="_blank" rel="noopener">Message the studio →</a></div>' +
        "</div>" +
      "</div>";
  }

  function handleTrackSubmit(event) {
    event.preventDefault();
    var refInput = $("#track-ref");
    var phoneInput = $("#track-phone");
    var errorNode = $("#track-error");
    var resultNode = $("#track-result");
    var button = $("#track-submit");
    var ref = refInput ? refInput.value.trim() : "";
    var phone = normPhone(phoneInput ? phoneInput.value : "");
    if (!ref || !phone) {
      if (errorNode) {
        errorNode.textContent = "Enter your order number and the phone number used at checkout.";
        errorNode.hidden = false;
      }
      return;
    }
    if (!/^0[5-7]\d{8}$/.test(phone)) {
      if (errorNode) {
        errorNode.textContent = "Enter a valid Algerian mobile number.";
        errorNode.hidden = false;
      }
      return;
    }
    if (errorNode) errorNode.hidden = true;
    if (button) {
      button.disabled = true;
      button.textContent = "Checking…";
    }
    if (resultNode) resultNode.innerHTML = '<p style="padding:30px 0;color:var(--grey)">Looking up your order…</p>';
    api("/api/track", { method: "POST", body: { ref: ref, phone: phone } })
      .then(function (body) {
        if (resultNode) resultNode.innerHTML = trackingResultHtml(body.order);
      })
      .catch(function (error) {
        if (resultNode) resultNode.innerHTML = "";
        if (errorNode) {
          errorNode.textContent = trackError(error);
          errorNode.hidden = false;
        }
      })
      .then(function () {
        if (button) {
          button.disabled = false;
          button.textContent = "Track order";
        }
      });
  }

  /* -----------------------------------------------------------------------
     About
     ----------------------------------------------------------------------- */

  function renderAbout(root) {
    document.title = "The House — ROVA SHOP";
    root.innerHTML =
      '<div class="wrap">' +
        '<section class="about-hero">' +
          '<div data-reveal>' +
            '<p class="eyebrow">The studio</p>' +
            '<h1 class="display">Elegance, considered.</h1>' +
            "<p>ROVA SHOP is a small, modern wardrobe house built around three essentials: a coat, a trouser, a boot. We design slowly, in a restrained palette, with an insistence on line, proportion and finish.</p>" +
            "<p style=\"margin-top:14px\">Every piece is made to be worn often — over tailoring, under a coat, from morning into evening. We deliver across all 58 wilayas of Algeria with cash on delivery, so choosing well is simple.</p>" +
          "</div>" +
          '<img src="/images/editorial/story.jpg" alt="The ROVA studio" data-reveal data-delay="1">' +
        "</section>" +

        '<section class="about-values" data-reveal>' +
          '<div class="about-value"><span class="num">01</span><h3>Considered design</h3><p>Fewer pieces, better made. Each silhouette is refined until it feels inevitable.</p></div>' +
          '<div class="about-value"><span class="num">02</span><h3>Honest materials</h3><p>Soft wool blends, fluid tailoring cloth and leather chosen for how they age.</p></div>' +
          '<div class="about-value"><span class="num">03</span><h3>Delivered with care</h3><p>Cash on delivery in every wilaya, with a real person on the other end of the phone.</p></div>' +
        "</section>" +

        '<section class="section" id="delivery">' +
          '<div class="story">' +
            '<div class="story-media" data-reveal><div class="main-img"><img src="/images/editorial/look-ivory.jpg" alt="An ivory look" loading="lazy"></div></div>' +
            '<div class="story-copy" data-reveal data-delay="1">' +
              '<p class="eyebrow">Delivery &amp; returns</p>' +
              '<h2 class="display">From our studio to your door.</h2>' +
              "<p>" + esc(state.settings.delivery_note || "Delivery is typically 2–5 working days after confirmation.") + " Choose home delivery or collect from a Stop Desk in your commune. Delivery fees are shown clearly at checkout before you confirm.</p>" +
              '<ul class="story-values">' +
                "<li><span>Coverage</span><span>All 58 wilayas</span></li>" +
                "<li><span>Payment</span><span>Cash on delivery</span></li>" +
                "<li><span>Returns</span><span>" + esc(state.settings.return_window || "14 days") + "</span></li>" +
                "<li><span>Free delivery</span><span>Orders over " + money(freeDeliveryOver()) + "</span></li>" +
              "</ul>" +
            "</div>" +
          "</div>" +
        "</section>" +

        '<section class="section" id="size-fit" style="padding-top:0">' +
          '<div class="story">' +
            '<div class="story-copy" data-reveal>' +
              '<p class="eyebrow">Size &amp; fit</p>' +
              '<h2 class="display">A close, considered fit.</h2>' +
              "<p>Our coats are cut to layer over knitwear; if you are between sizes, take the larger size. Trousers sit at the natural waist with a clean straight leg — take your usual size, or the smaller size if you prefer a closer line. Boots fit true to size.</p>" +
              '<ul class="story-values">' +
                "<li><span>Coats</span><span>S · M · L · XL</span></li>" +
                "<li><span>Trousers</span><span>36 – 44</span></li>" +
                "<li><span>Boots</span><span>36 – 41</span></li>" +
              "</ul>" +
            "</div>" +
            '<div class="story-media" data-reveal data-delay="1"><div class="main-img"><img src="/images/editorial/trousers.jpg" alt="Tailored trousers" loading="lazy"></div></div>' +
          "</div>" +
        "</section>" +

        '<section class="section alt" id="contact" style="margin-inline:calc(var(--pad) * -1);padding-inline:var(--pad)">' +
          '<div class="wrap" style="text-align:center">' +
            '<p class="eyebrow">Client care</p>' +
            '<h2 class="display" style="font-size:clamp(2rem,4vw,3.6rem);margin:14px 0 18px">A real person, always.</h2>' +
            '<p style="color:var(--grey);max-width:48ch;margin:0 auto 28px">Questions about fit, delivery or an existing order? Write to us or send a message on WhatsApp — we answer Sunday to Thursday.</p>' +
            '<div class="order-success-actions"><a class="btn" href="/track">Track an order</a><a class="btn ghost" href="mailto:' + attr(state.settings.email || "bonjour@rova.dz") + '">Email the studio</a></div>' +
          "</div>" +
        "</section>" +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Not found
     ----------------------------------------------------------------------- */

  function renderNotFound(root) {
    document.title = "Page not found — ROVA SHOP";
    root.innerHTML =
      '<div class="wrap">' +
        '<div class="error-page">' +
          '<p class="eyebrow">404</p>' +
          '<h1 class="display">Lost in the shop.</h1>' +
          "<p>The page you are looking for has moved, or never existed. Return to the collection and begin again.</p>" +
          '<div class="order-success-actions"><a class="btn" href="/shop">Discover the collection</a><a class="btn ghost" href="/">Return home</a></div>' +
        "</div>" +
      "</div>";
  }

  /* -----------------------------------------------------------------------
     Route dispatch
     ----------------------------------------------------------------------- */

  function renderRoute(options) {
    options = options || {};
    var root = $("#app");
    if (!root) return;
    if (state.loading) return;
    if (!state.catalog) {
      renderLoadError(root);
      return;
    }
    var path = currentPath();
    var parts = path.split("/").filter(Boolean);

    if (path === "/" || path === "") {
      document.title = "ROVA SHOP — Elegance Is Always in Style";
      renderHome(root);
    } else if (path === "/shop") {
      renderShop(root, "all");
    } else if (path === "/shop/new") {
      renderShop(root, "new");
    } else if (path === "/shop/bestsellers") {
      renderShop(root, "bestsellers");
    } else if (parts[0] === "shop" && parts[1]) {
      renderShop(root, "category", parts[1]);
    } else if (parts[0] === "product" && parts[1]) {
      renderProductPage(root, decodeURIComponent(parts[1]));
    } else if (path === "/wishlist") {
      renderWishlist(root);
    } else if (path === "/cart") {
      renderCart(root);
    } else if (path === "/checkout") {
      if (!state.delivery) {
        root.innerHTML = '<div class="wrap"><div class="empty-state"><h2>Checkout is briefly unavailable</h2><p>We could not load delivery rates. Please refresh or try again in a moment.</p></div></div>';
      } else {
        renderCheckout(root);
      }
    } else if (parts[0] === "order" && parts[1]) {
      renderOrderSuccess(root, decodeURIComponent(parts[1]));
    } else if (path === "/track") {
      var params = new URLSearchParams(window.location.search);
      renderTrack(root, params.get("ref") || "");
    } else if (path === "/about") {
      renderAbout(root);
    } else {
      renderNotFound(root);
    }

    initReveal(root);
    updateParallax();
    updateWishButtons();
  }

  /* -----------------------------------------------------------------------
     Boot + delegated forms
     ----------------------------------------------------------------------- */

  function handleSubmit(event) {
    var form = event.target;
    if (!form || !form.id) return;
    if (form.id === "search-form") {
      event.preventDefault();
      var input = $("#search-input");
      if (input) renderSearchResults(input.value);
      return;
    }
    if (form.id === "checkout-form") {
      event.preventDefault();
      placeOrder();
      return;
    }
    if (form.id === "promo-form") {
      event.preventDefault();
      applyPromo();
      return;
    }
    if (form.id === "track-form") {
      handleTrackSubmit(event);
    }
  }

  function handleChange(event) {
    var target = event.target;
    if (target.id === "checkout-wilaya") {
      onCheckoutWilayaChange(target.value);
      return;
    }
    if (target.name === "deliveryType") {
      onCheckoutMethodChange(target.value);
      return;
    }
    if (target.id === "checkout-commune" && state.checkout) {
      state.checkout.commune = target.value;
      saveCheckoutDraft();
      return;
    }
    if (target.closest && target.closest("#checkout-form")) {
      saveCheckoutDraft();
    }
  }

  function handleInput(event) {
    var target = event.target;
    if (target.closest && target.closest("#checkout-form")) {
      saveCheckoutDraft();
    }
  }

  function bindForms() {
    document.addEventListener("submit", handleSubmit);
    document.addEventListener("change", handleChange);
    document.addEventListener("input", handleInput);
  }

  function renderLoadError(root) {
    root.innerHTML =
      '<div class="wrap">' +
        '<div class="empty-state">' +
          "<h2>The studio is briefly offline</h2>" +
          "<p>We could not load the collection. Check your connection and try again.</p>" +
          '<button class="btn" type="button" id="retry-load">Try again</button>' +
        "</div>" +
      "</div>";
    var button = $("#retry-load");
    if (button) button.addEventListener("click", loadData);
  }

  function loadData() {
    state.loading = true;
    var root = $("#app");
    if (root && !state.catalog) {
      root.innerHTML = '<div class="boot-screen"><span class="boot-word">ROVA</span><span class="boot-line" aria-hidden="true"></span><span class="sr-only">Loading the collection</span></div>';
    }
    return Promise.all([
      loadCatalog().catch(function (error) {
        state.catalog = null;
        return null;
      }),
      loadDelivery().catch(function () {
        state.delivery = null;
        return null;
      })
    ]).then(function () {
      state.loading = false;
      if (!state.catalog) {
        renderLoadError(root);
        return;
      }
      renderRoute();
      renderBag();
      updateHeaderCounts();
    });
  }

  function init() {
    initHeader();
    bindGlobalEvents();
    bindLightbox();
    bindForms();
    window.addEventListener("storage", function (event) {
      if (event.key === CART_KEY) {
        state.cart = readJSON(CART_KEY, []);
        updateHeaderCounts();
        renderBag();
        if (currentPath() === "/cart") renderRoute({ keepScroll: true });
      }
      if (event.key === WISH_KEY) {
        state.wishlist = readJSON(WISH_KEY, []);
        updateHeaderCounts();
        updateWishButtons();
        if (currentPath() === "/wishlist") renderRoute({ keepScroll: true });
      }
    });
    loadData();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();

