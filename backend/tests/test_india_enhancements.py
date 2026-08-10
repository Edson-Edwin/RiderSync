import pytest
from app.core.india_utils import (
    get_indian_emergency_contacts,
    calculate_inr_fuel_split,
    is_within_india_bounding_box,
)

def test_indian_emergency_contacts():
    contacts = get_indian_emergency_contacts()
    assert len(contacts) >= 5
    numbers = [c["number"] for c in contacts]
    assert "112" in numbers
    assert "100" in numbers
    assert "108" in numbers
    assert "1033" in numbers
    assert "1091" in numbers

def test_calculate_inr_fuel_split():
    # Example: 300 km ride, 30 km/L mileage, ₹100/L petrol price, 4 riders
    res = calculate_inr_fuel_split(distance_km=300.0, mileage_kpl=30.0, petrol_price_inr=100.0, rider_count=4)
    assert res["currency"] == "INR"
    assert res["currency_symbol"] == "₹"
    assert res["total_fuel_liters"] == 10.0
    assert res["total_cost_inr"] == 1000.0
    assert res["cost_per_rider_inr"] == 250.0

def test_is_within_india_bounding_box():
    assert is_within_india_bounding_box(34.2787, 77.6047) is True  # Leh
    assert is_within_india_bounding_box(12.9716, 77.5946) is True  # Bengaluru
    assert is_within_india_bounding_box(19.0760, 72.8777) is True  # Mumbai
    assert is_within_india_bounding_box(28.6139, 77.2090) is True  # New Delhi
    assert is_within_india_bounding_box(9.5283, 76.8227) is True   # Kanjirappally, Kerala
    assert is_within_india_bounding_box(51.5074, -0.1278) is False  # London
    assert is_within_india_bounding_box(37.7749, -122.4194) is False  # San Francisco
