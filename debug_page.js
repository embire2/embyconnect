const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({
    headless: false,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-web-security', '--disable-features=VizDisplayCompositor']
  });

  const page = await browser.newPage();

  // Listen for all events
  page.on('console', msg => console.log('CONSOLE:', msg.type(), msg.text()));
  page.on('pageerror', error => console.log('PAGE ERROR:', error.message));
  page.on('requestfailed', request => console.log('REQUEST FAILED:', request.url()));
  page.on('response', response => {
    if (!response.ok()) {
      console.log('BAD RESPONSE:', response.url(), response.status());
    }
  });

  try {
    console.log('=== Testing content page directly ===');
    await page.goto('https://emby.openweb.live/content', {
      waitUntil: 'networkidle2',
      timeout: 30000
    });

    await page.waitForTimeout(5000);

    // Check what's actually rendered
    const html = await page.content();
    console.log('=== PAGE HTML ===');
    console.log(html);

    // Check if React root has content
    const rootContent = await page.evaluate(() => {
      const root = document.getElementById('root');
      return {
        innerHTML: root ? root.innerHTML : 'NO ROOT ELEMENT',
        hasChildren: root ? root.children.length > 0 : false
      };
    });
    console.log('=== ROOT CONTENT ===');
    console.log(rootContent);

    // Check localStorage
    const localStorage = await page.evaluate(() => {
      return {
        token: localStorage.getItem('token'),
        allKeys: Object.keys(localStorage)
      };
    });
    console.log('=== LOCAL STORAGE ===');
    console.log(localStorage);

    console.log('=== Waiting for possible redirects ===');
    await page.waitForTimeout(10000);

    const currentUrl = page.url();
    console.log('Final URL:', currentUrl);

  } catch (error) {
    console.error('Error:', error.message);
  }

  await browser.close();
})();