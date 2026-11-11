import 'dart:convert';
import 'dart:io';
import 'package:integration_test/integration_test_driver_extended.dart';

/// Optional host adapter for PNG and JSON evidence with `flutter drive`.
Future<void> main() async {
  final directory =
      Directory(Platform.environment['QA_ARTIFACT_DIR'] ?? 'build/native-qa');
  await directory.create(recursive: true);
  await integrationDriver(
    writeResponseOnFailure: true,
    onScreenshot: (name, bytes, [args]) async {
      final safe = name.replaceAll(RegExp(r'[^a-zA-Z0-9_-]'), '_');
      await File('${directory.path}/$safe.png').writeAsBytes(bytes);
      return bytes.isNotEmpty;
    },
    responseDataCallback: (data) async {
      final summary = <String, dynamic>{...?data};
      if (summary['screenshots'] is List) {
        summary['screenshots'] = (summary['screenshots'] as List)
            .map((shot) => {'name': shot['screenshotName']})
            .toList();
      }
      await File('${directory.path}/report.json')
          .writeAsString(const JsonEncoder.withIndent('  ').convert(summary));
    },
  );
}
