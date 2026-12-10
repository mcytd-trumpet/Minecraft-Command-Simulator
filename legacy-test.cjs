const puppeteer = require('puppeteer-core');

/* Reproduces an old WebView: the legacy bundle is loaded explicitly, and the global APIs that
   only exist in newer Chrome builds are removed before any script runs. */
const oldEngine = () => {
  delete window.structuredClone;
  delete window.ResizeObserver;
  delete window.queueMicrotask;
  delete window.globalThis;
  delete window.requestIdleCallback;
  try { delete window.crypto.randomUUID; } catch {}
  delete Array.prototype.flat;
  delete Array.prototype.flatMap;
  delete Object.fromEntries;
  delete Object.hasOwn;
  delete String.prototype.matchAll;
  delete Promise.allSettled;
  delete Promise.any;
  delete Element.prototype.replaceChildren;
  delete Object.values;
  delete Object.entries;
  delete Object.getOwnPropertyDescriptors;
  delete String.prototype.padStart;
  delete String.prototype.padEnd;
  delete Promise.prototype.finally;
  delete Array.prototype.includes;
  delete Symbol.asyncIterator;

  window.MCSimNative = {
    invoke(id, method, argsJson) {
      let payload = {};
      switch (method) {
        case 'app.info': payload = { version: '0.7.0-android', platform: 'android', sdk: 24 }; break;
        case 'ai.settings.get': payload = { enabled: false, baseUrl: '', model: '', includeScript: true, hasKey: false, canEncrypt: true }; break;
        case 'file.open': case 'file.read': case 'structure.import': case 'chat.open': payload = null; break;
        case 'app.confirmDiscard': payload = { ok: true }; break;
        case 'app.choose': payload = { index: 0 }; break;
        default: payload = {};
      }
      setTimeout(() => window.__mcsimNativeResult(id, true, JSON.stringify(payload)), 0);
    },
  };
};

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  const errors = [];
  const logs = [];

  async function check(label, width, height) {
    const page = await browser.newPage();
    await page.setViewport({ width, height, deviceScaleFactor: 2, isMobile: width < 860, hasTouch: width < 860 });
    await page.evaluateOnNewDocument(oldEngine);
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logs.push(`${label} ${m.type()}: ${m.text().slice(0, 300)}`);
    });
    page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message.slice(0, 300)}`));
    await page.goto('http://127.0.0.1:8124/legacy.html', { waitUntil: 'networkidle0', timeout: 90000 });
    await page.waitForFunction(() => document.querySelector('#root')?.children.length > 0, { timeout: 60000 });
    await new Promise((r) => setTimeout(r, 1500));

    const info = await page.evaluate(() => ({
      text: (document.querySelector('#root').textContent || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      hasDesktop: Boolean(window.desktop),
      hasEditor: Boolean(document.querySelector('.cm-editor')),
      paneCount: document.querySelectorAll('.mainrow > .main > .pane').length,
      polyfilled: {
        structuredClone: typeof window.structuredClone,
        ResizeObserver: typeof window.ResizeObserver,
        queueMicrotask: typeof window.queueMicrotask,
        flat: typeof Array.prototype.flat,
        fromEntries: typeof Object.fromEntries,
        matchAll: typeof String.prototype.matchAll,
        allSettled: typeof Promise.allSettled,
        objectValues: typeof Object.values,
        padStart: typeof String.prototype.padStart,
        finally: typeof Promise.prototype.finally,
        includes: typeof Array.prototype.includes,
        replaceChildren: typeof Element.prototype.replaceChildren,
      },
      docWidth: document.documentElement.scrollWidth,
      viewWidth: window.innerWidth,
    }));
    await page.screenshot({ path: `/tmp/mcs-legacy-${label}.png`, fullPage: false });
    console.log(label, JSON.stringify(info, null, 2));
    await page.close();
  }

  await check('mobile', 390, 844);
  await check('desktop', 1280, 800);
  console.log('ERRORS', JSON.stringify(errors, null, 2));
  console.log('LOGS', JSON.stringify(logs.slice(0, 20), null, 2));
  await browser.close();
})().catch((e) => {
  console.error('TEST FAILED', e.message);
  process.exit(1);
});
