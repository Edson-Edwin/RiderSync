from typing import Dict, Any, List

INDIAN_EMERGENCY_HOTLINES = [
    {"name": "National Emergency Response System", "number": "112", "description": "Single emergency helpline across India"},
    {"name": "Police Control Room", "number": "100", "description": "Police emergency hotline"},
    {"name": "Medical Emergency & Ambulance", "number": "108", "description": "Free emergency ambulance service"},
    {"name": "National Highways Helpline", "number": "1033", "description": "Highway accident & breakdown assistance"},
    {"name": "Women Helpline", "number": "1091", "description": "Women safety & emergency assistance"},
]

def get_indian_emergency_contacts() -> List[Dict[str, str]]:
    """Returns official Indian emergency response hotlines (112, 100, 108, 1033, 1091)."""
    return INDIAN_EMERGENCY_HOTLINES

def calculate_inr_fuel_split(
    distance_km: float,
    mileage_kpl: float = 30.0,
    petrol_price_inr: float = 102.0,
    rider_count: int = 1
) -> Dict[str, Any]:
    """
    Calculates fuel consumption, total cost in INR (₹), and split cost per rider for group rides.
    """
    if distance_km <= 0:
        return {"error": "Distance must be greater than 0 km"}
    if mileage_kpl <= 0:
        mileage_kpl = 30.0
    if petrol_price_inr <= 0:
        petrol_price_inr = 102.0
    if rider_count <= 0:
        rider_count = 1

    total_liters = round(distance_km / mileage_kpl, 2)
    total_cost_inr = round(total_liters * petrol_price_inr, 2)
    cost_per_rider_inr = round(total_cost_inr / rider_count, 2)

    return {
        "currency": "INR",
        "currency_symbol": "₹",
        "distance_km": distance_km,
        "mileage_kpl": mileage_kpl,
        "petrol_price_inr_per_liter": petrol_price_inr,
        "total_fuel_liters": total_liters,
        "total_cost_inr": total_cost_inr,
        "rider_count": rider_count,
        "cost_per_rider_inr": cost_per_rider_inr
    }

def is_within_india_bounding_box(lat: float, lon: float) -> bool:
    """
    Checks if a geographic coordinate falls within India's spatial bounding box
    Latitude: 6.0 N to 37.5 N, Longitude: 68.0 E to 97.5 E.
    """
    return 6.0 <= lat <= 37.5 and 68.0 <= lon <= 97.5
