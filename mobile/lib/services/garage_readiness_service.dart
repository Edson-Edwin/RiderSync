import '../core/network/api_client.dart';

class GarageReadinessService {
  static String _bike(String id) =>
      '/users/me/motorcycles/${Uri.encodeComponent(id)}/maintenance';
  static String _ride(String id) => '/rides/${Uri.encodeComponent(id)}';

  static Future<Map> maintenance(
          String bike, int history, int reminders) async =>
      await ApiClient.get(
              '${_bike(bike)}?history_page=$history&reminder_page=$reminders')
          as Map;

  static Future<void> record(String bike, String id,
      {required String kind,
      required String date,
      int? km,
      String? note}) async {
    await ApiClient.request(
        'PUT', '${_bike(bike)}/history/${Uri.encodeComponent(id)}',
        body: {
          'kind': kind,
          'recorded_on': date,
          if (km != null) 'odometer_km': km,
          if (note != null) 'note': note
        });
  }

  static Future<void> removeRecord(String bike, String id) =>
      ApiClient.delete('${_bike(bike)}/history/${Uri.encodeComponent(id)}');

  static Future<void> remind(String bike, String id,
      {required String kind,
      required String label,
      String? date,
      int? km}) async {
    await ApiClient.request(
        'PUT', '${_bike(bike)}/reminders/${Uri.encodeComponent(id)}',
        body: {
          'kind': kind,
          'label': label,
          if (date != null) 'due_on': date,
          if (km != null) 'due_km': km
        });
  }

  static Future<void> dismiss(String bike, String id) =>
      ApiClient.delete('${_bike(bike)}/reminders/${Uri.encodeComponent(id)}');

  static Future<Map> choice(String ride) async =>
      await ApiClient.get('${_ride(ride)}/bike-choice') as Map;
  static Future<Map> roster(String ride, int page) async =>
      await ApiClient.get('${_ride(ride)}/shared-bikes?page=$page') as Map;
  static Future<void> choose(String ride,
      {required String revision,
      required String kind,
      bool share = false,
      String? bike,
      String? make,
      String? model}) async {
    final manual = kind == 'BORROWED' || kind == 'RENTED';
    await ApiClient.request('PUT', '${_ride(ride)}/bike-choice', body: {
      'expected_revision': revision,
      'kind': kind,
      'share_with_ride': kind != 'NOT_DECIDED' && share,
      if (kind == 'GARAGE') 'garage_bike_id': bike,
      if (manual && (make?.trim().isNotEmpty ?? false)) 'make': make!.trim(),
      if (manual && (model?.trim().isNotEmpty ?? false)) 'model': model!.trim(),
    });
  }
}
