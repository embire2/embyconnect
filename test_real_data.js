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
    if (type !== 'info') {
      console.log(`[${type.toUpperCase()}]`, text);
    }
  });

  page.on('pageerror', error => {
    console.log('[PAGE ERROR]', error.message);
  });

  try {
    console.log('=== Testing Real Emby Data ===');

    // Go to login page
    console.log('1. Navigating to login...');
    await page.goto('https://emby.openweb.live/login', {
      waitUntil: 'networkidle0',
      timeout: 10000
    });

    // Login
    console.log('2. Logging in...');
    await page.type('input[id="username"]', 'ceo@openweb.co.za');
    await page.type('input[type="password"]', 'Maniac20!');
    await page.click('button[type="submit"]');
    await page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 10000 });

    // Navigate to content page
    console.log('3. Navigating to content page...');
    await page.goto('https://emby.openweb.live/content', {
      waitUntil: 'networkidle0',
      timeout: 10000
    });

    // Wait for content to load
    await new Promise(resolve => setTimeout(resolve, 8000));

    console.log('4. Analyzing content...');

    // Check for content cards and extract names
    const contentNames = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.card'));
      return cards.map((card, index) => {
        const title = card.querySelector('h3');
        const type = card.querySelector('.inline-flex');
        const checkbox = card.querySelector('input[type="checkbox"]');
        const expandBtn = card.querySelector('button');

        return {
          index,
          title: title ? title.textContent.trim() : 'No title',
          type: type ? type.textContent.trim() : 'Unknown type',
          hasCheckbox: !!checkbox,
          hasExpandButton: !!expandBtn,
        };
      });
    });

    console.log('Found content items:', contentNames);

    // Test clicking Series button to see if it changes content
    console.log('5. Testing Series button...');
    const seriesButtonExists = await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button'))
        .find(b => b.textContent.includes('Series'));
      if (btn) {
        btn.click();
        return true;
      }
      return false;
    });

    if (seriesButtonExists) {
      await new Promise(resolve => setTimeout(resolve, 3000));

      const seriesContent = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.card'));
        return {
          count: cards.length,
          message: document.body.innerText.includes('No series available') ||
                   document.body.innerText.includes('Use search to find series') ?
                   'No series message' : 'Series content or other',
          hasSearchInput: !!document.querySelector('input[type="text"]')
        };
      });

      console.log('Series mode result:', seriesContent);
    }

    // Test search functionality
    console.log('6. Testing search...');
    const searchInput = await page.$('input[type="text"]');
    if (searchInput) {
      await searchInput.clear();
      await searchInput.type('Mountain Men');
      await new Promise(resolve => setTimeout(resolve, 5000));

      const searchResults = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.card'));
        const loadingSpinner = document.querySelector('.animate-spin');

        return {
          cardCount: cards.length,
          isLoading: !!loadingSpinner,
          pageText: document.body.innerText.substring(0, 500)
        };
      });

      console.log('Search results:', searchResults);
    }

    console.log('✅ Real data test complete');

  } catch (error) {
    console.error('[ERROR]', error.message);
  } finally {
    await browser.close();
  }
})();