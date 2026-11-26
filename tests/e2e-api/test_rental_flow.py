def test_create_and_fetch_rental(base_url, rider):
    session, _ = rider

    def create(path, payload):
        response = session.post(base_url + path, json=payload, timeout=15)
        response.raise_for_status()
        return response

    create("/rent/owner/onboard", {"businessName": "Fixture Rentals"})
    agency = create("/rent/agencies", {"name": "Fixture Agency", "latitude": 9, "longitude": 76}).json()["id"]
    bike = create("/users/me/motorcycles", {"make": "Test", "model": "Road", "year": 2025, "displacement_cc": 350}).json()["id"]
    listing = create("/rent/bikes", {"motorcycleId": bike, "agencyId": agency, "make": "Test", "model": "Road", "year": 2025,
                     "dailyPrice": 1000, "longitude": 76, "latitude": 9, "hasRentalPermission": True, "hasRc": True,
                     "hasPermit": True, "hasInsurance": True, "hasPuc": True}).json()["id"]
    nearby = session.get(f"{base_url}/rent/bikes/nearby", params={"lat": 9, "lon": 76, "radius": 10000}, timeout=10)
    nearby.raise_for_status()
    assert any(row["id"] == listing for row in nearby.json())
