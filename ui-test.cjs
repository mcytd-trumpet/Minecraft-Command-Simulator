const puppeteer = require('puppeteer-core');

const nativeStub = () => {
  window.MCSimNative = {
    invoke(id, method, argsJson) {
      let payload = {};
      try { JSON.parse(argsJson || '{}'); } catch {}
      switch (method) {
        case 'app.info':
          payload = { version: '0.7.0-android', platform: 'android', sdk: 24, model: 'Test Device' };
          break;
        case 'ai.settings.get':
          payload = { enabled: false, baseUrl: 'https://api.openai.com/v1', model: '', includeScript: true, hasKey: false, canEncrypt: true };
          break;
        case 'file.open':
        case 'file.read':
        case 'structure.import':
        case 'chat.open':
        case 'app.choose':
          payload = method === 'app.choose' ? { index: 0 } : null;
          break;
        case 'app.confirmDiscard':
          payload = { ok: true };
          break;
        case 'file.save':
        case 'file.saveAs':
        case 'file.exportText':
        case 'structure.export':
        case 'chat.saveAs':
          payload = { path: 'test.mcsim' };
          break;
        default:
          payload = {};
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
    await page.setViewport({ width, height, deviceScaleFactor: 1, isMobile: width < 860, hasTouch: width < 860 });
    await page.evaluateOnNewDocument(nativeStub);
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') logs.push(`${label} console.${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`${label} pageerror: ${e.message}`));
    await page.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'networkidle0', timeout: 60000 });
    await page.waitForFunction(() => document.querySelector('#root') && document.querySelector('#root').children.length > 0, { timeout: 30000 });
    await new Promise((r) => setTimeout(r, 1200));

    const info = await page.evaluate(() => {
      const app = document.querySelector('.app');
      const mainrow = document.querySelector('.mainrow');
      const main = document.querySelector('.mainrow > .main');
      const root = document.querySelector('#root');
      const buttons = [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean);
      return {
        text: (root.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 300),
        appHeight: app ? getComputedStyle(app).height : null,
        mainrowDirection: main ? getComputedStyle(main).flexDirection : null,
        mainrowScrollHeight: mainrow ? mainrow.scrollHeight : null,
        mainrowClientHeight: mainrow ? mainrow.clientHeight : null,
        paneCount: document.querySelectorAll('.mainrow > .main > .pane').length,
        firstPaneHeight: document.querySelector('.mainrow > .main > .pane')?.getBoundingClientRect().height,
        modernFlag: window.__vite_is_modern_browser,
        scripts: performance.getEntriesByType('resource').map((r) => r.name.split('/').pop()).filter((n) => n && n.endsWith('.js')),
        hasDesktop: Boolean(window.desktop),
        hasElement: Boolean(document.querySelector('.cm-editor')),
        buttons: buttons.slice(0, 18),
      };
    });
    await page.screenshot({ path: `/tmp/mcs-${label}.png` });
    console.log(label, JSON.stringify(info, null, 2));
    await page.close();
  }

  await check('mobile', 390, 844);
  await check('tablet', 800, 1280);
  await check('desktop', 1280, 800);

  console.log('ERRORS', JSON.stringify(errors, null, 2));
  console.log('LOGS', JSON.stringify(logs.slice(0, 30), null, 2));
  await browser.close();
})().catch((e) => {
  console.error('TEST FAILED', e);
  process.exit(1);
});
