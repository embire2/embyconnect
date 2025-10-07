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
  page.on('pageerror', error => console.log('[PAGE ERROR]', error.message));

  try {
    console.log('🧪 === TESTING SEASON EXPANSION FUNCTIONALITY ===');

    console.log('✅ 1. Login and Navigate');
    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle0' });
    await page.type('input[id="username"]', 'ceo@openweb.co.za');
    await page.type('input[type="password"]', 'Maniac20!');
    await page.click('button[type="submit"]');
    await page.waitForNavigation({ waitUntil: 'networkidle0' });

    await page.goto('https://emby.openweb.live/content', { waitUntil: 'networkidle0' });
    await new Promise(resolve => setTimeout(resolve, 3000));

    console.log('✅ 2. Switch to Series and Search');
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Series'));
      if (btn) btn.click();
    });
    await new Promise(resolve => setTimeout(resolve, 1000));

    const searchInput = await page.$('input[type="text"]');
    await searchInput.type('Mountain Men');
    await new Promise(resolve => setTimeout(resolve, 5000));

    console.log('✅ 3. Test Series Expansion');
    const beforeExpansion = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.card'));
      let mountainMenCard = null;

      for (const card of cards) {
        const title = card.querySelector('h3');
        if (title && title.textContent.includes('Mountain Men')) {
          const button = card.querySelector('button');
          const hasExpandButton = button && !card.querySelector('input[type="checkbox"]');

          mountainMenCard = {
            found: true,
            title: title.textContent,
            hasExpandButton,
            buttonType: button ? 'button' : 'none',
            cardContent: card.textContent.substring(0, 100)
          };
          break;
        }
      }

      return mountainMenCard || { found: false };
    });

    console.log('Before expansion:', beforeExpansion);

    if (beforeExpansion.found && beforeExpansion.hasExpandButton) {
      console.log('✅ 4. Click Expansion Button');

      const expansionResult = await page.evaluate(() => {
        const cards = Array.from(document.querySelectorAll('.card'));
        for (const card of cards) {
          const title = card.querySelector('h3');
          if (title && title.textContent.includes('Mountain Men')) {
            const button = card.querySelector('button');
            if (button && !card.querySelector('input[type="checkbox"]')) {
              try {
                button.click();
                return { clicked: true, error: null };
              } catch (error) {
                return { clicked: false, error: error.message };
              }
            }
          }
        }
        return { clicked: false, error: 'Button not found' };
      });

      console.log('Expansion click result:', expansionResult);

      if (expansionResult.clicked) {
        await new Promise(resolve => setTimeout(resolve, 3000));

        const afterExpansion = await page.evaluate(() => {
          const allCards = document.querySelectorAll('.card');
          const seasonElements = document.querySelectorAll('[class*="season"], .ml-8, .bg-gray-50');

          return {
            totalCards: allCards.length,
            seasonsFound: seasonElements.length,
            pageHasLoading: document.body.innerText.includes('Loading seasons'),
            hasSeasonDisplay: document.body.innerText.includes('Season') || document.body.innerText.includes('episode')
          };
        });

        console.log('After expansion:', afterExpansion);

        if (afterExpansion.hasSeasonDisplay) {
          console.log('   ✅ Seasons are being displayed!');
        } else if (afterExpansion.pageHasLoading) {
          console.log('   ⏳ Seasons are loading...');
        } else {
          console.log('   ⚠️  No season display detected');
        }
      }
    } else {
      console.log('❌ Mountain Men expansion button not found');
    }

  } catch (error) {
    console.error('❌ Test failed:', error.message);
  } finally {
    await browser.close();
    console.log('\n=== Season Expansion Test Complete ===');
  }
})();