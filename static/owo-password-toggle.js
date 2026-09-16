// Generic show/hide toggle for any password field marked up with a sibling
// `[data-toggle-password="<input-id>"]` button. Standalone (no dependency on
// owo-app.js/Supabase) since this needs to run on Auth.html/ResetPassword.html
// -- the two pre-login pages that don't load the shared app bundle.
(function () {
  function wire() {
    document.querySelectorAll('[data-toggle-password]').forEach(function (btn) {
      var input = document.getElementById(btn.getAttribute('data-toggle-password'));
      var icon = btn.querySelector('.material-symbols-outlined');
      if (!input || !icon) return;
      btn.addEventListener('click', function () {
        var showing = input.type === 'text';
        input.type = showing ? 'password' : 'text';
        icon.textContent = showing ? 'visibility' : 'visibility_off';
        btn.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
      });
    });
  }
  // This script is loaded from <head> on both pages that use it, before the
  // form markup exists -- wait for the DOM rather than requiring a specific
  // <script> placement.
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', wire);
  } else {
    wire();
  }
})();
