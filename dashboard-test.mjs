import { chromium } from 'playwright';

const DASHBOARD_URL = 'http://10.25.25.21:5001';
const ADMIN_TELEGRAM_ID = '5442759489';

async function testDashboard() {
  console.log('Launching browser...');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  // Listen to network requests
  page.on('response', response => {
    const url = response.url();
    if (url.includes('/api/')) {
      console.log(`[Network] ${response.status()} ${response.request().method()} ${url}`);
    }
  });

  try {
    // 1. Authenticate first via API
    console.log('\n--- Step 1: Authenticate via local auth ---');
    await page.goto(DASHBOARD_URL);

    const authResponse = await page.evaluate(async (telegramId) => {
      const res = await fetch('/api/auth/local', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ telegramId }),
        credentials: 'include',
      });
      const data = await res.json();
      return { status: res.status, data };
    }, ADMIN_TELEGRAM_ID);

    console.log('Auth response:', JSON.stringify(authResponse, null, 2));

    // 2. Check cookies after auth
    console.log('\n--- Step 2: Check cookies ---');
    const cookies = await context.cookies();
    console.log('Cookies:', cookies.map(c => ({ name: c.name, domain: c.domain, path: c.path, httpOnly: c.httpOnly })));

    if (cookies.length === 0) {
      console.log('ERROR: No cookies set after auth!');
    }

    // 3. Reload and check session
    console.log('\n--- Step 3: Check session ---');
    await page.reload();
    await page.waitForLoadState('networkidle');

    const sessionCheck = await page.evaluate(async () => {
      const res = await fetch('/api/auth/session', { credentials: 'include' });
      return await res.json();
    });
    console.log('Session:', JSON.stringify(sessionCheck, null, 2));

    // 4. Navigate to bots page
    console.log('\n--- Step 4: Navigate to Bots page ---');
    await page.goto(`${DASHBOARD_URL}/bots`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(2000);
    await page.screenshot({ path: '/tmp/dashboard-bots.png' });
    console.log('Screenshot saved: /tmp/dashboard-bots.png');

    // Check page content
    const pageText = await page.textContent('body');
    console.log('Page contains "Nut House":', pageText?.includes('Nut House'));
    console.log('Page contains "login":', pageText?.toLowerCase().includes('login'));

    // 5. Try clicking on bot if found
    console.log('\n--- Step 5: Try to expand bot ---');
    const nutHouseElement = await page.$('text=Nut House');
    if (nutHouseElement) {
      console.log('Found Nut House, clicking...');
      await nutHouseElement.click();
      await page.waitForTimeout(3000);
      await page.screenshot({ path: '/tmp/dashboard-bot-expanded.png' });
      console.log('Screenshot saved: /tmp/dashboard-bot-expanded.png');
    } else {
      console.log('Nut House not found on page');
      // List all visible text for debugging
      const allText = await page.evaluate(() => document.body.innerText);
      console.log('Page text preview:', allText.substring(0, 500));
    }

    // 6. Test proxy endpoint directly
    console.log('\n--- Step 6: Test proxy endpoint directly ---');
    const proxyTest = await page.evaluate(async () => {
      const res = await fetch('/api/proxy/stats/overview', {
        credentials: 'include',
        headers: {
          'X-Bot-Id': 'b264d787-d969-4eb0-9547-82a1169d028a'
        }
      });
      const text = await res.text();
      return { status: res.status, body: text.substring(0, 500) };
    });
    console.log('Proxy test result:', JSON.stringify(proxyTest, null, 2));

    // 7. Test bot stats endpoint
    console.log('\n--- Step 7: Test bot stats endpoint ---');
    const statsTest = await page.evaluate(async () => {
      const res = await fetch('/api/bots/b264d787-d969-4eb0-9547-82a1169d028a/stats', {
        credentials: 'include'
      });
      const text = await res.text();
      return { status: res.status, body: text.substring(0, 500) };
    });
    console.log('Bot stats test result:', JSON.stringify(statsTest, null, 2));

  } catch (error) {
    console.error('Error:', error);
    await page.screenshot({ path: '/tmp/dashboard-error.png' });
  } finally {
    await browser.close();
    console.log('\nBrowser closed.');
  }
}

testDashboard().catch(console.error);
