import urllib.request
import json
import ssl

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

req = urllib.request.Request('http://localhost:3001/api/v1/auth/login', 
    data=json.dumps({'email': 'admin@ridersync.com', 'password': 'password'}).encode('utf-8'),
    headers={'Content-Type': 'application/json'}
)
try:
    with urllib.request.urlopen(req, context=ctx) as response:
        login_data = json.loads(response.read().decode())
        print("Login success!", login_data.get('accessToken'))
except Exception as e:
    print("Error:", e)
    if hasattr(e, 'read'):
        print(e.read().decode())
