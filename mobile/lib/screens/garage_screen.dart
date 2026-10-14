import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../services/api_service.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';
import '../theme/app_theme.dart';

class GarageScreen extends ConsumerWidget {
  const GarageScreen({super.key});
  Future<void> _add(BuildContext context, WidgetRef ref) async {
    final result = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => EntityForm(
            title: 'Add your motorcycle',
            fields: const [
              FormFieldSpec('make', 'Brand'),
              FormFieldSpec('model', 'Model'),
              FormFieldSpec('year', 'Year', numeric: true, optional: true),
              FormFieldSpec('license_plate', 'Registration number',
                  optional: true),
              FormFieldSpec('engine_cc', 'Engine size (cc)',
                  numeric: true, optional: true)
            ],
            onSave: (data) async {
              for (final key in ['year', 'engine_cc']) {
                if (data.containsKey(key)) data[key] = int.parse(data[key]);
              }
              await ApiService.createMotorcycle(data);
            }));
    if (result == true) ref.invalidate(garageProvider);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final garage = ref.watch(garageProvider);
    return Scaffold(
        appBar: AppBar(title: const Text('Your garage')),
        floatingActionButton: FloatingActionButton.extended(
            onPressed: () => _add(context, ref),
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
                            title: 'Every ride starts here',
                            message: 'Add your first motorcycle.',
                            actionLabel: 'Add motorcycle',
                            onAction: () => _add(context, ref)),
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
                                            if (b.isPrimary)
                                              const StatusPill('Primary'),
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
                                                  color: AppTheme.muted))
                                        ]))))
                    ]))));
  }
}
