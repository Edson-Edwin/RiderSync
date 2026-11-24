import 'dart:convert';
import 'dart:math';
import 'dart:typed_data';
import '../core/network/api_client.dart';

class RentalHandoverService {
  final String bookingId;
  const RentalHandoverService(this.bookingId);
  String get _path =>
      '/rent/bookings/${Uri.encodeComponent(bookingId)}/handover';
  static const maxBytes = 1024 * 1024;

  Future<Map<String, dynamic>> read() async =>
      Map<String, dynamic>.from(await ApiClient.get(_path));
  Future<void> submit(
      String stage, int revision, Map<String, dynamic> values) async {
    await ApiClient.put('$_path/$stage/revisions/$revision', body: values);
  }

  Future<void> acknowledge(String stage, int revision) async {
    await ApiClient.post('$_path/$stage/revisions/$revision/acknowledge');
  }

  Future<void> dispute(String stage, int revision, String note) async {
    await ApiClient.put('$_path/dispute',
        body: {'stage': stage, 'revision': revision, 'note': note});
  }

  Future<void> escalate(String caseId, String note) async {
    await ApiClient.post(
        '$_path/dispute/escalate?caseId=${Uri.encodeQueryComponent(caseId)}',
        body: {'note': note});
  }

  Future<void> respond(String caseId, String id, String note) async {
    await ApiClient.put(
        '$_path/dispute/responses/${Uri.encodeComponent(id)}?caseId=${Uri.encodeQueryComponent(caseId)}',
        body: {'note': note});
  }

  static String photoId() {
    final rng = Random.secure();
    final bytes = List<int>.generate(16, (_) => rng.nextInt(256));
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    final value = bytes.map((b) => b.toRadixString(16).padLeft(2, '0')).join();
    return '${value.substring(0, 8)}-${value.substring(8, 12)}-${value.substring(12, 16)}-${value.substring(16, 20)}-${value.substring(20)}';
  }

  Future<void> upload(String stage, String id, Uint8List bytes) async {
    if (bytes.isEmpty || bytes.length > maxBytes)
      throw const FormatException('Choose a JPEG or PNG under 1 MiB.');
    await ApiClient.post('$_path/$stage/photos',
        body: {'id': id, 'data': base64Encode(bytes)});
  }

  Future<List<Map>> listPhotos(String stage) async {
    final response = await ApiClient.get('$_path/$stage/photos');
    return (response['photos'] as List).whereType<Map>().toList();
  }

  Future<void> discard(String stage, String id) async {
    await ApiClient.delete('$_path/$stage/photos/${Uri.encodeComponent(id)}');
  }

  Future<Uint8List> photo(String stage, String id) async {
    final response =
        await ApiClient.get('$_path/$stage/photos/${Uri.encodeComponent(id)}');
    if (response is! Map ||
        response['id'] != id ||
        !['image/jpeg', 'image/png'].contains(response['contentType']) ||
        response['data'] is! String ||
        (response['data'] as String).length > 4 * ((maxBytes + 2) ~/ 3)) {
      throw const FormatException('The private photo could not be read.');
    }
    return base64Decode(response['data'] as String);
  }
}
