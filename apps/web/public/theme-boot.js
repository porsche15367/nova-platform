// Language and theme are cookies, read before first paint so the direction and colours are right at once.
(function () {
  var c = document.cookie;
  if (/(?:^|; )nova_locale=ar/.test(c)) {
    document.documentElement.lang = 'ar';
    document.documentElement.dir = 'rtl';
  }
  if (/(?:^|; )nova_theme=dark/.test(c)) document.documentElement.classList.add('dark');
})();
