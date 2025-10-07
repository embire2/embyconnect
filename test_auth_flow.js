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

  try {
    const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';
    console.log('Testing authentication flow...');

    // Go to the main page
    console.log('1. Going to main page...');
    await page.goto(BASE_URL, { waitUntil: 'networkidle0' });
    console.log('   Current URL:', page.url());

    // Wait a bit to see if we're redirected
    await new Promise(resolve => setTimeout(resolve, 2000));
    console.log('   After wait URL:', page.url());

    if (page.url().includes('/login')) {
      console.log('2. On login page, checking structure...');
      const pageTitle = await page.title();
      console.log('   Page Title:', pageTitle);

      console.log('3. Attempting login...');
      await page.type('#username', 'ceo@openweb.co.za');
      await page.type('#password', 'Maniac20!');
      await Promise.all([
        page.click('button[type="submit"]'),
        page.waitForNavigation({ waitUntil: 'networkidle0' })
      ]);

      console.log('   After login URL:', page.url());

      await page.goto(`${BASE_URL}/content`, { waitUntil: 'networkidle0' });
      console.log('4. Content page URL:', page.url());

      const contentCheck = await page.evaluate(() => {
        const cards = document.querySelectorAll('.card');
        const buttons = Array.from(document.querySelectorAll('button'));
        return {
          hasCards: cards.length > 0,
          cardCount: cards.length,
          hasMoviesButton: buttons.some(b => b.textContent?.includes('Movies')),
          hasSeriesButton: buttons.some(b => b.textContent?.includes('Series'))
        };
      });

      console.log('5. Content page check:', contentCheck);
    } else {
      console.log('Not redirected to login, checking if already authenticated...');
      // Try going directly to content
      await page.goto(`${BASE_URL}/content`, { waitUntil: 'networkidle0' });
      console.log('Content page URL:', page.url());
    }

  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await browser.close();
  }
})();
