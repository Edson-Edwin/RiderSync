import 'package:geolocator/geolocator.dart';

class LocationService {
  static Future<Position> current() async {
    if (!await Geolocator.isLocationServiceEnabled()) {
      throw Exception('Turn on location services, then try again.');
    }
    var permission = await Geolocator.checkPermission();
    if (permission == LocationPermission.denied) {
      permission = await Geolocator.requestPermission();
    }
    if (permission == LocationPermission.deniedForever) {
      throw Exception(
          'Location access is blocked. Enable it in your device settings.');
    }
    if (permission == LocationPermission.denied) {
      throw Exception('Allow location access to use your current position.');
    }
    return freshFix();
  }

  /// A foreground share already has permission. Do not prompt again on a timer.
  static Future<Position> freshFix() => Geolocator.getCurrentPosition(
      locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high, timeLimit: Duration(seconds: 15)));
}
