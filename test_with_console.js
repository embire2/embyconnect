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

  // Capture console logs
  page.on('console', msg => {
    console.log('Browser console:', msg.text());
  });

  // Capture page errors
  page.on('pageerror', error => {
    console.error('Page error:', error.message);
  });

  // Capture response errors
  page.on('response', response => {
    if (response.status() >= 400) {
      console.log(`HTTP ${response.status()} error for: ${response.url()}`);
    }
  });

  try {
    console.log('Loading https://emby.openweb.live/content...\n');
    await page.goto('https://emby.openweb.live/content', { waitUntil: 'networkidle0' });

    await new Promise(resolve => setTimeout(resolve, 3000));

    // Check what's actually on the page
    const pageContent = await page.evaluate(() => {
      return {
        title: document.title,
        bodyText: document.body?.innerText?.substring(0, 200),
        hasRoot: !!document.getElementById('root'),
        rootContent: document.getElementById('root')?.innerHTML?.substring(0, 200)
      };
    });

    console.log('\nPage analysis:');
    console.log('Title:', pageContent.title);
    console.log('Has root element:', pageContent.hasRoot);
    console.log('Root content:', pageContent.rootContent);
    console.log('Body text:', pageContent.bodyText);

  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await browser.close();
  }
})();