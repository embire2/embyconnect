const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox']
  });

  const page = await browser.newPage();

  // Listen for console logs and errors
  page.on('console', msg => console.log('PAGE LOG:', msg.text()));
  page.on('pageerror', error => console.log('PAGE ERROR:', error.message));

  try {
    console.log('Navigating to login page...');
    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle2' });

    console.log('Filling login form...');
    await page.type('input[name="username"]', 'ceo@openweb.co.za');
    await page.type('input[name="password"]', 'Maniac20!');

    console.log('Submitting login...');
    await page.click('button[type="submit"]');

    // Wait for navigation after login
    await page.waitForNavigation({ waitUntil: 'networkidle2' });

    console.log('Navigating to content page...');
    await page.goto('https://emby.openweb.live/content', { waitUntil: 'networkidle2' });

    // Wait a moment for React to render
    await page.waitForTimeout(3000);

    // Check if the page has content
    const bodyText = await page.evaluate(() => document.body.innerText);
    console.log('Page content length:', bodyText.length);
    console.log('First 500 chars:', bodyText.substring(0, 500));

    // Check for specific elements
    const hasEnhancedContent = await page.$eval('h1', el => el.textContent).catch(() => null);
    console.log('Page title:', hasEnhancedContent);

  } catch (error) {
    console.error('Error:', error.message);
  }

  await browser.close();
})();