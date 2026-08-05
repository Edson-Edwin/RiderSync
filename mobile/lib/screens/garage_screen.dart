import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../models/motorcycle_model.dart';
import '../theme/app_theme.dart';

class GarageScreen extends StatefulWidget {
  const GarageScreen({super.key});

  @override
  State<GarageScreen> createState() => _GarageScreenState();
}

class _GarageScreenState extends State<GarageScreen> {
  List<MotorcycleModel> bikes = [];
  bool loading = true;

  @override
  void initState() {
    super.initState();
    _loadBikes();
  }

  Future<void> _loadBikes() async {
    setState(() => loading = true);
    try {
      final fetched = await ApiService.listMotorcycles();
      setState(() => bikes = fetched);
    } catch (e) {
      // Demo fallback mock bikes
      setState(() {
        bikes = [
          MotorcycleModel(
            id: '1',
            make: 'BMW',
            model: 'R 1250 GS Adventure',
            year: 2024,
            licensePlate: 'KL-01-RS-9900',
            color: 'Triple Black',
            engineCc: 1254,
            isPrimary: true,
          ),
          MotorcycleModel(
            id: '2',
            make: 'Triumph',
            model: 'Tiger 900 Rally Pro',
            year: 2023,
            licensePlate: 'KL-01-TG-1200',
            color: 'Matt Khaki Green',
            engineCc: 888,
            isPrimary: false,
          ),
        ];
      });
    } finally {
      setState(() => loading = false);
    }
  }

  void _showAddBikeModal() {
    final makeController = TextEditingController();
    final modelController = TextEditingController();
    final yearController = TextEditingController(text: '2024');
    final ccController = TextEditingController(text: '1200');

    showModalBottomSheet(
      context: context,
      isScrollControlled: true,
      backgroundColor: AppTheme.cardDark,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
      ),
      builder: (context) {
        return Padding(
          padding: EdgeInsets.only(
            top: 20,
            left: 20,
            right: 20,
            bottom: MediaQuery.of(context).viewInsets.bottom + 20,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const Text('Add Motorcycle to Garage', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 14),
              TextField(
                controller: makeController,
                decoration: const InputDecoration(labelText: 'Make (e.g. BMW, Triumph, Ducati)', prefixIcon: Icon(Icons.two_wheeler)),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: modelController,
                decoration: const InputDecoration(labelText: 'Model (e.g. R1250 GS)', prefixIcon: Icon(Icons.speed)),
              ),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(
                    child: TextField(
                      controller: yearController,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'Year'),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: TextField(
                      controller: ccController,
                      keyboardType: TextInputType.number,
                      decoration: const InputDecoration(labelText: 'Engine CC'),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 20),
              ElevatedButton.icon(
                onPressed: () async {
                  if (makeController.text.isEmpty || modelController.text.isEmpty) return;
                  Navigator.pop(context);
                  try {
                    await ApiService.createMotorcycle({
                      'make': makeController.text.trim(),
                      'model': modelController.text.trim(),
                      'year': int.tryParse(yearController.text),
                      'engine_cc': int.tryParse(ccController.text),
                      'is_primary': bikes.isEmpty,
                    });
                    _loadBikes();
                  } catch (e) {
                    _loadBikes();
                  }
                },
                icon: const Icon(Icons.add),
                label: const Text('Add Motorcycle'),
              ),
            ],
          ),
        );
      },
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Rider Garage')),
      floatingActionButton: FloatingActionButton.extended(
        backgroundColor: AppTheme.primaryTeal,
        onPressed: _showAddBikeModal,
        icon: const Icon(Icons.add, color: Colors.white),
        label: const Text('Add Bike', style: TextStyle(color: Colors.white, fontWeight: FontWeight.bold)),
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator(color: AppTheme.primaryTeal))
          : ListView.builder(
              padding: const EdgeInsets.all(16),
              itemCount: bikes.length,
              itemBuilder: (context, index) {
                final bike = bikes[index];
                return Card(
                  margin: const EdgeInsets.only(bottom: 14),
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Row(
                      children: [
                        Container(
                          padding: const EdgeInsets.all(12),
                          decoration: BoxDecoration(
                            color: AppTheme.primaryTeal.withOpacity(0.15),
                            shape: BoxShape.circle,
                          ),
                          child: const Icon(Icons.two_wheeler, color: AppTheme.primaryTeal, size: 32),
                        ),
                        const SizedBox(width: 14),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Text(
                                    '${bike.make} ${bike.model}',
                                    style: const TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                                  ),
                                  if (bike.isPrimary) ...[
                                    const SizedBox(width: 6),
                                    Container(
                                      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
                                      decoration: BoxDecoration(
                                        color: AppTheme.accentAmber.withOpacity(0.2),
                                        borderRadius: BorderRadius.circular(6),
                                      ),
                                      child: const Text('PRIMARY', style: TextStyle(color: AppTheme.accentAmber, fontSize: 10, fontWeight: FontWeight.bold)),
                                    ),
                                  ],
                                ],
                              ),
                              const SizedBox(height: 4),
                              Text(
                                '${bike.year ?? 2024} • ${bike.engineCc ?? 1200} cc • ${bike.color ?? "Black"}',
                                style: TextStyle(color: Colors.grey.shade400, fontSize: 12),
                              ),
                              if (bike.licensePlate != null) ...[
                                const SizedBox(height: 2),
                                Text(
                                  'Plate: ${bike.licensePlate}',
                                  style: const TextStyle(color: AppTheme.primaryTeal, fontSize: 12, fontWeight: FontWeight.bold),
                                ),
                              ],
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            ),
    );
  }
}
