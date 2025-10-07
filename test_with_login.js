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
    console.log('🔐 Logging in...');
    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle0' });

    // Login
    await page.type('input#username', 'ceo@openweb.co.za');
    await page.type('input#password', 'Maniac20!');
    await page.click('button[type="submit"]');
    await page.waitForNavigation({ waitUntil: 'networkidle0' });

    console.log('✅ Logged in successfully\n');

    // Now go to content page
    console.log('📄 Navigating to content page...');
    await page.goto('https://emby.openweb.live/content', { waitUntil: 'networkidle0' });
    await new Promise(resolve => setTimeout(resolve, 3000));

    // Check content
    const contentCheck = await page.evaluate(() => {
      const cards = document.querySelectorAll('.card');
      const buttons = Array.from(document.querySelectorAll('button'));
      const headings = Array.from(document.querySelectorAll('h1, h2'));

      return {
        pageTitle: document.title,
        heading: headings[0]?.textContent,
        cardCount: cards.length,
        buttons: buttons.map(b => b.textContent?.trim()).filter(Boolean),
        hasSearchInput: !!document.querySelector('input[type="text"]')
      };
    });

    console.log('📊 Content Page Analysis:');
    console.log('   Title:', contentCheck.pageTitle);
    console.log('   Heading:', contentCheck.heading);
    console.log('   Cards found:', contentCheck.cardCount);
    console.log('   Buttons:', contentCheck.buttons.join(', '));
    console.log('   Has search input:', contentCheck.hasSearchInput);

    // Test movies mode
    console.log('\n🎬 Testing Movies Display...');
    const moviesData = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.card'));
      if (cards.length === 0) return { error: 'No cards found' };

      const firstCard = cards[0];
      return {
        totalCards: cards.length,
        sampleTitle: firstCard.querySelector('h3')?.textContent,
        hasMetadata: !!firstCard.querySelector('.text-gray-600'),
        hasImage: !!firstCard.querySelector('img'),
        hasCheckbox: !!firstCard.querySelector('input[type="checkbox"]')
      };
    });

    if (!moviesData.error) {
      console.log('   Total cards:', moviesData.totalCards);
      console.log('   Sample title:', moviesData.sampleTitle);
      console.log('   Has metadata:', moviesData.hasMetadata);
      console.log('   Has image:', moviesData.hasImage);
      console.log('   Has checkbox:', moviesData.hasCheckbox);
    } else {
      console.log('   Status:', moviesData.error);
    }

    // Test series search
    console.log('\n📺 Testing Series Search...');
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent?.includes('Series'));
      if (btn) btn.click();
    });
    await new Promise(resolve => setTimeout(resolve, 1000));

    await page.type('input[type="text"]', 'Mountain Men');
    await new Promise(resolve => setTimeout(resolve, 4000));

    const seriesResults = await page.evaluate(() => {
      const cards = document.querySelectorAll('.card');
      const seriesCards = Array.from(cards).filter(c => c.textContent?.includes('Series'));
      return {
        totalResults: cards.length,
        seriesCount: seriesCards.length,
        hasMountainMen: Array.from(cards).some(c => c.textContent?.includes('Mountain Men'))
      };
    });

    console.log('   Total results:', seriesResults.totalResults);
    console.log('   Series found:', seriesResults.seriesCount);
    console.log('   Mountain Men found:', seriesResults.hasMountainMen);

    console.log('\n✅ === TEST COMPLETE ===');
    console.log('🚀 Enhanced Content Page Status:');
    console.log(`   • Page loads: ✅`);
    console.log(`   • Movies display: ${moviesData.totalCards > 0 ? '✅' : '❌'}`);
    console.log(`   • Series search: ${seriesResults.hasMountainMen ? '✅' : '❌'}`);
    console.log(`   • UI elements: ${contentCheck.hasSearchInput ? '✅' : '❌'}`);

  } catch (error) {
    console.error('❌ Error:', error.message);
  } finally {
    await browser.close();
  }
})();