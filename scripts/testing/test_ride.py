import requests

auth_resp = requests.post('http://localhost:8081/api/v1/auth/login', json={
    'email': 'admin@roadsync.com',
    'password': 'password123'
})
token = auth_resp.json().get('access_token')

ride_resp = requests.post('http://localhost:8082/api/v1/rides', json={
    'title': 'Test Ride',
    'description': 'Testing',
    'ride_type': 'PRIVATE',
    'vehicle_profile': 'motorcycle',
    'waypoints': []
}, headers={'Authorization': f'Bearer {token}'})
print("Ride Status:", ride_resp.status_code)
print("Ride Response:", ride_resp.text)
