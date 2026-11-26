import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileUser, mobileBooking, mobileEvent } from './fixtures/mobile';
import { chooseDate, chooseRange, openRange, rangeDay } from './fixtures/datePicker';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, timezoneId: 'America/Los_Angeles' });

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => console.log('Date picker browser error:', error.message));
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('ErrorBoundary')) console.log(message.text()); });
});

test('birthday year selection, clearing, and save survive reload without a timezone shift', async ({ page }) => {
  await installMobileFixtures(page);
  let profile = { ...mobileUser, date_of_birth: '1999-04-05' };
  await page.route('**/api/v1/users/me', route => {
    if (route.request().method() === 'PATCH') profile = { ...profile, ...route.request().postDataJSON() };
    return route.fulfill({ json: profile });
  });
  await page.goto('/profile');
  await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Apr 5, 1999');
  await chooseDate(page, 'Date of Birth', '1988-02-29');
  await page.getByRole('button', { name: 'Save Profile Changes' }).click();
  await expect(page.getByText('Profile updated successfully.')).toBeVisible();
  expect(profile.date_of_birth).toBe('1988-02-29');
  await page.reload({ waitUntil: 'domcontentloaded' }); await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Feb 29, 1988');
  await page.getByLabel('Date of Birth', { exact: true }).click();
  await page.getByRole('dialog', { name: /calendar$/ }).getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByLabel('Date of Birth', { exact: true })).toContainText('Select a date');
});

test('event ranges commit together and the end remains optional', async ({ page }) => {
  await installMobileFixtures(page);
  await page.goto('/events/create');
  await chooseDate(page, 'Start Date *', '2027-01-15');
  await page.getByLabel('Add end date and time').check();
  const calendar = await openRange(page, 'Event dates');
  await (await rangeDay(calendar, '2027-01-16')).click();
  await (await rangeDay(calendar, '2027-01-15')).click();
  await calendar.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(calendar).toBeHidden();
  await expect(page.locator('input[name="start_date"]')).toHaveValue('2027-01-15');
  await expect(page.locator('input[name="end_date"]')).toHaveValue('2027-01-16');
  await page.getByLabel('End Time *', { exact: true }).fill('18:30');
  await page.getByLabel('Add end date and time').uncheck();
  await expect(page.getByRole('button', { name: 'Start Date *', exact: true })).toContainText('Jan 15, 2027');
  await expect(page.locator('input[name="end_date"]')).toHaveCount(0);
  await expect(page.locator('input[name="end_time"]')).toHaveCount(0);
});

test('calendar opens above clipped forms, stays in a 320px viewport, and restores keyboard focus', async ({ page }) => {
  await installMobileFixtures(page); await page.setViewportSize({ width: 320, height: 480 });
  await page.goto('/rent/bikes/listing-one');
  const trigger = page.getByRole('button', { name: /^Rental dates:/ });
  await trigger.scrollIntoViewIfNeeded();
  await trigger.evaluate(element => { element.closest('.app-date-field').parentElement.style.overflow = 'hidden'; });
  await trigger.click();
  const calendar = page.getByRole('dialog', { name: 'Rental dates', exact: true });
  await expect(calendar).toBeInViewport();
  await expect.poll(async () => { const box = await calendar.boundingBox(); return box.x + box.width; }).toBeLessThanOrEqual(321);
  const box = await calendar.boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(321);
  expect(box.y).toBeGreaterThanOrEqual(0); expect(box.y + box.height).toBeLessThanOrEqual(481);
  expect(await calendar.evaluate(element => element.parentElement.matches(':popover-open'))).toBe(true);
  const focusedDay = await calendar.locator('[data-date]:focus').getAttribute('data-date');
  await page.keyboard.press('ArrowRight');
  await expect(calendar.locator('[data-date]:focus')).toHaveCount(1);
  await expect(calendar.locator('[data-date]:focus')).not.toHaveAttribute('data-date', focusedDay);
  await page.keyboard.press('Escape'); await expect(calendar).toBeHidden();
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(calendar).toBeInViewport();
  await expect(calendar.locator(':scope > div').first()).toHaveCSS('opacity', '1');
  await expect.poll(() => calendar.evaluate(panel => Math.abs(panel.parentElement.clientHeight - panel.offsetHeight))).toBeLessThanOrEqual(1);
  await page.screenshot({ path: '/tmp/ridersync-arc-date-range-picker-mobile.png' });
  await page.mouse.click(4, 4);
  await expect(calendar).toBeHidden();
});

test('hourly and daily rentals allow same-day trips but reject a return at pickup time', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installMobileFixtures(page);
  let booked;
  await page.route('**/api/v1/rent/bookings', route => {
    booked = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { ...mobileBooking, ...booked, status: 'PENDING' } });
  });
  await page.goto('/rent/bikes/listing-one');
  await page.getByRole('button', { name: /^Daily ₹/ }).click();
  await chooseRange(page, 'Rental dates', '2027-01-15', '2027-01-15');
  await page.getByLabel('Start time', { exact: true }).fill('10:00');
  await page.getByLabel('End time', { exact: true }).fill('10:00');
  const book = page.getByRole('button', { name: 'Book Now', exact: true });
  await expect(book).toBeDisabled();
  await expect(page.getByRole('alert')).toHaveText('Choose a return time after pickup.');
  await page.getByLabel('End time', { exact: true }).fill('18:30');
  await book.click();
  await expect(page.getByText('Rate (daily)', { exact: true })).toBeVisible();
  await expect(page.getByText('1 days', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  expect(booked).toBeUndefined();

  await page.getByRole('button', { name: /^Hourly ₹/ }).click();
  await page.getByLabel('End time', { exact: true }).fill('');
  await expect(book).toBeDisabled();
  await page.getByLabel('End time', { exact: true }).fill('18:30');
  await book.click();
  await page.getByRole('button', { name: 'Send booking request', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Booking Requested!' })).toBeVisible();
  expect(booked).toMatchObject({ startTime: '2027-01-15T18:00:00.000Z', endTime: '2027-01-16T02:30:00.000Z', pricingUnit: 'HOURLY' });
});

test('editing event dates saves local instants and can clear the optional end', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installMobileFixtures(page);
  let event = { ...mobileEvent, creator_id: mobileUser.id, visibility: 'PUBLIC', start_at: '2027-01-15T17:00:00Z', end_at: '2027-01-16T02:00:00Z',
    location: { location_name: 'Riders Cafe', latitude: 9.93, longitude: 76.26 } };
  let updated;
  await page.route('**/api/v1/events/event-one', route => {
    if (route.request().method() === 'PATCH') { updated = route.request().postDataJSON(); event = { ...event, ...updated }; }
    return route.fulfill({ json: event });
  });
  await page.goto('/events/event-one/edit');
  await expect(page.getByLabel('Add end date and time')).toBeChecked();
  await chooseRange(page, 'Event dates', '2027-01-16', '2027-01-17');
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect.poll(() => updated?.end_at).toBe('2027-01-18T02:00:00.000Z');
  expect(updated.start_at).toBe('2027-01-16T17:00:00.000Z');
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  await page.goto('/events/event-one/edit');
  await page.getByLabel('Add end date and time').uncheck();
  await page.getByRole('button', { name: 'Save Changes', exact: true }).click();
  await expect.poll(() => updated?.end_at).toBe(null);
  await expect(page.getByRole('heading', { name: event.title })).toBeVisible();
  await page.goto('/events/event-one/edit');
  await expect(page.getByLabel('Add end date and time')).not.toBeChecked();
  await expect(page.getByRole('button', { name: 'Start Date *', exact: true })).toContainText('Jan 16, 2027');
});

test('wide screens show two months and reduced motion keeps range selection usable', async ({ page }) => {
  await installMobileFixtures(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/rent/bikes/listing-one');
  const calendar = await openRange(page, 'Rental dates');
  await expect(calendar.getByRole('grid')).toHaveCount(2);
  await (await rangeDay(calendar, '2027-01-31')).click();
  await (await rangeDay(calendar, '2027-02-02')).click();
  await calendar.getByRole('button', { name: 'Apply', exact: true }).click();
  await expect(calendar).toBeHidden();
  await expect(page.locator('input[name="rental_start_date"]')).toHaveValue('2027-01-31');
  await expect(page.locator('input[name="rental_end_date"]')).toHaveValue('2027-02-02');
});

test('ride date uses the same picker and retains its selected value through the route step', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installMobileFixtures(page); await page.setViewportSize({ width: 320, height: 844 }); await page.goto('/rides');
  await page.getByRole('button', { name: /Plan a ride/i }).click();
  await page.getByLabel('Ride Title').fill('Arc date picker ride');
  await chooseDate(page, 'Ride Date & Time', '2027-01-15');
  await page.getByRole('button', { name: /Next: Route Details/ }).click();
  await page.getByRole('button', { name: /Back/ }).click();
  await expect(page.getByLabel('Ride Date & Time')).toContainText('Jan 15, 2027');
  expect(await page.locator('main').first().evaluate(element => element.scrollWidth)).toBeLessThanOrEqual(321);
});

test('publishing a map-planned ride preserves the chosen local departure instant', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2027-01-01T12:00:00Z'));
  await installMobileFixtures(page); await page.setViewportSize({ width: 1280, height: 900 });
  let published;
  await page.route(/\/api\/v1\/rides(?:\?.*)?$/, route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const query = new URL(route.request().url()).searchParams;
    expect(Number(query.get('draft_revision'))).toBeGreaterThan(0);
    expect(query.get('draft_request_id')).toBeTruthy();
    published = route.request().postDataJSON();
    return route.fulfill({ status: 201, json: { ...published, id: 'ride-one', creator_id: mobileUser.id } });
  });
  await page.route('**/api/v1/geocoding/search?**', route => {
    const start = new URL(route.request().url()).searchParams.get('q').includes('Kochi');
    return route.fulfill({ json: { results: [{ name: start ? 'Kochi stop' : 'Thrissur stop', latitude: start ? 9.93 : 10.52, longitude: start ? 76.26 : 76.21 }] } });
  });
  await page.route('**/api/v1/routing/calculate-route', route => route.fulfill({ json: {
    geometry: { type: 'LineString', coordinates: [[76.26, 9.93], [76.21, 10.52]] }, distance_meters: 75000, duration_seconds: 5400, eta_formatted: '1 hrs 30 mins', instructions: [],
  } }));
  await page.goto('/rides'); await page.getByRole('button', { name: /Plan a ride/i }).click();
  await page.getByLabel('Ride Title').fill('Scheduled map ride');
  await page.getByPlaceholder('Or paste cover image URL (https://...)').fill('https://cdn.example.com/ride-cover.webp');
  await chooseDate(page, 'Ride Date & Time', '2027-01-15');
  await page.getByRole('button', { name: /Next: Route Details/ }).click();
  await page.getByRole('button', { name: 'Open Map', exact: true }).click();
  await page.getByPlaceholder('Choose starting point...').fill('Kochi');
  await page.getByRole('button', { name: 'Kochi stop Landmark', exact: true }).click();
  await page.getByPlaceholder('Choose destination...').fill('Thrissur');
  await page.getByRole('button', { name: 'Thrissur stop Landmark', exact: true }).click();
  await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Review Ride Details' });
  await expect(review.getByRole('listitem').filter({ hasText: 'Kochi stop' })).toContainText('9.9300, 76.2600');
  await expect(review.getByRole('listitem').filter({ hasText: 'Thrissur stop' })).toContainText('10.5200, 76.2100');
  await expect(review.getByText('75.0 km · Estimated time 1 hrs 30 mins', { exact: true })).toBeVisible();
  await review.getByRole('button', { name: 'Edit Route on Map' }).click();
  await expect(review).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review Ride', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Review Ride', exact: true }).click();
  await page.getByRole('button', { name: 'Publish Ride', exact: true }).click();
  await expect.poll(() => published?.scheduled_at).toBe('2027-01-15T16:30:00.000Z');
  expect(published.image_url).toBe('https://cdn.example.com/ride-cover.webp');
});
