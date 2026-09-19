const http = require('http');

const options = {
  hostname: 'localhost',
  port: 8082,
  path: '/api/v1/rides/7741dfed-cc0d-464e-9dde-d8b0fc34865c/participants',
  method: 'GET',
};

const req = http.request(options, res => {
  console.log(`statusCode: ${res.statusCode}`);
  let data = '';
  res.on('data', d => { data += d; });
  res.on('end', () => { console.log('BODY:', data); });
});

req.on('error', error => { console.error(error); });
req.end();
