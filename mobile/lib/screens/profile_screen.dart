import 'package:flutter/material.dart';
import '../services/api_service.dart';
import '../models/user_model.dart';
import '../theme/app_theme.dart';

class ProfileScreen extends StatefulWidget {
  final VoidCallback onLogout;

  const ProfileScreen({super.key, required this.onLogout});

  @override
  State<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends State<ProfileScreen> {
  UserModel? user;
  bool loading = true;

  @override
  void initState() {
    super.initState();
    _loadProfile();
  }

  Future<void> _loadProfile() async {
    setState(() => loading = true);
    try {
      final profile = await ApiService.getProfile();
      setState(() => user = profile);
    } catch (e) {
      // Fallback demo profile
      setState(() {
        user = UserModel(
          id: 'user-1',
          email: 'rider@ridersync.app',
          fullName: 'Alex Vance',
          phoneNumber: '+1 (555) 382-9901',
        );
      });
    } finally {
      setState(() => loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: const Text('Rider Profile'),
        actions: [
          IconButton(
            icon: const Icon(Icons.logout, color: AppTheme.accentCrimson),
            onPressed: widget.onLogout,
          ),
        ],
      ),
      body: loading
          ? const Center(child: CircularProgressIndicator(color: AppTheme.primaryTeal))
          : SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Column(
                children: [
                  // Avatar & Name Card
                  Container(
                    padding: const EdgeInsets.all(20),
                    decoration: BoxDecoration(
                      color: AppTheme.cardDark,
                      borderRadius: BorderRadius.circular(24),
                      border: Border.all(color: const Color(0x330A5C53)),
                    ),
                    child: Column(
                      children: [
                        const CircleAvatar(
                          radius: 40,
                          backgroundColor: AppTheme.primaryTeal,
                          child: Icon(Icons.person, size: 48, color: Colors.white),
                        ),
                        const SizedBox(height: 12),
                        Text(
                          user?.fullName ?? 'World Rider',
                          style: const TextStyle(fontSize: 20, fontWeight: FontWeight.bold),
                        ),
                        const SizedBox(height: 4),
                        Text(
                          user?.email ?? '',
                          style: TextStyle(color: Colors.grey.shade400, fontSize: 13),
                        ),
                        const SizedBox(height: 12),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
                          decoration: BoxDecoration(
                            color: AppTheme.accentAmber.withOpacity(0.2),
                            borderRadius: BorderRadius.circular(14),
                          ),
                          child: const Text(
                            '🏆 VERIFIED EXPEDITION RIDER',
                            style: TextStyle(color: AppTheme.accentAmber, fontSize: 11, fontWeight: FontWeight.bold),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 20),

                  // Stats Cards
                  Row(
                    children: [
                      Expanded(
                        child: _buildStatCard('14,460 km', 'TOTAL DISTANCE', Icons.map, AppTheme.primaryTeal),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: _buildStatCard('24 Rides', 'GROUP EXPEDITIONS', Icons.groups, AppTheme.accentAmber),
                      ),
                    ],
                  ),
                  const SizedBox(height: 20),

                  // User Info Details
                  Card(
                    child: Column(
                      children: [
                        ListTile(
                          leading: const Icon(Icons.phone, color: AppTheme.primaryTeal),
                          title: const Text('Phone Number'),
                          subtitle: Text(user?.phoneNumber ?? 'Not provided'),
                        ),
                        const Divider(height: 1),
                        ListTile(
                          leading: const Icon(Icons.security, color: AppTheme.primaryTeal),
                          title: const Text('Spatial Telemetry Engine'),
                          subtitle: const Text('PostGIS 15 • GraphHopper • Kafka Event Stream'),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 30),

                  SizedBox(
                    width: double.infinity,
                    child: ElevatedButton.icon(
                      style: ElevatedButton.styleFrom(
                        backgroundColor: AppTheme.accentCrimson,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      onPressed: widget.onLogout,
                      icon: const Icon(Icons.logout),
                      label: const Text('Sign Out'),
                    ),
                  ),
                ],
              ),
            ),
    );
  }

  Widget _buildStatCard(String value, String label, IconData icon, Color color) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: AppTheme.cardDark,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: color.withOpacity(0.3)),
      ),
      child: Column(
        children: [
          Icon(icon, color: color, size: 28),
          const SizedBox(height: 8),
          Text(value, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w900, color: color)),
          const SizedBox(height: 2),
          Text(label, style: const TextStyle(fontSize: 10, color: Colors.grey, fontWeight: FontWeight.bold)),
        ],
      ),
    );
  }
}
