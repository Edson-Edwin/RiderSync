import requests

# We know RideService is on port 8082
url = "http://localhost:8082/api/v1/rides/81333be2-628f-410f-8c31-7b79ebbfb7e1/participants"
# But we need a valid token. Since I don't have one, this will return 401.
# Wait, can I just look at the database to see if the user is a participant?
