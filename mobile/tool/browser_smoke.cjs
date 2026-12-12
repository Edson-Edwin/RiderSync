// Run after `flutter build web --release`. Uses the repository's Playwright.
// All API calls are isolated fixtures; no production data is read or written.
const { chromium } = require('../../frontend/node_modules/playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../build/web');
const output = path.resolve(__dirname, '../build/visual-review');
fs.mkdirSync(output, { recursive: true });
const mime = { '.html': 'text/html', '.js': 'application/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
  const file = path.resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://localhost').pathname));
  if (!file.startsWith(root + path.sep) && file !== root) { res.writeHead(403).end(); return; }
  const target = file === root || fs.existsSync(file) && fs.statSync(file).isDirectory() ? path.join(file, 'index.html') : file;
  if (!fs.existsSync(target)) { res.writeHead(404).end(); return; }
  res.setHeader('Content-Type', mime[path.extname(target)] || 'application/octet-stream');
  fs.createReadStream(target).pipe(res);
});
const loginFixture = {email:'rider@example.com', password:'fixture-password'};
const ride = {id:'ride-1', title:'Sunday coast ride', creator_id:'me', status:'PLANNED', privacy:'PUBLIC', participant_count:3, total_distance_km:42, scheduled_at:new Date(Date.now()+86400000*7).toISOString(), waypoints:[]};
const bike = {id:'bike-1',bikeTitle:'Royal Enfield Himalayan',make:'Royal Enfield',model:'Himalayan',year:2024,latitude:9.9,longitude:76.2,displacementCc:450,dailyPrice:900,status:'ACTIVE',agencyName:'Coastal Rentals',description:'A comfortable motorcycle for your next coastal trip.'};
const event = {id:'event-1',title:'Riders coffee meetup',description:'Meet the local riding community.',status:'PUBLISHED',start_at:ride.scheduled_at,event_type:'MEETUP',attendee_count:8,is_paid:false,location:{location_name:'Fort Kochi'}};
(async () => {
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch({ headless: true });
  const errors = [], unexpected = [], requests = [], consoleMessages = [], failedRequests = [], screenshots = [];
  let page, lastCheckpoint = 'browser-start', failure;
  try {
    page = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
    page.on('console', message => {
      if (['error', 'warning'].includes(message.type())) consoleMessages.push({type:message.type(),text:message.text()});
    });
    page.on('requestfailed', request => failedRequests.push({url:request.url().split('?')[0],error:request.failure()?.errorText}));
    const frame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const screenshot = async name => {
      await frame();
      await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
      lastCheckpoint = name;
      screenshots.push(name+'.png');
    };
    const enter = async (name, value, autofillName) => {
      const input = page.getByRole('textbox', {name,exact:true});
      await input.click();
      // Flutter sets the autofill name when its editing bridge attaches. A
      // focused semantics input can receive keys a frame before that happens.
      if (autofillName) {
        await input.and(page.locator(`input[name="${autofillName}"]:focus`)).waitFor();
      }
      // Flutter replaces the semantics input as focus changes. Native key events
      // reach its text-input bridge reliably; fill() can update a stale DOM node.
      await input.press('ControlOrMeta+A');
      await input.pressSequentially(value, {delay:20});
      await frame();
      if (await input.inputValue() !== value) throw new Error('Text input did not retain value: '+name);
    };
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url()), p = url.pathname.replace('/api/v1','');
      requests.push({method:route.request().method(),path:p});
      let data;
      if (p === '/auth/login') {
        const submitted = route.request().postDataJSON();
        if (submitted.email !== loginFixture.email || submitted.password !== loginFixture.password) {
          errors.push('Login did not submit the expected fixture credentials');
          return route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({message:'Invalid credentials'})});
        }
        data={access_token:'fixture-access',refresh_token:'fixture-refresh'};
      }
      else if (p === '/users/me') data={id:'me',full_name:'Avery Rider',email:'rider@example.com'};
      else if (p === '/rides/stats/me') data={total:12,upcoming:2,total_distance_km:540,total_duration_min:900};
      else if (p === '/rides') data=[ride];
      else if (p === '/rides/ride-1') data=ride;
      else if (p === '/rides/ride-1/membership') data={member:true,user_id:'me'};
      else if (p === '/rides/ride-1/participants') data=[];
      else if (p === '/chat/conversations') data={version:1,has_more:false,conversations:[{ride_id:'ride-1',title:'Sunday coast ride',unread_count:2,last_message:{sender_name:'Jamie',content:'See you at the meeting point'}}]};
      else if (p === '/chat/messages') data={messages:[{id:'message-1',sequence:'1',sender_id:'other',content:'See you at the meeting point',timestamp:new Date().toISOString()}],has_more:false,cleared_through:'0'};
      else if (p === '/chat/receipts') data={};
      else if (p === '/users/me/tickets') data=[{id:'ticket-1',event_id:'event-1',status:'PAID',price_paid:250,purchase_date:new Date().toISOString(),qr_code_hash:'fixture-entry-code'}];
      else if (p === '/geocoding/search') data={results:[{name:'Fort Kochi',city:'Kochi',state:'Kerala',country:'India',latitude:9.96,longitude:76.24}]};
      else if (p === '/rent/bikes/nearby') data={data:[bike],total:1,total_pages:1};
      else if (p === '/rent/bikes/bike-1') data=bike;
      else if (p === '/rent/bookings/me') data=[];
      else if (p === '/events/venue-changes') data=[];
      else if (p === '/events') data={data:[event],total:1};
      else if (p === '/events/event-1') data=event;
      else if (p === '/users/me/motorcycles' || p === '/users/me/emergency-contacts' || p === '/rides/invitations/me') data=[];
      else {unexpected.push(p); return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({message:'Unconfigured fixture '+p})});}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('flt-semantics-placeholder').evaluate(el => el.click());
    await enter('Email address',loginFixture.email,'email');
    await enter('Password',loginFixture.password,'current-password');
    await screenshot('sign-in');
    await page.getByRole('button', {name:'Login to RiderSync', exact:true}).click();
    lastCheckpoint = 'login-submitted';
    await page.getByRole('button', {name:'Plan a ride', exact:true}).waitFor();
    await screenshot('rides');
    await page.getByRole('tab', {name:'Events',exact:true}).click();
    await page.getByRole('textbox', {name:'Search events'}).waitFor();
    await page.getByRole('button', {name:/Riders coffee meetup/}).waitFor();
    await screenshot('events');
    await page.getByRole('tab', {name:'You',exact:true}).click();
    await page.getByRole('button', {name:/^Messages/}).waitFor();
    await screenshot('profile');
    await page.getByRole('button', {name:/^Messages/}).click();
    await page.getByRole('button', {name:/Sunday coast ride/}).waitFor();
    await screenshot('messages');
    await page.getByRole('button', {name:/Sunday coast ride/}).click();
    await page.getByRole('textbox', {name:'Message your group'}).waitFor();
    await screenshot('chat');
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('button', {name:/Sunday coast ride/}).waitFor();
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('button', {name:/^My tickets/}).waitFor();
    await page.getByRole('button', {name:/^My tickets/}).scrollIntoViewIfNeeded();
    await page.getByRole('button', {name:/^My tickets/}).click();
    await page.getByRole('button', {name:'View event',exact:true}).waitFor();
    await screenshot('tickets');
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('button', {name:/^Rent a bike/}).click();
    await page.getByRole('button', {name:'Choose a pickup area'}).waitFor();
    await screenshot('rentals');
    await page.getByRole('button', {name:'Choose a pickup area'}).click();
    await enter('Search a town or place','Fort Kochi');
    await page.getByRole('button', {name:/Fort Kochi/}).click();
    await page.getByRole('button', {name:/Royal Enfield Himalayan/}).waitFor();
    await page.getByRole('button', {name:/Royal Enfield Himalayan/}).scrollIntoViewIfNeeded();
    await screenshot('rental-results');
    await page.getByRole('button', {name:/Royal Enfield Himalayan/}).click();
    await page.getByRole('button', {name:'Choose pickup date and time'}).waitFor();
    await screenshot('rental-details');
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('button', {name:'My bookings',exact:true}).click();
    await page.getByRole('group').filter({hasText:'Your next ride awaits'}).waitFor();
    await screenshot('rental-bookings');
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('button', {name:'My bookings',exact:true}).waitFor();
    await page.getByRole('button', {name:/^Back/}).click();
    await page.getByRole('tab', {name:'Rides',exact:true}).click();
    await page.setViewportSize({width:320,height:568});
    await page.getByRole('button', {name:'Plan a ride',exact:true}).waitFor();
    await screenshot('rides-small');
    await page.getByRole('button', {name:'Plan a ride', exact:true}).click();
    await page.getByRole('textbox', {name:'Ride name'}).waitFor();
    await screenshot('create-ride-small');
    if(errors.length || unexpected.length) throw new Error('Browser errors or unconfigured API requests were observed');
  } catch (error) {
    failure = {message:error.message,stack:error.stack};
    process.exitCode = 1;
    if (page) {
      try {
        await page.screenshot({path:path.join(output,'failure.png'),animations:'disabled'});
        const semantics = await page.locator('[role]').evaluateAll(elements => elements.map(element => ({
          role:element.getAttribute('role'), label:element.getAttribute('aria-label'),
          text:element.textContent?.slice(0,300),
        })));
        fs.writeFileSync(path.join(output,'failure-semantics.json'),JSON.stringify(semantics,null,2));
      } catch (captureError) { failure.captureError = captureError.message; }
    }
  } finally {
    const report = {status:failure?'failed':'passed',lastCheckpoint,screenshots,errors,unexpected,requests,consoleMessages,failedRequests,failure,output};
    fs.writeFileSync(path.join(output,'browser-report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
    await browser.close();server.close();
  }
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
