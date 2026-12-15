// Apply the saved theme before React mounts to avoid a light-mode flash.
// Kept as an external file so the production CSP can forbid inline scripts.
(function () {
  try {
    var saved = localStorage.getItem('sa_theme');
    var dark = saved === 'dark' || (!saved && matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.classList.toggle('dark', dark);
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
  } catch (_) {}
})();
