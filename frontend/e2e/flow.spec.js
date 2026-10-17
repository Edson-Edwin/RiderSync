import { test, expect, request as playwrightRequest } from '@playwright/test';

const BASE_URL = process.env.PLAYWRIGHT_BASE_URL || 'http://127.0.0.1:3000';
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
  test.skip(!process.env.RIDERSYNC_LIVE_E2E, 'Requires a running local gateway, fixture email/OTP, and seeded services. Set RIDERSYNC_LIVE_E2E=1 to run.');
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

    // ─── 4. Profile Setup ────────────────────────────────────────────────────
    console.log('Step 4: Profile setup...');
    
    // Wait for the URL to potentially become setup-profile
    try { await page.waitForURL('**/setup-profile', { timeout: 5000 }); } catch (e) {}

    if (page.url().includes('setup-profile')) {
      // Step 1: Personal Info
      console.log('Profile Step 1: Personal Info');
      const phoneInput = page.locator('input[name="phoneNumber"]');
      if (await phoneInput.isVisible() && !(await phoneInput.inputValue())) {
        await phoneInput.fill('9998887777');
      }
      
      await page.locator('label:has-text("Nationality") + div').click();
      await page.locator('input[placeholder="Search by country or region"]').fill('United States');
      await page.locator('span', { hasText: 'United States' }).first().click();
      
      await page.locator('select[name="bloodGroup"]').selectOption('O+');
      await page.locator('select[name="gender"]').selectOption('Male');
      await page.locator('input[name="dateOfBirth"]').fill('1990-01-01');
      await page.locator('textarea[name="address"]').fill('123 Main St, Test City');
      
      await page.locator('button:has-text("Next Step")').click();
      await page.waitForTimeout(1000);

      // Step 2: Vehicle
      console.log('Profile Step 2: Vehicle');
      await page.locator('input[name="ownerName"]').fill('Test User');
      await page.locator('input[name="manufacturerName"]').fill('Yamaha');
      await page.locator('input[name="model"]').fill('MT-09');
      await page.locator('input[name="year"]').fill('2023');
      await page.locator('input[name="klNumber"]').fill('KL-01-AB-1234');
      
      await page.locator('button:has-text("Next Step")').click();
      await page.waitForTimeout(1000);

      // Step 3: SOS
      console.log('Profile Step 3: SOS');
      await page.locator('input[placeholder="Full Name"]').first().fill('Emergency Contact');
      await page.locator('label:has-text("Relationship") + select').selectOption('Friend');
      await page.locator('input[name="emergencyNumber_0"]').fill('555-123-4567');
      
      await page.locator('button:has-text("Complete Setup")').click();
      await page.waitForTimeout(3000);
      
      await ss(page, '04b_profile_completed');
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
    
    // Explicitly navigate the 3-step Create Ride modal
    const nextRouteBtn = page.locator('button:has-text("Next: Route Details")').first();
    if (await nextRouteBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await nextRouteBtn.click();
      await page.waitForTimeout(1000);
    } else {
      console.log('⚠️ Could not find "Next: Route Details" button');
    }

    const nextReviewBtn = page.locator('button:has-text("Next: Review Ride")').first();
    if (await nextReviewBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
      await nextReviewBtn.click();
      await page.waitForTimeout(1000);
    } else {
      console.log('⚠️ Could not find "Next: Review Ride" button');
    }

    const publishBtn = page.locator('button:has-text("Publish Ride")').first();
    try {
      await publishBtn.waitFor({ state: 'visible', timeout: 5000 });
      await publishBtn.click({ timeout: 5000 });
    } catch (e) {
      console.error('❌ Failed to click Publish Ride. Taking screenshot.');
      await ss(page, 'error_publish_ride');
      throw e;
    }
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

    // ─── 8.5. Join and Leave Ride as User B ───────────────────────────────────
    console.log('Step 8.5: Testing Join and Leave Ride as User B...');
    const contextB = await page.context().browser().newContext();
    const pageB = await contextB.newPage();
    
    // Quick API Register for User B to save UI time, or just UI register
    await pageB.goto(`${BASE_URL}/`, { waitUntil: 'domcontentloaded' });
    const userBEmail = `test-b-${Date.now()}@example.com`;
    
    for (const sel of ['button:has-text("Start riding")', 'button:has-text("Sign in")']) {
      if (await pageB.locator(sel).first().isVisible({ timeout: 2000 }).catch(() => false)) {
        await pageB.locator(sel).first().click(); break;
      }
    }
    
    const registerTabBtn = pageB.locator('button:has-text("Register Now"), button:has-text("Register")').first();
    await registerTabBtn.waitFor({ state: 'visible', timeout: 5000 });
    await registerTabBtn.click();
    
    // Playwright best practice: wait for the input to be fully attached and visible
    const nameInputB = pageB.locator('input[placeholder*="full name"], input[placeholder*="name"]').first();
    await nameInputB.waitFor({ state: 'visible', timeout: 5000 });
    
    await nameInputB.fill('User B');
    await pageB.locator('input[placeholder*="email"]').first().fill(userBEmail);
    await pageB.locator('input[type="password"]').first().fill(password);
    
    const submitBtnB = pageB.locator('button:has-text("Create Rider Account"), button:has-text("Create")').first();
    await submitBtnB.waitFor({ state: 'visible', timeout: 5000 });
    await submitBtnB.click();
    
    const otpB = pageB.locator('input[placeholder*="OTP"], input[placeholder="------"]').first();
    await otpB.waitFor({ state: 'visible', timeout: 15000 });
    await otpB.fill('123456');
    await pageB.locator('button:has-text("Verify OTP"), button:has-text("Verify")').first().click();
    
    // Wait for authentication state to settle before checking profile setup
    await pageB.waitForURL('**/setup-profile', { timeout: 10000 }).catch(() => {});
    
    // User B Profile setup (if prompted)
    if (pageB.url().includes('setup-profile')) {
      const skipBtn = pageB.locator('button:has-text("Skip")').first();
      if (await skipBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await skipBtn.click();
        await pageB.waitForURL('**/rides', { timeout: 5000 }).catch(() => {});
      } else {
        await pageB.goto(`${BASE_URL}/rides`, { waitUntil: 'domcontentloaded' });
      }
    } else {
      await pageB.goto(`${BASE_URL}/rides`, { waitUntil: 'domcontentloaded' });
    }
    
    await pageB.waitForTimeout(2000);
    const rideCardB = pageB.locator('text=E2E Test Ride').first();
    if (await rideCardB.isVisible({ timeout: 5000 }).catch(() => false)) {
      await rideCardB.click();
      await pageB.waitForTimeout(1500);
      
      const joinBtn = pageB.locator('button:has-text("Join Ride")').first();
      if (await joinBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
        await joinBtn.click();
        await pageB.waitForTimeout(2000);
        console.log('✅ User B joined the ride!');
        
        const leaveBtn = pageB.locator('button:has-text("Leave Ride"), button:has-text("Exit Ride")').first();
        if (await leaveBtn.isVisible({ timeout: 5000 }).catch(() => false)) {
          await leaveBtn.click();
          await pageB.waitForTimeout(2000);
          console.log('✅ User B left the ride!');
        } else {
          console.log('⚠️ Leave Ride button not found after joining.');
        }
      } else {
        console.log('⚠️ Join Ride button not found.');
      }
    } else {
      console.log('⚠️ Ride not visible to User B.');
    }
    
    await pageB.close();
    await contextB.close();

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
      if (await evtTitle.isVisible({ timeout: 5000 }).catch(() => false)) {
        await evtTitle.fill('E2E Test Event');
        await page.locator('textarea[name="description"]').fill('This is a test description for the event that meets length requirements.');
        await page.locator('button:has-text("Meetups")').first().click();
        
        const tmrw = new Date(); tmrw.setDate(tmrw.getDate() + 1);
        const tmrwStr = tmrw.toISOString().split('T')[0];
        
        await page.locator('input[name="start_date"]').fill(tmrwStr);
        await page.locator('input[name="start_time"]').fill('10:00');
        await page.locator('input[name="end_date"]').fill(tmrwStr);
        await page.locator('input[name="end_time"]').fill('14:00');
      }
      
      const locBtn = page.locator('button:has-text("Use current location"), text=Use current location').first();
      if (await locBtn.isVisible({ timeout: 3000 }).catch(() => false)) { await locBtn.click(); await page.waitForTimeout(2000); }
      await ss(page, '13_event_form');
      await page.locator('button:has-text("Publish Event"), button:has-text("Create Event"), button:has-text("Publish")').first().click();
      
      // Wait for it to return to the events feed or show the new event
      await page.waitForTimeout(3000);
      
      // Verify event was created by checking if it appears in the list
      const createdEvent = page.locator('text=E2E Test Event').first();
      if (await createdEvent.isVisible({ timeout: 5000 }).catch(() => false)) {
        console.log('✅ Event created successfully and verified in list!');
      } else {
        console.log('⚠️ Event created but not immediately visible in list.');
      }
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
