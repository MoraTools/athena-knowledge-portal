// When the account changes, the page loads again: other links in the navigation, and no article or search index of the old account.
(() => {
  const key = 'athena.session';
  const session = document.currentScript.dataset.session;
  try { localStorage.setItem(key, session); } catch { /* Storage can be unavailable in private browsing. */ }
  window.addEventListener('storage', (event) => {
    if (event.key === key && event.newValue !== session) location.reload();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) location.reload();
  });
})();
