import 'package:flutter/foundation.dart';

/// Classic Apple Maps links support the iOS 15 deployment target. They describe
/// one leg and support walking/driving. Keep Google's explicit cycling mode.
enum MapHandoff {
  apple('Apple Maps'),
  google('Google Maps');

  const MapHandoff(this.label);
  final String label;

  static MapHandoff forMode(String mode) => !kIsWeb &&
          defaultTargetPlatform == TargetPlatform.iOS &&
          mode != 'bicycling'
      ? apple
      : google;

  Uri directions({
    required String destination,
    required String mode,
    String? origin,
    List<String> via = const [],
  }) {
    if (this == apple) {
      if (via.isNotEmpty || (mode != 'walking' && mode != 'driving')) {
        throw ArgumentError(
            'Apple Maps requires a single walking or driving leg.');
      }
      return Uri.https('maps.apple.com', '/', {
        if (origin != null) 'saddr': origin,
        'daddr': destination,
        'dirflg': mode == 'walking' ? 'w' : 'd',
      });
    }
    return Uri.https('www.google.com', '/maps/dir/', {
      'api': '1',
      'travelmode': mode,
      if (origin != null) 'origin': origin,
      'destination': destination,
      if (via.isNotEmpty) 'waypoints': via.join('|'),
    });
  }

  Uri pin(String coordinate) => this == apple
      ? Uri.https('maps.apple.com', '/', {'ll': coordinate, 'q': coordinate})
      : Uri.https(
          'www.google.com', '/maps/search/', {'api': '1', 'query': coordinate});
}

const mapsSharingNotice =
    'If you are sharing your location, opening Maps pauses updates. Return to RiderSync and tap Share again to resume.';
