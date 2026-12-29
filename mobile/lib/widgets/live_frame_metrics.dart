import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

/// Local QA only. Dispose the counters with the last live map.
final liveFrameMetricsProvider = Provider.autoDispose<LiveFrameMetrics?>((_) =>
    const bool.fromEnvironment('LIVE_FRAME_METRICS')
        ? LiveFrameMetrics()
        : null);

/// Fixed histogram. No events, raw timestamps, identities or locations retained.
class LiveFrameMetrics {
  LiveFrameMetrics({DateTime Function()? now, Stopwatch? clock})
      : _now = now ?? DateTime.now,
        _clock = (clock ?? Stopwatch())..start();

  final DateTime Function() _now;
  final Stopwatch _clock;
  static const _bounds = [
    50,
    100,
    200,
    300,
    400,
    450,
    500,
    600,
    750,
    1000,
    2000,
    5000,
    30000
  ];
  final _buckets = List<int>.filled(_bounds.length + 1, 0);
  int _count = 0, _negative = 0;

  CustomPainter onMovement(DateTime observed) {
    // Convert wall-clock age to the local monotonic timeline immediately.
    final ageUs = _now().difference(observed).inMicroseconds;
    return _SubmissionProbe(this, _clock.elapsedMicroseconds - ageUs,
        WidgetsBinding.instance.currentFrameTimeStamp);
  }

  void _record(int observedUs) {
    final elapsed = _clock.elapsedMicroseconds - observedUs;
    if (elapsed < 0) {
      _negative++;
      return;
    }
    var index = 0;
    while (index < _bounds.length && elapsed > _bounds[index] * 1000) {
      index++;
    }
    _buckets[index]++;
    _count++;
  }

  Map<String, Object?> summary() {
    int? upper;
    var sum = 0;
    for (var i = 0; i < _bounds.length && _count > 0; i++) {
      sum += _buckets[i];
      if (sum * 100 >= _count * 95) {
        upper = _bounds[i];
        break;
      }
    }
    return {
      'clock': 'uncalibrated',
      'samples': _count,
      'negative_clock_deltas': _negative,
      'over_30s': _buckets.last,
      'p95_upper_ms': upper,
    };
  }
}

/// FlutterMap culls markers outside the viewport. Only record an actual paint
/// during the update frame, never a later pan or an avatar repaint.
class _SubmissionProbe extends CustomPainter {
  _SubmissionProbe(this.metrics, this.observed, this.frame);
  final LiveFrameMetrics metrics;
  int? observed;
  final Duration frame;

  @override
  void paint(Canvas canvas, Size size) {
    final stamp = observed;
    observed = null;
    final binding = WidgetsBinding.instance;
    if (stamp == null || binding.currentFrameTimeStamp != frame) return;
    binding.addPostFrameCallback((_) => metrics._record(stamp));
  }

  @override
  bool shouldRepaint(_SubmissionProbe oldDelegate) => true;
}
