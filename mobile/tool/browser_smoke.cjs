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
const ride = {id:'ride-1', title:'Sunday coast ride', creator_id:'me', status:'PLANNED', privacy:'PUBLIC', participant_count:3, total_distance_km:42, scheduled_at:new Date(Date.now()+86400000*7).toISOString(), waypoints:[]};
const event = {id:'event-1',title:'Riders coffee meetup',description:'Meet the local riding community.',status:'PUBLISHED',start_at:ride.scheduled_at,event_type:'MEETUP',attendee_count:8,is_paid:false,location:{location_name:'Fort Kochi'}};
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
    const errors = [], unexpected = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/v1/**', async route => {
      const url = new URL(route.request().url()), p = url.pathname.replace('/api/v1','');
      let data;
      if (p === '/auth/login') data={access_token:'fixture-access',refresh_token:'fixture-refresh'};
      else if (p === '/users/me') data={id:'me',full_name:'Avery Rider',email:'rider@example.com'};
      else if (p === '/rides/stats/me') data={total:12,upcoming:2,total_distance_km:540,total_duration_min:900};
      else if (p === '/rides') data=[ride];
      else if (p === '/rides/ride-1') data=ride;
      else if (p === '/rides/ride-1/membership') data={is_member:true,is_creator:true};
      else if (p === '/rides/ride-1/participants') data=[];
      else if (p === '/events') data={data:[event],total:1};
      else if (p === '/events/event-1') data=event;
      else if (p === '/users/me/motorcycles' || p === '/users/me/emergency-contacts' || p === '/rides/invitations/me') data=[];
      else {unexpected.push(p); return route.fulfill({status:404,contentType:'application/json',body:JSON.stringify({message:'Unconfigured fixture '+p})});}
      return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await page.goto(`http://127.0.0.1:${server.address().port}`);
    await page.locator('flt-semantics-placeholder').evaluate(el => el.click());
    await page.getByRole('textbox', {name:'Email address'}).fill('rider@example.com');
    await page.getByRole('textbox', {name:'Password', exact:true}).fill('fixture-password');
    await page.screenshot({path:path.join(output,'sign-in.png')});
    await page.getByRole('button', {name:'Sign in', exact:true}).click();
    await page.waitForTimeout(2000);
    if (await page.locator('flt-semantics-placeholder').count()) await page.locator('flt-semantics-placeholder').evaluate(el => el.click());
    await page.getByRole('button', {name:'Plan a ride', exact:true}).waitFor();
    await page.screenshot({path:path.join(output,'rides.png')});
    await page.getByRole('tab', {name:'Events',exact:true}).click();
    await page.waitForTimeout(500);
    await page.screenshot({path:path.join(output,'events.png')});
    await page.getByRole('tab', {name:'You',exact:true}).click();
    await page.waitForTimeout(500);
    await page.screenshot({path:path.join(output,'profile.png')});
    await page.getByRole('tab', {name:'Rides',exact:true}).click();
    await page.setViewportSize({width:320,height:568});
    await page.waitForTimeout(500);
    await page.screenshot({path:path.join(output,'rides-small.png')});
    await page.getByRole('button', {name:'Plan a ride', exact:true}).click();
    await page.waitForTimeout(500);
    await page.screenshot({path:path.join(output,'create-ride-small.png')});
    console.log(JSON.stringify({errors,unexpected,output}));
    if(errors.length || unexpected.length) process.exitCode=1;
  } finally {await browser.close();server.close();}
})().catch(error=>{console.error(error);server.close();process.exitCode=1;});
