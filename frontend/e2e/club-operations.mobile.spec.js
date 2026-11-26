import { test, expect } from './fixtures/test';
import { installMobileFixtures, mobileRide, mobileUser } from './fixtures/mobile';

const clubPath = '**/api/v1/rides/clubs/hills';
const ridePath = '**/api/v1/rides/ride-one';
const owner = { user_id: mobileUser.id, display_name: 'Tara', role: 'OWNER', status: 'ACCEPTED' };
const sweep = { user_id: 'sweep', display_name: 'Sam', role: 'ORGANIZER', status: 'ACCEPTED' };
const rider = { user_id: 'rider', display_name: 'Mira', role: 'MEMBER', status: 'ACCEPTED' };
const members = [owner, sweep, rider];
const button = (page, name) => page.getByRole('button', { name, exact: true });

async function installClub(page, actor) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installMobileFixtures(page);
  await page.route('**/api/v1/users/me', route => route.fulfill({ json: {
    ...mobileUser, id: actor.user_id, full_name: actor.display_name, fullName: actor.display_name,
  } }));
  await page.route(clubPath, route => route.fulfill({ json: {
    id: 'hills', name: 'Hills Club', my_status: 'ACCEPTED', my_role: actor.role, members, notices: [],
  } }));
}

test('a leader accepts a first-ride buddy and hands a departure follow-up to the sweep', async ({ page, browser }) => {
  const sweepPage = await browser.newPage();
  const tasks = [];
  let matched = false;
  try {
    for (const [screen, actor] of [[page, owner], [sweepPage, sweep]]) {
      await installClub(screen, actor);
      await screen.routeWebSocket(/\/ws\/tracking/, () => {});
      const roster = members.map(m => ({
        user_id: m.user_id, full_name: m.display_name, status: 'ACCEPTED',
        role: m === owner ? 'OWNER' : m === sweep ? 'SWEEP' : 'RIDER',
      }));
      await screen.route(ridePath, route => route.fulfill({ json: {
        ...mobileRide, status: 'PLANNED', privacy: 'PRIVATE', participants: roster,
      } }));
      await screen.route(ridePath + '/participants', route => route.fulfill({ json: roster }));
      await screen.route(ridePath + '/leadership', route => route.fulfill({ json: {
        owner_id: owner.user_id, revision: 1, offers: [], history: [],
      } }));
      await screen.route(ridePath + '/my-buddies', route => route.fulfill({ json: matched && actor === owner
        ? [{ club_id: 'hills', club_name: 'Hills Club', partner_name: 'Mira', landmark: 'West entrance' }] : [] }));
      await screen.route(ridePath + '/departure-board', route => route.fulfill({ json: {
        can_assign: actor === owner, writable: true, checked_in: 1, joining_later: 1, awaiting_confirmation: 1,
        members: roster.map((m, i) => ({ ...m, departure_confirmed: i === 0, rsvp: ['GOING','LATE','UNKNOWN'][i] })),
        follow_ups: tasks,
      } }));
      await screen.route(ridePath + '/departure-board/follow-ups/**', route => {
        const id = new URL(route.request().url()).pathname.split('/').at(-1);
        if (id === 'resolution') tasks[0].resolved = route.request().postDataJSON().resolved;
        else tasks.push({ id, ...route.request().postDataJSON(), resolved: false });
        return route.fulfill({ json: {} });
      });
    }
    await page.route(clubPath + '/welcome', route => route.fulfill({ json: {
      card: { landmark: 'West entrance', signals: 'Mirror the leader', pace: 'Steady', overtaking: 'Ask first', separation: 'Wait at regroup' },
      rides: [mobileRide], linkable_rides: [], can_edit: true,
    } }));
    const buddies = clubPath + '/welcome/rides/ride-one/buddies';
    await page.route(buddies, route => route.fulfill({ json: { can_accept: true, can_request: false,
      requests: [{ rider_id: rider.user_id, rider_name: rider.display_name,
        buddy_id: matched ? owner.user_id : null, buddy_name: matched ? owner.display_name : null }],
    } }));
    await page.route(buddies + '/requests/rider/accept', route => {
      matched = true;
      return route.fulfill({ json: {} });
    });
    await page.goto('/clubs/hills');
    await button(page, 'Open welcome card and buddies').click();
    await button(page, 'Be Mira’s buddy').click();
    await expect(page.getByText('Meet Mira at West entrance.')).toBeVisible();
    await page.getByRole('link', { name: 'Open ride details' }).click();
    await button(page, 'Expand sheet').click();
    await button(page, 'Show departure details').click();
    await expect(page.getByText('1 checked in · 1 joining later · 1 awaiting confirmation')).toBeVisible();
    await expect(page.getByText(/Meet Mira at West entrance/)).toBeVisible();
    await page.getByLabel('Follow up with').selectOption(rider.user_id);
    await page.getByRole('combobox', { name: 'Assign to', exact: true }).selectOption(sweep.user_id);
    await page.getByLabel('Follow-up note').fill('Confirm arrival at the west entrance');
    await button(page, 'Assign follow-up').click();
    await expect(page.getByText('Confirm arrival at the west entrance')).toBeVisible();
    await page.close();
    await sweepPage.goto('/rides/ride-one');
    await button(sweepPage, 'Expand sheet').click();
    await button(sweepPage, 'Show departure details').click();
    await expect(sweepPage.getByText('Assigned to You')).toBeVisible();
    await button(sweepPage, 'Mark done').click();
    await expect(sweepPage.getByText('Done · Mira')).toBeVisible();
  } finally { await sweepPage.close(); }
});

test('the owner grants temporary route cover and opens a dated route in the private planner', async ({ page }) => {
  await installClub(page, owner);
  const duties = { mine: [], assignments: [], audit: [], can_assign: true };
  await page.route(clubPath + '/duties', route => route.fulfill({ json: duties }));
  await page.route(clubPath + '/duties/rider/ROUTES', route => {
    const { expires_at } = route.request().postDataJSON();
    expect(expires_at).toBeTruthy();
    duties.assignments = [{ user_id: rider.user_id, duty: 'ROUTES', expires_at }];
    duties.audit = [{ id: 1, actor_name: 'Tara', action: 'GRANTED', duty: 'ROUTES',
      target_name: 'Mira', changed_at: new Date().toISOString(), expires_at }];
    return route.fulfill({ json: {} });
  });
  const routeNote = { kind: 'ENTRANCE', text: 'West gate', last_ridden: '2026-04-01' };
  await page.route(clubPath + '/routes', route => route.fulfill({ json: [
    { id: 'ridge', revision: 3, name: 'Ridge circuit', notes: [routeNote] },
  ] }));
  await page.route(clubPath + '/routes/ridge/draft?expected_revision=3', route => route.fulfill({ json: {
    draft: { title: 'Ridge circuit', description: 'West gate (last ridden 2026-04-01)', privacy: 'PRIVATE', waypoints: [] },
  } }));
  await page.goto('/clubs/hills');
  await page.getByText('Club duties and volunteers', { exact: true }).click();
  await page.getByLabel('Give responsibility to').selectOption(rider.user_id);
  await page.getByRole('combobox', { name: 'Duty', exact: true }).selectOption('ROUTES');
  await page.getByLabel('Cover ends', { exact: false }).fill('2035-04-15T10:00');
  await button(page, 'Save duty').click();
  await expect(page.getByText(/Tara · granted · Route plans · Mira/)).toBeVisible();
  await page.getByText('Club route library', { exact: true }).click();
  await expect(page.getByText('2026-04-01')).toBeVisible();
  await button(page, 'Copy Ridge circuit to ride planner').click();
  await button(page, 'Open copy in planner').click();
  await expect(page.getByLabel('Ride Title')).toHaveValue('Ridge circuit');
  await page.getByLabel('Ride Title').fill('Sunday circuit');
  await page.goto('/clubs/hills');
  await page.getByText('Club route library', { exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ridge circuit' })).toBeVisible();
});

test('a reporter retries a private report and receives a response from an alternate reviewer', async ({ page, browser }) => {
  const reviewerPage = await browser.newPage();
  const reports = [], writes = [];
  let reads = 0;
  try {
    for (const [screen, actor] of [[page, rider], [reviewerPage, sweep]]) {
      await installClub(screen, actor);
      await screen.route(clubPath + '/incidents?*', route => {
        reads++;
        return route.fulfill({ json: reports.map(({description,response,...summary})=>summary) });
      });
      await screen.route(clubPath + '/incidents/**', route => {
        const { pathname } = new URL(route.request().url());
        if (route.request().method()==='GET') return route.fulfill({json:reports.find(r=>r.id===pathname.split('/').at(-1))});
        const body = route.request().postDataJSON();
        if (pathname.endsWith('/response')) {
          Object.assign(reports[0], body, { responded_at: new Date().toISOString() });
        } else {
          writes.push(pathname);
          if (!reports.length) reports.push({ ...body, reporter_id: rider.user_id, id: pathname.split('/').at(-1) });
          if (writes.length === 1) return route.fulfill({ status: 503, json: { message: 'Confirmation unavailable' } });
        }
        return route.fulfill({ json: {} });
      });
    }
    await page.goto('/clubs/hills');
    await expect(page.getByRole('heading', { name: 'Hills Club' })).toBeVisible();
    expect(reads).toBe(0);
    const summary = page.getByText('Private incident reporting', { exact: true });
    await summary.click();
    const intake = page.locator('form').filter({ has: page.getByLabel('Incident details') });
    await intake.getByLabel('Report concerns').selectOption(owner.user_id);
    await expect(intake.getByLabel('Private reviewer').locator('option')).toHaveCount(2);
    await intake.getByLabel('Private reviewer').selectOption(sweep.user_id);
    await intake.getByLabel('What happened?').selectOption('NEAR_MISS');
    await intake.getByLabel('Incident details').fill('Fixture near miss at the gate');
    await button(intake, 'Submit private report').click();
    await expect(page.getByRole('alert').filter({ hasText: 'Confirmation unavailable' })).toBeVisible();
    await button(intake, 'Submit private report').click();
    await expect(intake.getByLabel('Incident details')).toHaveValue('');
    expect(writes).toHaveLength(2);
    expect(writes[0]).toBe(writes[1]);
    await reviewerPage.goto('/clubs/hills');
    await reviewerPage.getByText('Private incident reporting', { exact: true }).click();
    await reviewerPage.getByLabel('Reply to reporter').fill('I will follow up privately.');
    await button(reviewerPage, 'Send private response').click();
    await button(reviewerPage,'Read details').click();
    await expect(reviewerPage.getByText(/Reviewer response · I will follow up privately/)).toBeVisible();
    await summary.click();
    await expect(page.getByText('Fixture near miss at the gate')).toHaveCount(0);
    await summary.click();
    await button(page,'Read details').click();
    await expect(page.getByText(/I will follow up privately/)).toBeVisible();
  } finally { await reviewerPage.close(); }
});

test('a treasurer confirms dues and a rider opts into an expense before finalizing and exporting', async ({ page }) => {
  await installClub(page, owner);
  const ledger = { can_manage: true, trips: [{ ride_id: mobileRide.id, title: mobileRide.title }], renewals: [], expenses: [] };
  await page.route(clubPath + '/ledger?*', route => route.fulfill({ json: ledger }));
  await page.route(clubPath + '/ledger/**', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/export')) return route.fulfill({ json: { csv: 'kind,amount_minor\r\nrenewal,9950\r\n' } });
    if (pathname.endsWith('/confirmation')) {
      expect(route.request().postDataJSON().amount_minor).toBe(9950);
      ledger.renewals[0].confirmed_at = new Date().toISOString();
    } else if (pathname.includes('/renewals/')) {
      ledger.renewals.push({ member_id: rider.user_id, member_name: rider.display_name,
        due_date: '2030-03-01', amount_minor: route.request().postDataJSON().amount_minor });
    } else if (pathname.endsWith('/participation')) {
      ledger.expenses[0].shares.push({ member_id: owner.user_id, member_name: owner.display_name, amount_minor: 12550 });
    } else if (pathname.endsWith('/close')) ledger.expenses[0].closed_at = new Date().toISOString();
    else ledger.expenses.push({ id: pathname.split('/').at(-1), ...route.request().postDataJSON(), created_by: owner.user_id, shares: [] });
    return route.fulfill({ json: {} });
  });
  await page.goto('/clubs/hills');
  await page.getByText('Club ledger', { exact: true }).click();
  const dues = page.locator('form').filter({ has: page.getByLabel('Renewal date') });
  await dues.getByLabel('Member').selectOption(rider.user_id);
  await dues.getByLabel('Renewal date').fill('2030-03-01');
  await dues.getByLabel('Amount (INR)').fill('99.50');
  await button(dues, 'Save renewal').click();
  await page.getByRole('button', { name: /Confirm payment of .*99.50/ }).click();
  await expect(page.getByText(/Mira · Due 2030-03-01.*Payment confirmed/)).toBeVisible();
  const expense = page.locator('form').filter({ has: page.getByLabel('Expense description') });
  await expense.getByLabel('Trip').selectOption(mobileRide.id);
  await expense.getByLabel('Expense description').fill('Breakfast');
  await expense.getByLabel('Amount (INR)').fill('125.50');
  await button(expense, 'Propose expense').click();
  await expect(button(page, 'Finalize split for 0 riders')).toBeDisabled();
  await button(page, 'Join this expense').click();
  await button(page, 'Finalize split for 1 riders').click();
  await expect(page.getByText('Final split · 1 joined')).toBeVisible();
  const download = page.waitForEvent('download');
  await button(page, 'Export ledger CSV').click();
  expect((await download).suggestedFilename()).toBe('club-ledger.csv');
});

test('a year of incident reports opens as one page of summaries and fetches only the selected body', async ({page}) => {
  await installClub(page,rider);
  const reports = Array.from({length:365},(_,index)=>({
    id:'report-'+index, category:'NEAR_MISS', reporter_id:rider.user_id, reviewer_id:sweep.user_id,
    subject_id:null, responded_at:null, description:'Synthetic observation '+index+' '+'.'.repeat(2000), response:null,
  }));
  const pages=[], details=[];
  await page.route(clubPath+'/incidents?*',route=>{
    const params=new URL(route.request().url()).searchParams;
    expect(params.get('summary')).toBe('true');
    const start=25*Number(params.get('page'));
    const payload=reports.slice(start,start+25).map(item=>({...item,description:null,response:null}));
    pages.push(Buffer.byteLength(JSON.stringify(payload)));
    return route.fulfill({json:payload});
  });
  await page.route(clubPath+'/incidents/**',route=>{
    const id=new URL(route.request().url()).pathname.split('/').at(-1);
    details.push(id);
    return route.fulfill({json:reports.find(item=>item.id===id)});
  });
  await page.goto('/clubs/hills');
  await page.getByText('Private incident reporting',{exact:true}).click();
  await expect(button(page,'Read details')).toHaveCount(25);
  expect(details).toEqual([]);
  expect(pages).toHaveLength(1);
  expect(pages[0]).toBeLessThan(10000);
  await button(page,'Older reports').click();
  await button(page,'Read details').first().click();
  await expect(page.getByText(/^Synthetic observation 25 /)).toBeVisible();
  expect(details).toEqual(['report-25']);
  console.log('Incident fixture JSON bytes:',{full:Buffer.byteLength(JSON.stringify(reports)),firstSummaryPage:pages[0]});
});
