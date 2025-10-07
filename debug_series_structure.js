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
    console.log('🔍 === DEBUG SERIES HTML STRUCTURE ===');

    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle0' });
    await page.type('input[id="username"]', 'ceo@openweb.co.za');
    await page.type('input[type="password"]', 'Maniac20!');
    await page.click('button[type="submit"]');
    await page.waitForNavigation({ waitUntil: 'networkidle0' });

    await page.goto('https://emby.openweb.live/content', { waitUntil: 'networkidle0' });
    await new Promise(resolve => setTimeout(resolve, 2000));

    // Switch to Series Mode
    await page.evaluate(() => {
      const btn = Array.from(document.querySelectorAll('button')).find(b => b.textContent.includes('Series'));
      if (btn) btn.click();
    });
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Search for Mountain Men
    const searchInput = await page.$('input[type="text"]');
    await searchInput.type('Mountain Men');
    await new Promise(resolve => setTimeout(resolve, 4000));

    // Debug HTML structure
    const htmlStructure = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('.card'));
      let mountainMenCard = null;

      for (const card of cards) {
        const title = card.querySelector('h3');
        if (title && title.textContent.includes('Mountain Men')) {
          mountainMenCard = card;
          break;
        }
      }

      if (!mountainMenCard) {
        return { error: 'Mountain Men card not found' };
      }

      // Get the HTML structure of the card
      return {
        fullHTML: mountainMenCard.innerHTML,
        buttons: Array.from(mountainMenCard.querySelectorAll('button')).map(btn => ({
          text: btn.textContent,
          className: btn.className,
          innerHTML: btn.innerHTML
        })),
        inputs: Array.from(mountainMenCard.querySelectorAll('input')).map(inp => ({
          type: inp.type,
          className: inp.className
        })),
        svgs: Array.from(mountainMenCard.querySelectorAll('svg')).map(svg => ({
          className: svg.className,
          innerHTML: svg.innerHTML
        }))
      };
    });

    if (htmlStructure.error) {
      console.log('❌', htmlStructure.error);
    } else {
      console.log('✅ Found Mountain Men card');
      console.log('\n📋 Buttons found:', htmlStructure.buttons.length);
      htmlStructure.buttons.forEach((btn, i) => {
        console.log(`   Button ${i + 1}: "${btn.text}" (${btn.className})`);
        console.log(`   HTML: ${btn.innerHTML.substring(0, 100)}...`);
      });

      console.log('\n📋 Inputs found:', htmlStructure.inputs.length);
      htmlStructure.inputs.forEach((inp, i) => {
        console.log(`   Input ${i + 1}: ${inp.type} (${inp.className})`);
      });

      console.log('\n📋 SVGs found:', htmlStructure.svgs.length);
      htmlStructure.svgs.forEach((svg, i) => {
        console.log(`   SVG ${i + 1}: (${svg.className})`);
      });

      // Show a portion of the full HTML for debugging
      console.log('\n📋 Partial HTML structure:');
      console.log(htmlStructure.fullHTML.substring(0, 500) + '...');
    }

  } catch (error) {
    console.error('❌ Debug failed:', error.message);
  } finally {
    await browser.close();
  }
})();