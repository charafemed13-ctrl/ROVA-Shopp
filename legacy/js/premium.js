/* ROVA — premium motion layer.
 * Reading progress + a very light 3D tilt on the hero flacon stage.
 * Purely decorative: it never touches product colours or page content.
 */
(function () {
  "use strict";

  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------------------------------------------- reading progress */
  var bar = document.querySelector(".scroll-progress");
  if (!bar) {
    bar = document.createElement("div");
    bar.className = "scroll-progress";
    bar.setAttribute("aria-hidden", "true");
    document.body.appendChild(bar);
  }

  var ticking = false;

  function paint() {
    ticking = false;
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.transform = "scaleX(" + progress.toFixed(4) + ")";
  }

  function requestPaint() {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(paint);
  }

  window.addEventListener("scroll", requestPaint, { passive: true });
  window.addEventListener("resize", requestPaint);
  paint();

  if (reduce) return;

  /* ------------------------------------------------------- hero 3D tilt */
  var media = document.querySelector("[data-tilt]");
  var stage = media && media.closest ? media.closest(".hero-stage") : null;
  var finePointer = window.matchMedia &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches;

  if (!media || !stage || !finePointer) return;

  var frame = null;

  function reset() {
    if (frame) window.cancelAnimationFrame(frame);
    frame = null;
    media.style.transform = "";
  }

  stage.addEventListener("pointermove", function (event) {
    var box = stage.getBoundingClientRect();
    if (!box.width || !box.height) return;
    var x = (event.clientX - box.left) / box.width - 0.5;
    var y = (event.clientY - box.top) / box.height - 0.5;

    if (frame) window.cancelAnimationFrame(frame);
    frame = window.requestAnimationFrame(function () {
      media.style.transform =
        "rotateY(" + (x * 7).toFixed(2) + "deg) " +
        "rotateX(" + (-y * 7).toFixed(2) + "deg)";
    });
  });

  stage.addEventListener("pointerleave", reset);
  stage.addEventListener("pointercancel", reset);
})();
