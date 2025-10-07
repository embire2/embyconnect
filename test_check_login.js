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
    console.log('Checking login page structure...');
    await page.goto('https://emby.openweb.live/login', { waitUntil: 'networkidle0' });

    const loginStructure = await page.evaluate(() => {
      const inputs = Array.from(document.querySelectorAll('input'));
      const buttons = Array.from(document.querySelectorAll('button'));

      return {
        inputs: inputs.map(input => ({
          type: input.type,
          id: input.id,
          name: input.name,
          placeholder: input.placeholder,
          className: input.className
        })),
        buttons: buttons.map(button => ({
          type: button.type,
          text: button.textContent,
          className: button.className
        }))
      };
    });

    console.log('Inputs found:', loginStructure.inputs);
    console.log('Buttons found:', loginStructure.buttons);

  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await browser.close();
  }
})();