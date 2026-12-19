/* ROVA — contact links. */
(function () {
  "use strict";

  var cfg = window.ROVA_CONFIG;

  var wa = document.getElementById("contact-wa");
  if (wa) wa.href = "https://wa.me/" + cfg.whatsapp;

  var phone = document.getElementById("contact-phone");
  if (phone) phone.textContent = cfg.phoneDisplay;

  var mail = document.getElementById("contact-mail");
  if (mail) mail.href = "mailto:" + cfg.email;

  var email = document.getElementById("contact-email");
  if (email) email.textContent = cfg.email;

  var insta = document.getElementById("contact-insta");
  if (insta) {
    if (cfg.instagram) {
      insta.href = "https://instagram.com/" + cfg.instagram;
    } else {
      insta.style.display = "none";
    }
  }

  var instaName = document.getElementById("contact-insta-name");
  if (instaName) instaName.textContent = "@" + cfg.instagram;
})();
