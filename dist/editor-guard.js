// The clone does not submit visitor data to the reference site's services.
(() => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.pathname.startsWith('/api/')) return Promise.resolve(new Response('{}', {status:200,headers:{'Content-Type':'application/json'}}));
    return originalFetch(input, options);
  };
  navigator.sendBeacon = () => true;
  document.addEventListener('click', event => {
    const a = event.target.closest('a');
    if (!a) return;
    const url = new URL(a.href, location.href);
    if (url.origin === location.origin && url.pathname !== '/' && !url.pathname.startsWith('/assets/')) {
      event.preventDefault(); event.stopImmediatePropagation();
      window.open('https://www.heyclicky.com'+url.pathname+url.search+url.hash, '_blank', 'noopener');
    }
  }, true);
})();
