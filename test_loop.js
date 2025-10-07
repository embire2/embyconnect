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

  // Enable detailed logging
  page.on('console', msg => {
    const type = msg.type();
    const text = msg.text();
    console.log(`[${type.toUpperCase()}]`, text);
  });

  page.on('pageerror', error => {
    console.log('[PAGE ERROR]', error.message);
  });

  page.on('requestfailed', request => {
    console.log('[REQUEST FAILED]', request.url(), request.failure().errorText);
  });

  page.on('response', response => {
    if (!response.ok() && response.status() !== 304) {
      console.log('[BAD RESPONSE]', response.url(), response.status(), response.statusText());
    }
  });

  // Track navigation events
  let navigationCount = 0;
  page.on('framenavigated', (frame) => {
    if (frame === page.mainFrame()) {
      navigationCount++;
      console.log(`[NAVIGATION ${navigationCount}]`, frame.url());
    }
  });

  try {
    console.log('=== Starting test ===');

    // Go to the content page
    console.log('Navigating to content page...');
    await page.goto('https://emby.openweb.live/content', {
      waitUntil: 'networkidle0',
      timeout: 15000
    });

    console.log('Initial load complete. Waiting for potential loops...');

    // Wait and monitor for 20 seconds to see if there are loops
    let startTime = Date.now();
    let lastNavigationCount = navigationCount;

    for (let i = 0; i < 20; i++) {
      await new Promise(resolve => setTimeout(resolve, 1000));

      if (navigationCount > lastNavigationCount) {
        console.log(`[LOOP DETECTED] Navigation count increased: ${lastNavigationCount} -> ${navigationCount}`);
        lastNavigationCount = navigationCount;
      }

      // Check current URL
      const currentUrl = page.url();
      console.log(`[${i+1}s] Current URL: ${currentUrl}, Navigations: ${navigationCount}`);
    }

    // Get final page state
    console.log('\n=== Final Page Analysis ===');

    const finalUrl = page.url();
    console.log('Final URL:', finalUrl);
    console.log('Total navigations:', navigationCount);

    // Check page content
    const pageTitle = await page.title();
    console.log('Page title:', pageTitle);

    const bodyHTML = await page.evaluate(() => document.body.innerHTML);
    console.log('Body content length:', bodyHTML.length);
    console.log('Body starts with:', bodyHTML.substring(0, 200) + '...');

    // Check for specific React elements
    const reactRoot = await page.evaluate(() => {
      const root = document.getElementById('root');
      return {
        exists: !!root,
        hasChildren: root ? root.children.length > 0 : false,
        innerHTML: root ? root.innerHTML.substring(0, 200) : 'NO ROOT'
      };
    });
    console.log('React root:', reactRoot);

    // Check local storage
    const localStorage = await page.evaluate(() => {
      return JSON.stringify(window.localStorage);
    });
    console.log('Local storage:', localStorage);

  } catch (error) {
    console.error('[ERROR]', error.message);
  } finally {
    await browser.close();
    console.log('\n=== Test Complete ===');

    if (navigationCount > 5) {
      console.log('🚨 LOOP DETECTED: Too many navigations detected!');
      process.exit(1);
    } else if (navigationCount > 1) {
      console.log('⚠️  Multiple navigations detected, but may be normal');
    } else {
      console.log('✅ No unexpected loops detected');
    }
  }
})();