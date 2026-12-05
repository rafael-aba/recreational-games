// Applies the saved theme before the page paints (loaded as a blocking script in <head>).
// The preference is "system", "light" or "dark"; "system" follows the OS setting live.
(() => {
  const KEY = 'game-night-theme';
  const ORDER = ['system', 'light', 'dark'];
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  const get = () => (ORDER.includes(localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : 'system');
  const apply = () => {
    const preference = get();
    const dark = preference === 'dark' || (preference === 'system' && media.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  };
  media.addEventListener('change', apply);
  apply();
  window.gameNightTheme = {
    get,
    icon: () => ({ system: '🖥️', light: '☀️', dark: '🌙' })[get()],
    next() {
      localStorage.setItem(KEY, ORDER[(ORDER.indexOf(get()) + 1) % ORDER.length]);
      apply();
      return get();
    },
  };
})();
