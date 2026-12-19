/* ROVA — admin login. */
(function () {
  "use strict";

  var form = document.getElementById("login-form");
  var user = document.getElementById("username");
  var pass = document.getElementById("password");
  var errorBox = document.getElementById("login-error");
  var submit = document.getElementById("login-submit");
  var busy = false;

  var params = new URLSearchParams(location.search);
  var next = params.get("next") || "/admin/";
  if (next.indexOf("/admin/") !== 0) next = "/admin/";

  function showError(message) {
    errorBox.textContent = message;
    errorBox.classList.add("is-on");
  }

  function clearError() {
    errorBox.textContent = "";
    errorBox.classList.remove("is-on");
  }

  // Already signed in? Go straight to the dashboard.
  fetch("/api/admin/session", { credentials: "same-origin", headers: { Accept: "application/json" } })
    .then(function (res) {
      if (res.ok) location.replace(next);
    })
    .catch(function () {});

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    if (busy) return;
    clearError();

    if (!pass.value) {
      showError("أدخل كلمة المرور.");
      pass.focus();
      return;
    }

    busy = true;
    submit.disabled = true;
    submit.innerHTML = '<span class="loading"></span> جارٍ الدخول…';

    fetch("/api/admin/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ username: user.value.trim() || "admin", password: pass.value })
    })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .then(function (result) {
        if (result.ok) {
          location.replace(next);
          return;
        }
        if (result.status === 429) {
          showError("محاولات كثيرة. انتظر 15 دقيقة ثم أعد المحاولة.");
        } else if (result.status === 401) {
          showError("اسم المستخدم أو كلمة المرور غير صحيحة.");
        } else {
          showError("تعذّر تسجيل الدخول. حاول مرة أخرى.");
        }
        pass.value = "";
        pass.focus();
      })
      .catch(function () {
        showError("تعذّر الاتصال بالخادم. تأكد من تشغيل server.py.");
      })
      .then(function () {
        busy = false;
        submit.disabled = false;
        submit.textContent = "دخول";
      });
  });
})();
