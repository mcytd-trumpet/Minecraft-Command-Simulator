const fs = require('fs');
const puppeteer = require('puppeteer-core');

const demo = fs.readFileSync('examples/demo.mcsim', 'utf8');

(async () => {
  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`console: ${m.text()}`);
  });

  await page.evaluateOnNewDocument((demoText) => {
    window.__calls = [];
    window.MCSimNative = {
      invoke(id, method, argsJson) {
        const args = JSON.parse(argsJson || '{}');
        window.__calls.push({ method, args });
        let payload = {};
        switch (method) {
          case 'app.info':
            payload = { version: '0.7.0-android', platform: 'android', sdk: 24, model: 'Old Phone' };
            break;
          case 'file.open':
            payload = { path: 'demo.mcsim', name: 'demo.mcsim', content: demoText, eol: 'lf' };
            break;
          case 'ai.settings.get':
            payload = { enabled: false, baseUrl: 'https://api.openai.com/v1', model: '', includeScript: true, hasKey: false, canEncrypt: true };
            break;
          case 'file.save':
          case 'file.saveAs':
            payload = { path: 'saved.mcsim' };
            break;
          case 'app.choose':
            payload = { index: 0 };
            break;
          case 'app.confirmDiscard':
            payload = { ok: true };
            break;
          default:
            payload = {};
        }
        setTimeout(() => window.__mcsimNativeResult(id, true, JSON.stringify(payload)), 0);
      },
    };
  }, demo);

  await page.goto('http://127.0.0.1:8123/index.html', { waitUntil: 'networkidle0', timeout: 60000 });
  await page.waitForFunction(() => document.querySelector('.cm-content'), { timeout: 30000 });
  await page.waitForFunction(() => window.__calls.some((c) => c.method === 'app.ready'), { timeout: 10000 });

  const clickByText = async (text) => {
    const clicked = await page.evaluate((label) => {
      const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').trim() === label);
      if (!b) return false;
      b.click();
      return true;
    }, text);
    if (!clicked) throw new Error(`button not found: ${text}`);
  };

  await clickByText('Open');
  await page.waitForFunction(() => (document.querySelector('.cm-content')?.textContent || '').includes('pos1'), { timeout: 15000 });
  const editorText = await page.evaluate(() => document.querySelector('.cm-content').textContent.replace(/\s+/g, ' ').slice(0, 120));

  await clickByText('Run once');
  await new Promise((r) => setTimeout(r, 1500));
  const runState = await page.evaluate(() => ({
    rows: document.querySelectorAll('.mainrow .pane:nth-child(3) .row').length,
    text: (document.body.textContent || '').replace(/\s+/g, ' ').slice(0, 500),
    calls: window.__calls.map((c) => c.method),
    paneHeights: [...document.querySelectorAll('.mainrow > .main > .pane')].map((p) => Math.round(p.getBoundingClientRect().height)),
    h3Overflow: [...document.querySelectorAll('.pane h3')].map((h) => ({ sw: h.scrollWidth, cw: h.clientWidth })),
  }));

  await page.screenshot({ path: '/tmp/mcs-functional.png', fullPage: false });
  console.log(JSON.stringify({ editorText, runState, errors }, null, 2));
  await browser.close();
})().catch((e) => {
  console.error('FAILED', e);
  process.exit(1);
});
