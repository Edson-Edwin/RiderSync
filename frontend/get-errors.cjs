const puppeteer = require('puppeteer');

(async () => {
  const browser = await puppeteer.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const page = await browser.newPage();

  page.on('console', msg => {
    if (msg.type() === 'error') {
      console.log('PAGE ERROR:', msg.text());
    }
  });

  page.on('pageerror', error => {
    console.log('PAGE UNCAUGHT ERROR:', error.message);
  });

  try {
    await page.goto('http://localhost:3000/maps', { waitUntil: 'networkidle0', timeout: 10000 });
  } catch(e) {
    console.log("Navigation error:", e.message);
  }

  await browser.close();
})();
