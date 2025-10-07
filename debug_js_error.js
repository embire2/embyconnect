const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check'
    ]
  });

  const page = await browser.newPage();

  // Capture all console messages
  page.on('console', msg => {
    const type = msg.type();
    const text = msg.text();
    console.log(`[CONSOLE ${type.toUpperCase()}]`, text);
  });

  // Capture all page errors
  page.on('pageerror', error => {
    console.log('[PAGE ERROR]', error.message);
    console.log('[STACK]', error.stack);
  });

  // Capture failed requests
  page.on('requestfailed', request => {
    console.log('[REQUEST FAILED]', request.url(), request.failure().errorText);
  });

  // Capture responses
  page.on('response', response => {
    if (!response.ok() && response.status() !== 304) {
      console.log('[BAD RESPONSE]', response.url(), response.status(), response.statusText());
    }
  });

  try {
    console.log('=== Debugging JavaScript Errors ===');

    // Go to login page
    console.log('1. Logging in...');
    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle0' });
    await page.type('input[id="username"]', 'ceo@openweb.co.za');
    await page.type('input[type="password"]', 'Maniac20!');
    await page.click('button[type="submit"]');
    await page.waitForNavigation({ waitUntil: 'networkidle0' });

    console.log('2. Loading content page...');
    await page.goto('https://emby.openweb.live/content', { waitUntil: 'domcontentloaded' });

    // Wait a moment for any errors to surface
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Check if React rendered
    const reactInfo = await page.evaluate(() => {
      const root = document.getElementById('root');
      return {
        hasRoot: !!root,
        hasChildren: root ? root.children.length > 0 : false,
        innerHTML: root ? root.innerHTML.substring(0, 200) : 'No root',
        errors: window.onerror ? 'Has error handler' : 'No error handler'
      };
    });

    console.log('React status:', reactInfo);

  } catch (error) {
    console.error('[TEST ERROR]', error.message);
  } finally {
    await browser.close();
  }
})();