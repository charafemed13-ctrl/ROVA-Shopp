/* ROVA SHOP — admin sign in */
(function () {
  "use strict";

  var form = document.getElementById("login-form");
  var errorBox = document.getElementById("login-error");
  var submit = document.getElementById("login-submit");
  var password = document.getElementById("login-password");
  var username = document.getElementById("login-username");

  function showError(message) {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function clearError() {
    errorBox.hidden = true;
    errorBox.textContent = "";
  }

  function request(path, options) {
    return fetch(path, options || {}).then(function (response) {
      return response.json().catch(function () { return {}; }).then(function (data) {
        if (!response.ok) {
          var err = new Error(data.error || "request_failed");
          err.status = response.status;
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  request("/api/admin/session").then(function () {
    window.location.replace("/admin/");
  }).catch(function () {
    if (username) username.focus();
  });

  form.addEventListener("submit", function (event) {
    event.preventDefault();
    clearError();
    var name = (username.value || "").trim() || "admin";
    var secret = password.value || "";
    if (!secret) {
      showError("Enter your password to continue.");
      password.focus();
      return;
    }
    submit.disabled = true;
    submit.textContent = "Signing in…";
    request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: name, password: secret })
    }).then(function () {
      window.location.replace("/admin/");
    }).catch(function (err) {
      submit.disabled = false;
      submit.textContent = "Enter the shop";
      password.value = "";
      password.focus();
      if (err.status === 429) {
        showError("Too many attempts. Wait a few minutes and try again.");
      } else if (err.status === 401) {
        showError("Those credentials do not match our records.");
      } else {
        showError("Sign in failed. Please try again.");
      }
    });
  });
})();
