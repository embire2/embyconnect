const puppeteer = require('puppeteer');
const assert = require('assert');

(async () => {
  const browser = await puppeteer.launch({
    headless: 'new',
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--disable-gpu'
    ]
  });

  const page = await browser.newPage();
  page.setDefaultTimeout(45000);

  const BASE_URL = process.env.TEST_BASE_URL || 'http://localhost:3000';

  try {
    console.log('🔐 Logging in...');
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'networkidle0' });
    await page.type('input#username', 'ceo@openweb.co.za');
    await page.type('input#password', 'Maniac20!');
    await Promise.all([
      page.click('button[type="submit"]'),
      page.waitForNavigation({ waitUntil: 'networkidle0' })
    ]);
    console.log('✅ Logged in');

    console.log('📥 Opening downloads dashboard...');
    await page.goto(`${BASE_URL}/downloads`, { waitUntil: 'networkidle0' });
    await page.waitForSelector('h1');

    const headings = await page.evaluate(() => Array.from(document.querySelectorAll('h1')).map(h => h.textContent?.trim()));
    console.log('   H1 headings found:', headings);
    const heading = headings.find(text => text && text.toLowerCase().includes('download')) || headings[0] || '';
    if (!heading || !heading.toLowerCase().includes('download')) {
      throw new Error(`Download heading not found (available h1 elements: ${headings.join(' | ')})`);
    }

    // Verify page size selector
    await page.waitForSelector('select#history-page-size');
    const pageSizeOptions = await page.$$eval('select#history-page-size option', opts => opts.map(o => o.value));
    console.log('   Page size options:', pageSizeOptions.join(', '));
    const expectedOptions = ['10', '25', '50', '100', 'all'];
    expectedOptions.forEach(opt => {
      if (!pageSizeOptions.includes(opt)) {
        throw new Error(`Missing page size option ${opt}`);
      }
    });

    // Capture pagination summary text
    const summaryNode = await page.$('div.text-sm.text-gray-600');
    let paginationSummary = '';
    if (summaryNode) {
      paginationSummary = await page.evaluate(el => el.textContent.trim(), summaryNode);
    }
    console.log('   Pagination summary:', paginationSummary || '[missing]');

    // Inspect first history row for metadata blocks
    const historyAnalysis = await page.evaluate(() => {
      const row = document.querySelector('tbody tr');
      if (!row) {
        return { hasRows: false };
      }
      const text = row.innerText;
      return {
        hasRows: true,
        hasDrive: text.includes('Drive:'),
        hasPath: text.includes('Path:'),
        hasFile: text.includes('File:'),
        snippet: text.split('\n').slice(0, 15)
      };
    });

    if (!historyAnalysis.hasRows) {
      console.warn('⚠️ No download history rows available to validate metadata.');
    } else {
      console.log('   History row snippet:', historyAnalysis.snippet.join(' | '));
      console.log('   Metadata flags:', historyAnalysis);
      assert(historyAnalysis.hasDrive, 'Drive info missing on history row');
      assert(historyAnalysis.hasPath, 'Path info missing on history row');
      assert(historyAnalysis.hasFile, 'File info missing on history row');
    }

    console.log('\n✅ Download dashboard smoke test completed successfully');
  } catch (error) {
    console.error('\n❌ Download dashboard smoke test failed:', error);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
