import { chromium } from 'playwright';

const DASHBOARD_URL = 'http://10.25.25.21:5001';
const ADMIN_TELEGRAM_ID = '5442759489';

async function testDashboard() {
  console.log('Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  // Listen to console messages
  page.on('console', msg => console.log('[Browser Console]', msg.type(), msg.text()));

  // Listen to network requests
  page.on('response', response => {
    const url = response.url();
    if (url.includes('/api/')) {
      console.log(`[Network] ${response.status()} ${response.request().method()} ${url}`);
    }
  });

  try {
    // 1. Go to dashboard
    console.log('\n--- Step 1: Navigate to dashboard ---');
    await page.goto(DASHBOARD_URL);
    await page.waitForLoadState('networkidle');
    console.log('Page title:', await page.title());

    // Take screenshot
    await page.screenshot({ path: '/tmp/dashboard-1-initial.png' });
    console.log('Screenshot saved: /tmp/dashboard-1-initial.png');

    // 2. Check if login page or main page
    console.log('\n--- Step 2: Check page state ---');
    const pageContent = await page.content();
    if (pageContent.includes('Login') || pageContent.includes('login')) {
      console.log('Found login page, attempting local auth...');

      // Try local auth endpoint directly
      const authResponse = await page.evaluate(async (telegramId) => {
        const res = await fetch('/api/auth/local', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ telegramId }),
          credentials: 'include',
        });
        return { status: res.status, data: await res.json() };
      }, ADMIN_TELEGRAM_ID);

      console.log('Auth response:', authResponse);

      // Reload page after auth
      await page.reload();
      await page.waitForLoadState('networkidle');
    }

    await page.screenshot({ path: '/tmp/dashboard-2-after-auth.png' });
    console.log('Screenshot saved: /tmp/dashboard-2-after-auth.png');

    // 3. Check cookies
    console.log('\n--- Step 3: Check cookies ---');
    const cookies = await context.cookies();
    console.log('Cookies:', cookies.map(c => ({ name: c.name, domain: c.domain, path: c.path })));

    // 4. Navigate to bots page
    console.log('\n--- Step 4: Navigate to Bots page ---');
    await page.goto(`${DASHBOARD_URL}/bots`);
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: '/tmp/dashboard-3-bots.png' });
    console.log('Screenshot saved: /tmp/dashboard-3-bots.png');

    // 5. Check for bot list
    console.log('\n--- Step 5: Check bot list ---');
    const botElements = await page.$$('[data-testid="bot-item"], .bot-item, [class*="bot"]');
    console.log('Bot elements found:', botElements.length);

    // 6. Try to expand a bot (click on it)
    console.log('\n--- Step 6: Try to expand bot ---');
    const botButton = await page.$('button:has-text("Nut House"), [class*="bot"]:has-text("Nut House")');
    if (botButton) {
      await botButton.click();
      await page.waitForTimeout(2000);
      await page.screenshot({ path: '/tmp/dashboard-4-bot-expanded.png' });
      console.log('Screenshot saved: /tmp/dashboard-4-bot-expanded.png');
    } else {
      console.log('Could not find bot button to click');
    }

    // 7. Navigate to stats page
    console.log('\n--- Step 7: Navigate to Stats page ---');
    await page.goto(`${DASHBOARD_URL}/stats`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    await page.screenshot({ path: '/tmp/dashboard-5-stats.png' });
    console.log('Screenshot saved: /tmp/dashboard-5-stats.png');

    // 8. Check network requests for errors
    console.log('\n--- Step 8: Final state ---');
    const finalUrl = page.url();
    console.log('Final URL:', finalUrl);

  } catch (error) {
    console.error('Error:', error);
    await page.screenshot({ path: '/tmp/dashboard-error.png' });
  } finally {
    await browser.close();
    console.log('\nBrowser closed.');
  }
}

testDashboard().catch(console.error);
