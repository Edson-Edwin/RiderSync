import re

with open('frontend/src/components/maps/GeospatialExplorer.jsx', 'r') as f:
    content = f.read()

old_block = """  const toggleLiveGpsTracking = React.useCallback(() => {
    if (isTracking && trackingRideId === rideToLoad?.id) {
      stopTracking();
      autoStartedTracking.current = false; // Reset if user explicitly stops
    } else {"""

new_block = """  const toggleLiveGpsTracking = React.useCallback(() => {
    if (isTracking && trackingRideId === rideToLoad?.id) {
      stopTracking();
      // DO NOT reset autoStartedTracking.current, otherwise the useEffect will immediately restart it!
    } else {"""

if old_block in content:
    content = content.replace(old_block, new_block)
    with open('frontend/src/components/maps/GeospatialExplorer.jsx', 'w') as f:
        f.write(content)
    print("Fixed toggleLiveGpsTracking bug")
else:
    print("Could not find block")
