import 'garage_maintenance_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../core/network/api_client.dart';
import '../models/motorcycle_model.dart';
import '../models/motorcycle_validation.dart';
import '../services/api_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';
import '../theme/app_theme.dart';

class GarageScreen extends ConsumerWidget {
  const GarageScreen({super.key});
  Future<void> _edit(BuildContext context, WidgetRef ref,
      [MotorcycleModel? bike]) async {
    final result = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => EntityForm(
            title: bike == null ? 'Add your motorcycle' : 'Edit motorcycle',
            fields: [
              FormFieldSpec('make', 'Brand', value: bike?.make),
              FormFieldSpec('model', 'Model', value: bike?.model),
              FormFieldSpec('year', 'Year',
                  numeric: true,
                  optional: true,
                  validator: modelYearError,
                  value: bike?.year?.toString()),
              FormFieldSpec('license_plate', 'Registration number',
                  optional: true, value: bike?.licensePlate),
              FormFieldSpec('color', 'Color',
                  optional: true, value: bike?.color),
              FormFieldSpec('engine_cc', 'Engine size (cc)',
                  numeric: true,
                  optional: true,
                  validator: engineSizeError,
                  hint: 'Leave blank for an electric motorcycle',
                  value: bike?.engineCc?.toString()),
              FormFieldSpec('owner_name', 'Owner name',
                  optional: true, value: bike?.ownerName)
            ],
            onSave: (data) async {
              for (final key in ['year', 'engine_cc']) {
                if (data.containsKey(key)) data[key] = int.parse(data[key]);
              }
              // This form edits every optional detail; blank means clear.
              // Omitted fields in other API updates still mean preserve.
              for (final key in [
                'year',
                'license_plate',
                'color',
                'engine_cc',
                'owner_name'
              ]) {
                data.putIfAbsent(key, () => null);
              }
              if (bike == null) {
                await ApiService.createMotorcycle(data);
              } else {
                await ApiClient.request('PUT',
                    '/users/me/motorcycles/${Uri.encodeComponent(bike.id)}',
                    body: {
                      ...data,
                      'is_primary': bike.isPrimary,
                    });
              }
            }));
    if (result == true && context.mounted) ref.invalidate(garageProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final garage = ref.watch(garageProvider);
    return Scaffold(
        appBar: AppBar(title: const Text('Your garage')),
        floatingActionButton: FloatingActionButton.extended(
            onPressed: () => _edit(context, ref),
            icon: const Icon(Icons.add),
            label: const Text('Add motorcycle')),
        body: garage.when(
            loading: () => const LoadingPanel(),
            error: (e, _) => StatePanel(
                title: 'Couldn’t load your garage',
                message: friendlyError(e),
                onAction: () => ref.invalidate(garageProvider)),
            data: (bikes) => RefreshIndicator(
                onRefresh: () => ref.read(garageProvider.notifier).refresh(),
                child: ListView(
                    padding: const EdgeInsets.fromLTRB(24, 8, 24, 100),
                    physics: const AlwaysScrollableScrollPhysics(),
                    children: [
                      Text('Your trusty companions.',
                          style: Theme.of(context).textTheme.headlineMedium),
                      const SizedBox(height: 8),
                      const Text(
                          'Keep your motorcycles ready for the next ride.',
                          style: TextStyle(color: AppTheme.muted)),
                      const SizedBox(height: 24),
                      if (bikes.isEmpty)
                        StatePanel(
                            icon: Icons.two_wheeler,
                            title: 'Your garage is empty',
                            message:
                                'Add a motorcycle to track service and reminders. You can join a ride with a borrowed or rented bike.',
                            actionLabel: 'Add motorcycle',
                            onAction: () => _edit(context, ref)),
                      for (final b in bikes)
                        Padding(
                            padding: const EdgeInsets.only(bottom: 16),
                            child: Card(
                                child: Padding(
                                    padding: const EdgeInsets.all(20),
                                    child: Column(
                                        crossAxisAlignment:
                                            CrossAxisAlignment.start,
                                        children: [
                                          Row(children: [
                                            const Icon(Icons.two_wheeler,
                                                size: 42,
                                                color: AppTheme.primaryTeal),
                                            const Spacer(),
                                            IconButton(
                                                tooltip: 'Edit motorcycle',
                                                onPressed: () =>
                                                    _edit(context, ref, b),
                                                icon: const Icon(
                                                    Icons.edit_outlined)),
                                            IconButton(
                                                tooltip: 'Remove motorcycle',
                                                onPressed: () async {
                                                  final yes = await confirmRemoval(
                                                      context,
                                                      'Remove ${b.make} ${b.model}?');
                                                  if (!yes) return;
                                                  try {
                                                    await ApiService
                                                        .deleteMotorcycle(b.id);
                                                    ref.invalidate(
                                                        garageProvider);
                                                  } catch (e) {
                                                    if (context.mounted) {
                                                      showMessage(context, e);
                                                    }
                                                  }
                                                },
                                                icon: const Icon(
                                                    Icons.delete_outline))
                                          ]),
                                          if (b.isPrimary) ...[
                                            const SizedBox(height: 8),
                                            const StatusPill('Primary'),
                                          ],
                                          const SizedBox(height: 18),
                                          Text('${b.make} ${b.model}',
                                              style: Theme.of(context)
                                                  .textTheme
                                                  .titleLarge),
                                          const SizedBox(height: 8),
                                          Text(
                                              [
                                                if (b.year != null) '${b.year}',
                                                if (b.engineCc != null)
                                                  '${b.engineCc} cc',
                                                if (b.licensePlate != null)
                                                  b.licensePlate!
                                              ].join(' · '),
                                              style: const TextStyle(
                                                  color: AppTheme.muted)),
                                          OutlinedButton.icon(
                                              onPressed: () => Navigator.push(
                                                  context,
                                                  MaterialPageRoute(
                                                      builder: (_) =>
                                                          GarageMaintenanceScreen(
                                                              bikeId: b.id,
                                                              title:
                                                                  '${b.make} ${b.model}'))),
                                              icon: const Icon(
                                                  Icons.build_outlined),
                                              label: const Text(
                                                  'Service and reminders')),
                                          if (!b.isPrimary) ...[
                                            const SizedBox(height: 12),
                                            OutlinedButton.icon(
                                              onPressed: () async {
                                                try {
                                                  await ApiClient.request('PUT',
                                                      '/users/me/motorcycles/${Uri.encodeComponent(b.id)}',
                                                      body: {
                                                        ...b.toJson()
                                                          ..remove('id'),
                                                        'is_primary': true
                                                      });
                                                  ref.invalidate(
                                                      garageProvider);
                                                } catch (e) {
                                                  if (context.mounted) {
                                                    showMessage(context, e);
                                                  }
                                                }
                                              },
                                              icon: const Icon(
                                                  Icons.star_outline),
                                              label: const Text('Make primary'),
                                            ),
                                          ]
                                        ]))))
                    ]))));
  }
}
