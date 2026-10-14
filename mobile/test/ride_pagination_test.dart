import 'dart:async';
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:roadsync_mobile/providers/app_providers.dart';
import 'package:roadsync_mobile/models/ride_model.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));

  test('later ride pages remain accessible without retaining earlier pages',
      () async {
    final container = ProviderContainer(overrides: [
      ridePageLoaderProvider.overrideWithValue((page, limit, search) async =>
          List.generate(
              page == 0 ? limit : 1,
              (i) => RideModel(
                  id: '${page * limit + i}',
                  title: 'Ride ${page * limit + i}',
                  creatorId: 'owner'))),
    ]);
    addTearDown(container.dispose);
    expect((await container.read(ridesProvider.future)).length, 24);
    final notifier = container.read(ridesProvider.notifier);
    expect(notifier.hasNext, isTrue);
    await notifier.setPage(1);
    expect(container.read(ridesProvider).value!.single.id, '24');
    expect(notifier.hasNext, isFalse);
    await notifier.setPage(0);
    expect(container.read(ridesProvider).value!.length, 24);
  });

  test('slow earlier search cannot overwrite the latest search result',
      () async {
    final slow = Completer<List<RideModel>>();
    final container = ProviderContainer(overrides: [
      ridePageLoaderProvider.overrideWithValue((page, limit, search) async {
        if (search == 'old') return slow.future;
        return [RideModel(id: search, title: search, creatorId: 'owner')];
      }),
    ]);
    addTearDown(container.dispose);
    await container.read(ridesProvider.future);
    final notifier = container.read(ridesProvider.notifier);
    final olderRequest = notifier.setSearch('old');
    await Future<void>.delayed(Duration.zero);
    await notifier.setSearch('new');
    slow.complete([RideModel(id: 'old', title: 'old', creatorId: 'owner')]);
    await olderRequest;
    expect(container.read(ridesProvider).value!.single.id, 'new');
  });
}
