const recovering = new Map();

function recoverStylesheet(href) {
  if (recovering.has(href)) return recovering.get(href);
  const original = [...document.querySelectorAll('link[rel="stylesheet"]')].find(link => link.href === href);
  const attempt = number => new Promise((resolve, reject) => {
    const link = original ? original.cloneNode(false) : document.createElement('link');
    const url = new URL(href);
    url.searchParams.set('css-retry', String(number));
    link.rel = 'stylesheet'; link.href = url.href;
    const finish = error => {
      clearTimeout(timer); link.onload = null; link.onerror = null;
      if (error) { link.remove(); reject(error); }
      else { original?.remove(); resolve(); }
    };
    const timer = setTimeout(() => finish(new Error('Stylesheet retry timed out')), 3000);
    link.onload = () => finish();
    link.onerror = () => finish(new Error('Stylesheet retry failed'));
    document.head.appendChild(link);
  });
  const task = attempt(1).catch(() => attempt(2)).finally(() => recovering.delete(href));
  recovering.set(href, task);
  return task;
}

// Vite marks a failed preload as seen. Restore its CSS before re-entering the
// import factory, so retrying cannot render the route without its styles.
export async function importWithAssetRecovery(load, { moduleName } = {}) {
  let nextLoad = load;
  for (let failure = 0; ; failure++) {
    try { return await nextLoad(); }
    catch (error) {
      if (failure >= 2) throw error;
      const css = /^Unable to preload CSS for (.+)$/.exec(error?.message || '');
      const module = /^Failed to fetch dynamically imported module: (.+)$/.exec(error?.message || '');
      // WebKit omits the failed URL from its TypeError. Vite's modulepreload
      // link retains it; only use the explicitly named route chunk.
      const safariModule = error instanceof TypeError && /^Importing a module script failed\.?$/.test(error.message)
        && typeof moduleName === 'string' && /^[A-Za-z][A-Za-z0-9_-]*$/.test(moduleName)
        ? [...document.querySelectorAll('link[rel="modulepreload"]')].find(link => {
          const asset = new URL(link.href, window.location.href);
          return asset.origin === window.location.origin && asset.pathname.startsWith('/assets/')
            && asset.pathname.split('/').at(-1).startsWith(`${moduleName}-`) && asset.pathname.endsWith('.js');
        })?.href : null;
      const href = css?.[1] || module?.[1] || safariModule;
      if (!href) throw error;
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith('/assets/')) throw error;
      if (css && url.pathname.endsWith('.css')) {
        try { await recoverStylesheet(url.href); }
        catch { throw error; }
      } else if ((module || safariModule) && url.pathname.endsWith('.js')) {
        // Browsers cache a rejected module fetch. A fresh URL retries the route
        // chunk while its relative imports still share the existing runtime.
        url.searchParams.set('asset-retry', String(failure + 1));
        nextLoad = () => import(/* @vite-ignore */ url.href);
      } else throw error;
    }
  }
}
