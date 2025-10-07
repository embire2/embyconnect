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

  try {
    console.log('=== Starting Enhanced Content Page Test ===');

    // Go to login page
    console.log('Navigating to login page...');
    await page.goto('https://emby.openweb.live/login', {
      waitUntil: 'networkidle0',
      timeout: 15000
    });

    // Check form inputs
    const inputs = await page.evaluate(() => {
      const allInputs = Array.from(document.querySelectorAll('input'));
      return allInputs.map(input => ({
        type: input.type,
        placeholder: input.placeholder,
        id: input.id,
        name: input.name
      }));
    });
    console.log('Available inputs:', inputs);

    // Fill in login credentials using more generic selectors
    console.log('Filling login form...');
    const emailInput = await page.$('input[placeholder*="email"], input[id*="email"], input[name*="email"]');
    if (emailInput) {
      await emailInput.type('ceo@openweb.co.za');
    } else {
      // Try first input field
      await page.type('input', 'ceo@openweb.co.za');
    }

    const passwordInput = await page.$('input[type="password"]');
    if (passwordInput) {
      await passwordInput.type('Maniac20!');
    } else {
      console.log('Could not find password input');
      throw new Error('Password input not found');
    }

    // Click login button
    console.log('Clicking login button...');
    await page.click('button[type="submit"]');

    // Wait for navigation
    console.log('Waiting for authentication...');
    try {
      await page.waitForNavigation({ waitUntil: 'networkidle0', timeout: 10000 });
    } catch (e) {
      console.log('Navigation timeout, checking current state...');
    }

    console.log('Current URL after login:', page.url());

    // Navigate to content page
    console.log('Navigating to content page...');
    await page.goto('https://emby.openweb.live/content', {
      waitUntil: 'networkidle0',
      timeout: 15000
    });

    console.log('Content page loaded. Current URL:', page.url());

    // Wait for content to load
    await new Promise(resolve => setTimeout(resolve, 5000));

    // Check if we're redirected back to login
    if (page.url().includes('/login')) {
      console.log('❌ Authentication failed - redirected to login');
      return;
    }

    // Check page content
    const pageContent = await page.evaluate(() => {
      return {
        title: document.title,
        hasContent: document.body.innerText.length > 100,
        bodyText: document.body.innerText.substring(0, 300),
        hasCards: document.querySelectorAll('.card').length,
        hasButtons: document.querySelectorAll('button').length,
        hasInputs: document.querySelectorAll('input').length
      };
    });

    console.log('Page analysis:', pageContent);

    // Check for content type buttons
    const contentTypeButtons = await page.evaluate(() => {
      const buttons = Array.from(document.querySelectorAll('button'));
      return buttons
        .filter(btn => btn.textContent.includes('Movies') || btn.textContent.includes('Series'))
        .map(btn => ({ text: btn.textContent, disabled: btn.disabled }));
    });

    console.log('Content type buttons found:', contentTypeButtons);

    // Test functionality if we have buttons
    if (contentTypeButtons.length > 0) {
      console.log('✅ Content page loaded with controls');

      // Try clicking Series button
      const seriesButton = contentTypeButtons.find(btn => btn.text.includes('Series'));
      if (seriesButton) {
        console.log('Testing Series button...');
        await page.evaluate(() => {
          const btn = Array.from(document.querySelectorAll('button'))
            .find(b => b.textContent.includes('Series'));
          if (btn) btn.click();
        });

        await new Promise(resolve => setTimeout(resolve, 2000));
        console.log('Series button clicked');
      }
    } else {
      console.log('⚠️  No content type buttons found');
    }

  } catch (error) {
    console.error('[ERROR]', error.message);
  } finally {
    await browser.close();
    console.log('\n=== Test Complete ===');
  }
})();