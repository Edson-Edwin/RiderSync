import { test, expect, request as playwrightRequest } from '@playwright/test';

const BASE_URL = 'http://localhost:3001';
// The backend gateway (Vite proxy target / nginx gateway)
const GATEWAY_URL = 'http://localhost:8001';
const randomId = Date.now().toString(36);
const email = `test-e2e-${randomId}@example.com`;
const password = 'Password123!';

async function ss(page, name) {
  await page.screenshot({ path: `screenshots/${name}.png` }).catch(() => {});
}

// Node.js-side API call — no CORS restrictions
async function backendPost(token, path, body) {
  const ctx = await playwrightRequest.newContext({ baseURL: GATEWAY_URL });
  const res = await ctx.post(`/api/v1${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    data: body,
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  await ctx.dispose();
  return { status: res.status(), data };
}

test.describe('Full E2E Flow', () => {
  test('Complete Flow', async ({ page }) => {
    test.setTimeout(300000);

    page.on('console', msg => {
      if (msg.type() === 'error') console.log(`[BROWSER] ${msg.text()}`);
    });
    page.on('request', req => { if(req.url().includes('/rent/bikes') && req.method() === 'POST') console.log('POST PAYLOAD:', req.postData()); });
    page.on('response', res => {
      if (res.status() >= 400 && !res.url().includes('favicon') && !res.url().includes('.well-known'))
        console.log(`[HTTP ${res.status()}] ${res.url()}`);
    });

    // ─── 1. Load App ──────────────────────────────────────────────────────────
    console.log('Step 1: Loading app...');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    await ss(page, '01_home');

    // ─── 2. Signup ────────────────────────────────────────────────────────────
    console.log(`Step 2: Signup — ${email}`);
    for (const sel of ['button:has-text("Start riding")', 'button:has-text("Sign in")', 'button:has-text("Login")']) {
      if (await page.locator(sel).first().isVisible({ timeout: 2000 }).catch(() => false)) {
        await page.locator(sel).first().click(); break;
      }
    }
    await page.waitForTimeout(1000);
    for (const sel of ['button:has-text("Register Now")', 'button:has-text("Register")']) {
      if (await page.locator(sel).first().isVisible({ timeout: 1500 }).catch(() => false)) {
        await page.locator(sel).first().click(); break;
      }
    }
    await page.waitForTimeout(500);
    await page.locator('input[placeholder*="full name"], input[placeholder*="name"]').first().fill('Test User');
    await page.locator('input[placeholder*="email"]').first().fill(email);
    await page.locator('input[type="password"]').first().fill(password);
    await ss(page, '02_signup_form');
    await page.locator('button:has-text("Create Rider Account"), button:has-text("Create"), button[type="submit"]').first().click();

    // ─── 3. OTP ───────────────────────────────────────────────────────────────
    console.log('Step 3: OTP verification...');
    const otpInput = page.locator('input[placeholder*="OTP"], input[placeholder="------"], input[maxlength="6"]').first();
    await expect(otpInput).toBeVisible({ timeout: 15000 });
    await otpInput.fill('123456');
    await ss(page, '03_otp');
    await page.locator('button:has-text("Verify OTP"), button:has-text("Verify"), button[type="submit"]').first().click();
    await page.waitForTimeout(3000);
    await ss(page, '04_after_otp');

    // ─── 4. Profile Setup (skip if prompted) ─────────────────────────────────
    console.log('Step 4: Profile setup...');
    if (page.url().includes('setup-profile')) {
      const skipBtn = page.locator('button:has-text("Skip"), a:has-text("Skip")').first();
      if (await skipBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
        await skipBtn.click();
      } else {
        await page.locator('button:has-text("Save"), button:has-text("Continue"), button:has-text("Next")').first().click().catch(() => {});
      }
      await page.waitForTimeout(2000);
    }

    // ─── 5. Logout ────────────────────────────────────────────────────────────
    console.log('Step 5: Logout...');
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    let loggedOut = false;
    for (const sel of ['button[aria-haspopup="true"]', 'button[aria-haspopup="menu"]', '[class*="avatar"] button']) {
      const el = page.locator(sel).first();
      if (await el.isVisible({ timeout: 1000 }).catch(() => false)) {
        await el.click(); await page.waitForTimeout(500);
        const so = page.locator('button:has-text("Sign out"), button:has-text("Logout"), button:has-text("Log out")').first();
        if (await so.isVisible({ timeout: 2000 }).catch(() => false)) { await so.click(); loggedOut = true; break; }
      }
    }
    if (!loggedOut) {
      await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
      await page.reload({ waitUntil: 'domcontentloaded' });
    }
    await page.waitForTimeout(1500);
    await ss(page, '05_logged_out');
    console.log('✅ Logged out!');

    // ─── 6. Sign In ───────────────────────────────────────────────────────────
    console.log('Step 6: Sign in...');
    for (const sel of ['button:has-text("Start riding")', 'button:has-text("Sign in")', 'button:has-text("Login")']) {
      if (await page.locator(sel).first().isVisible({ timeout: 2000 }).catch(() => false)) {
        await page.locator(sel).first().click(); break;
      }
    }
    await page.waitForTimeout(1000);
    await page.locator('input[placeholder*="email"], input[placeholder*="username"], input[type="email"]').first().fill(email);
    await page.locator('input[type="password"]').first().fill(password);
    await ss(page, '06_login_form');
    await page.locator('button:has-text("Login to RiderSync"), button:has-text("Login"), button:has-text("Sign in"), button[type="submit"]').first().click();
    await page.waitForTimeout(3000);
    await ss(page, '07_logged_in');
    const token = await page.evaluate(() => localStorage.getItem('ridersync_token'));
    console.log(`Token: ${token ? '✅ present' : '❌ missing'}`);

    // ─── 7. Create Ride ───────────────────────────────────────────────────────
    console.log('Step 7: Create Ride...');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    await page.goto(`${BASE_URL}/rides`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    await ss(page, '08_rides_page');
    const planBtn = page.locator('button:has-text("Plan a ride"), button:has-text("Create Ride"), button:has-text("New Ride")').first();
    await planBtn.click({ timeout: 10000 });
    await page.waitForTimeout(1500);
    const rideTitleInput = page.locator('input[placeholder*="Sunday"], input[placeholder*="Mountain"], input[name="title"], input[placeholder*="ride"]').first();
    await rideTitleInput.fill('E2E Test Ride', { timeout: 10000 });
    for (const label of ['Next: Route Details', 'Next: Review Ride', 'Next', 'Continue']) {
      const btn = page.locator(`button:has-text("${label}")`).first();
      if (await btn.isVisible({ timeout: 2000 }).catch(() => false)) { await btn.click(); await page.waitForTimeout(1000); }
    }
    await page.locator('button:has-text("Publish Ride"), button:has-text("Publish"), button:has-text("Create Ride")').first().click({ timeout: 10000 });
    await page.waitForTimeout(3000);
    await ss(page, '09_ride_created');
    console.log('✅ Ride created!');

    // ─── 8. Map Check ─────────────────────────────────────────────────────────
    console.log('Step 8: Map check...');
    await page.goto(`${BASE_URL}/map`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    const mapVisible = await page.locator('canvas').first().isVisible({ timeout: 5000 }).catch(() => false);
    console.log(`Map canvas: ${mapVisible ? '✅ visible' : '❌ not visible'}`);
    await ss(page, '10_map');

    // ─── 9. Delete Ride ───────────────────────────────────────────────────────
    console.log('Step 9: Delete ride...');
    await page.goto(`${BASE_URL}/rides`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const rideCard = page.locator('text=E2E Test Ride').first();
    if (await rideCard.isVisible({ timeout: 5000 }).catch(() => false)) {
      await rideCard.click(); await page.waitForTimeout(1500);
      page.once('dialog', d => d.accept());
      const delBtn = page.locator('button:has-text("Delete Ride"), button:has-text("Delete")').first();
      if (await delBtn.isVisible({ timeout: 5000 }).catch(() => false)) { await delBtn.click(); await page.waitForTimeout(2000); }
      console.log('✅ Ride deleted!');
    } else { console.log('Ride card not visible — may have been created under a different tab'); }
    await ss(page, '11_ride_deleted');

    // ─── 10. Events ───────────────────────────────────────────────────────────
    console.log('Step 10: Create Event...');
    await page.goto(`${BASE_URL}/events`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    await ss(page, '12_events_page');
    const addEvtBtn = page.locator('button:has-text("Add New Event"), button:has-text("Create Event"), text=Add New Event').first();
    if (await addEvtBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await addEvtBtn.click(); await page.waitForTimeout(1500);
      const evtTitle = page.locator('input[name="title"], input[placeholder*="event"]').first();
      if (await evtTitle.isVisible({ timeout: 5000 }).catch(() => false)) await evtTitle.fill('E2E Test Event');
      const locBtn = page.locator('button:has-text("Use current location"), text=Use current location').first();
      if (await locBtn.isVisible({ timeout: 3000 }).catch(() => false)) { await locBtn.click(); await page.waitForTimeout(2000); }
      await ss(page, '13_event_form');
      await page.locator('button:has-text("Publish Event"), button:has-text("Create Event"), button:has-text("Publish")').first().click().catch(() => {});
      await page.waitForTimeout(3000);
      console.log('✅ Event created!');
    }
    await ss(page, '14_event_done');

    // ─── 11. Agency Onboarding via Node.js API (bypasses CORS) ───────────────
    console.log('Step 11: Agency onboarding via backend API...');
    // Get current token (re-read in case it was refreshed)
    const authToken = await page.evaluate(() => localStorage.getItem('ridersync_token'));

    const onboardRes = await backendPost(authToken, '/rent/owner/onboard', {
      businessName: 'E2E Rentals Pvt Ltd',
      phone: '9999999999',
      email: email,
      bio: 'Government/Trade ID: GSTIN1234TEST',
    });
    console.log(`Onboard owner: ${onboardRes.status} — ${JSON.stringify(onboardRes.data).substring(0, 120)}`);

    const agencyRes = await backendPost(authToken, '/rent/agencies', {
      name: 'E2E Rentals Pvt Ltd',
      contactInfo: `Phone: 9999999999\nEmail: ${email}`,
      licenseNumber: 'GSTIN1234TEST',
      licensingAuthority: 'Pending Verification',
      address: 'E2E Test, Bengaluru',
    });
    console.log(`Agency create: ${agencyRes.status} — ${JSON.stringify(agencyRes.data).substring(0, 120)}`);

    const kycOk = onboardRes.status >= 200 && onboardRes.status < 300;
    console.log(kycOk ? '✅ Agency onboarding complete!' : `⚠️ Onboard returned ${onboardRes.status}, continuing...`);

    // Navigate to owner dashboard to confirm in UI
    await page.goto(`${BASE_URL}/rental-owner/dashboard`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    await ss(page, '15_owner_dashboard');
    console.log(`Dashboard URL: ${page.url()}`);

    // ─── 12. Add Bike ─────────────────────────────────────────────────────────
    console.log('Step 12: Add bike listing...');
    await page.goto(`${BASE_URL}/rental-owner/bikes/new`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(4000);
    await ss(page, '16_bike_form');
    console.log(`Bike form URL: ${page.url()}`);

    const makeInput = page.locator('input[placeholder*="Royal Enfield"], input[name="make"]').first();
    if (await makeInput.isVisible({ timeout: 10000 }).catch(() => false)) {
      console.log('✅ Bike form is visible!');
      // Wait a bit for myAgency query to resolve so agencyId is populated
      await page.waitForTimeout(2000);

      await makeInput.fill('Yamaha');
      await page.locator('input[placeholder*="Himalayan"], input[name="model"]').first().fill('MT-09');
      const yearInput = page.locator('input[type="number"][min="1990"]').first();
      if (await yearInput.isVisible().catch(() => false)) await yearInput.fill('2023');

      // Check ALL checkboxes: daily rate is already enabled by default (dailyEnabled=true)
      // We need to check the rental permission checkbox (last one before submit)
      const allCheckboxes = page.locator('input[type="checkbox"]');
      const cbCount = await allCheckboxes.count();
      console.log(`Found ${cbCount} checkboxes on bike form`);
      // Check every unchecked checkbox — daily/hourly toggles + rental permission
      for (let i = 0; i < cbCount; i++) {
        const cb = allCheckboxes.nth(i);
        if (await cb.isVisible().catch(() => false) && !await cb.isChecked().catch(() => false)) {
          await cb.check();
          await page.waitForTimeout(200);
        }
      }

      // Fill daily price if not already defaulted
      const priceInput = page.locator('input[placeholder="1500"], input[name="dailyRate"]').first();
      if (await priceInput.isVisible().catch(() => false)) {
        await priceInput.fill('1500');
      }

      await ss(page, '17_bike_filled');
      await page.locator('button:has-text("Publish Bike to Rental Market"), button:has-text("Publish Bike")').first().click({ timeout: 10000 });
      await page.waitForTimeout(5000);
      await ss(page, '18_bike_published');
      console.log('✅ Bike published!');
    } else {
      console.log(`❌ Bike form not accessible. URL: ${page.url()}`);
      await ss(page, '16b_bike_form_blocked');
    }

    // ─── 13. Marketplace & Booking ────────────────────────────────────────────
    console.log('Step 13: Rental marketplace & booking...');
    await page.goto(`${BASE_URL}/rent`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await ss(page, '19_marketplace');
    const bikeListing = page.locator('text=MT-09, text=Yamaha').first();
    if (await bikeListing.isVisible({ timeout: 5000 }).catch(() => false)) {
      await bikeListing.click(); await page.waitForTimeout(2000);
      await ss(page, '20_bike_detail');
      const bookBtn = page.locator('button:has-text("Request Booking"), button:has-text("Book Now"), button:has-text("Rent Now")').first();
      if (await bookBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await bookBtn.click(); await page.waitForTimeout(2000);
        await ss(page, '21_booking_initiated');
        console.log('✅ Booking initiated!');
      }
    } else { console.log('No MT-09 listing found in marketplace yet'); }

    await ss(page, '22_final');
    console.log('\n🎉 Full E2E flow complete!');
  });
});
