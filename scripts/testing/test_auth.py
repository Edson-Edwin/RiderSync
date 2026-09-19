import requests
auth_resp = requests.post('http://localhost:8081/api/v1/auth/login', json={
    'email': 'admin@roadsync.com',
    'password': 'password123'
})
print("Auth Response:", auth_resp.status_code, auth_resp.text)
