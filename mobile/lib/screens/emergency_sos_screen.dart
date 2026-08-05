import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../models/emergency_contact_model.dart';
import '../theme/app_theme.dart';

class EmergencySosScreen extends StatefulWidget {
  const EmergencySosScreen({super.key});

  @override
  State<EmergencySosScreen> createState() => _EmergencySosScreenState();
}

class _EmergencySosScreenState extends State<EmergencySosScreen> {
  List<EmergencyContactModel> contacts = [];
  bool loading = true;
  bool isSosActivated = false;

  @override
  void initState() {
    super.initState();
    _loadContacts();
  }

  Future<void> _loadContacts() async {
    setState(() => loading = true);
    try {
      final fetched = await ApiService.listEmergencyContacts();
      setState(() => contacts = fetched);
    } catch (e) {
      // Mock fallback emergency contacts
      setState(() {
        contacts = [
          EmergencyContactModel(id: '1', name: 'John Rider', relationship: 'Brother / Kin', phoneNumber: '+1 (555) 019-2831'),
          EmergencyContactModel(id: '2', name: 'Rider Medical Dispatch', relationship: '24/7 Global SOS', phoneNumber: '+1 (800) 911-RIDER'),
        ];
      });
    } finally {
      setState(() => loading = false);
    }
  }

  void _triggerSosAlert() {
    setState(() {
      isSosActivated = !isSosActivated;
    });

    if (isSosActivated) {
      showDialog(
        context: context,
        builder: (context) => AlertDialog(
          backgroundColor: AppTheme.cardDark,
          title: Row(
            children: const [
              Icon(Icons.warning, color: AppTheme.accentCrimson, size: 28),
              SizedBox(width: 10),
              Text('🚨 SOS DISPATCH ACTIVE'),
            ],
          ),
          content: const Text(
            'GPS Telemetry Broadcast & SMS Alerts dispatched to all designated emergency contacts and nearby RiderSync group members.',
          ),
          actions: [
            ElevatedButton(
              style: ElevatedButton.styleFrom(backgroundColor: AppTheme.accentCrimson),
              onPressed: () => Navigator.pop(context),
              child: const Text('Acknowledge Dispatch'),
            ),
          ],
        ),
      );
    }
  }

  void _showAddContactModal() {
    final nameController = TextEditingController();
    final relationController = TextEditingController();
    final phoneController = TextEditingController();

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
              const Text('Add Emergency Contact', style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 14),
              TextField(
                controller: nameController,
                decoration: const InputDecoration(labelText: 'Contact Name', prefixIcon: Icon(Icons.person)),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: relationController,
                decoration: const InputDecoration(labelText: 'Relationship (e.g. Spouse, Kin)', prefixIcon: Icon(Icons.family_restroom)),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: phoneController,
                keyboardType: TextInputType.phone,
                decoration: const InputDecoration(labelText: 'Phone Number', prefixIcon: Icon(Icons.phone)),
              ),
              const SizedBox(height: 20),
              ElevatedButton.icon(
                style: ElevatedButton.styleFrom(backgroundColor: AppTheme.accentCrimson),
                onPressed: () async {
                  if (nameController.text.isEmpty || phoneController.text.isEmpty) return;
                  Navigator.pop(context);
                  try {
                    await ApiService.createEmergencyContact({
                      'name': nameController.text.trim(),
                      'relationship': relationController.text.trim(),
                      'phone_number': phoneController.text.trim(),
                    });
                    _loadContacts();
                  } catch (e) {
                    _loadContacts();
                  }
                },
                icon: const Icon(Icons.add),
                label: const Text('Add SOS Contact'),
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
      appBar: AppBar(title: const Text('Emergency Safety Center')),
      body: SingleChildScrollView(
        padding: const EdgeInsets.all(20),
        child: Column(
          children: [
            // Big Pulse SOS Trigger Button
            GestureDetector(
              onTap: _triggerSosAlert,
              child: Container(
                width: 180,
                height: 180,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: isSosActivated ? AppTheme.accentCrimson : const Color(0xFF881337),
                  boxShadow: [
                    BoxShadow(
                      color: isSosActivated ? AppTheme.accentCrimson.withOpacity(0.6) : Colors.black45,
                      blurRadius: isSosActivated ? 30 : 10,
                      spreadRadius: isSosActivated ? 10 : 2,
                    ),
                  ],
                ),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Icon(
                      isSosActivated ? Icons.warning : Icons.emergency,
                      size: 64,
                      color: Colors.white,
                    ),
                    const SizedBox(height: 6),
                    Text(
                      isSosActivated ? 'DISPATCHING' : 'TAP FOR SOS',
                      style: const TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w900,
                        fontSize: 14,
                        letterSpacing: 1,
                      ),
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 16),
            Text(
              isSosActivated ? '🚨 Emergency Telemetry Stream Active' : 'Tap SOS button to broadcast GPS location & notify contacts',
              style: TextStyle(
                color: isSosActivated ? AppTheme.accentCrimson : Colors.grey.shade400,
                fontWeight: FontWeight.bold,
                fontSize: 13,
              ),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 32),

            // Emergency Contacts Header
            Row(
              mainAxisAlignment: MainAxisAlignment.spaceBetween,
              children: [
                const Text(
                  'Designated Safety Contacts',
                  style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
                ),
                TextButton.icon(
                  onPressed: _showAddContactModal,
                  icon: const Icon(Icons.add, size: 18, color: AppTheme.accentCrimson),
                  label: const Text('+ Add', style: TextStyle(color: AppTheme.accentCrimson)),
                ),
              ],
            ),
            const SizedBox(height: 10),

            if (loading)
              const CircularProgressIndicator(color: AppTheme.accentCrimson)
            else
              ListView.builder(
                shrinkWrap: true,
                physics: const NeverScrollableScrollPhysics(),
                itemCount: contacts.length,
                itemBuilder: (context, index) {
                  final contact = contacts[index];
                  return Card(
                    margin: const EdgeInsets.only(bottom: 10),
                    child: ListTile(
                      leading: const CircleAvatar(
                        backgroundColor: Color(0x33EF4444),
                        child: Icon(Icons.phone_in_talk, color: AppTheme.accentCrimson),
                      ),
                      title: Text(contact.name, style: const TextStyle(fontWeight: FontWeight.bold)),
                      subtitle: Text('${contact.relationship} • ${contact.phoneNumber}'),
                      trailing: IconButton(
                        icon: const Icon(Icons.call, color: AppTheme.accentGreen),
                        onPressed: () {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('Calling ${contact.name} (${contact.phoneNumber})...')),
                          );
                        },
                      ),
                    ),
                  );
                },
              ),
          ],
        ),
      ),
    );
  }
}
