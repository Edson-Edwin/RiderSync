import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../services/api_service.dart';
import '../services/media_service.dart';
import '../services/live_tracking_controller.dart';
import '../core/network/api_client.dart';
import '../models/user_model.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';
import 'garage_screen.dart';
import 'emergency_sos_screen.dart';
import 'invitations_screen.dart';

class ProfileScreen extends ConsumerStatefulWidget {
  final VoidCallback onLogout;
  const ProfileScreen({super.key, required this.onLogout});
  @override
  ConsumerState<ProfileScreen> createState() => _ProfileScreenState();
}

class _ProfileScreenState extends ConsumerState<ProfileScreen> {
  bool _uploading = false, _loggingOut = false;
  Future<void> _edit(UserModel u) async {
    final saved = await showModalBottomSheet<bool>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => EntityForm(
            title: 'Make it yours',
            fields: [
              FormFieldSpec('full_name', 'Full name', value: u.fullName),
              FormFieldSpec('phone_number', 'Phone number',
                  value: u.phoneNumber, optional: true),
              FormFieldSpec('nationality', 'Nationality',
                  value: u.nationality, optional: true),
              FormFieldSpec('blood_group', 'Blood group',
                  value: u.bloodGroup, optional: true),
              FormFieldSpec('address', 'Address',
                  value: u.address, optional: true)
            ],
            onSave: ApiService.updateProfile));
    if (saved == true) ref.invalidate(userProfileProvider);
  }

  Future<void> _photo() async {
    setState(() => _uploading = true);
    try {
      final url = await MediaService.pickAndUpload();
      if (url != null) {
        await ApiService.updateProfile({'avatar_url': url});
        ref.invalidate(userProfileProvider);
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _uploading = false);
    }
  }

  Future<void> _logout() async {
    setState(() => _loggingOut = true);
    await ref.read(liveTrackingProvider).stop();
    widget.onLogout();
  }

  void _open(Widget page) =>
      Navigator.push(context, MaterialPageRoute(builder: (_) => page));
  @override
  Widget build(BuildContext context) {
    final profile = ref.watch(userProfileProvider);
    return SafeArea(
        child: ListView(padding: const EdgeInsets.only(bottom: 24), children: [
      const PageHeading(
          eyebrow: 'Your corner of the road', title: 'A little about you.'),
      profile.when(
          loading: () => const LoadingPanel(),
          error: (e, _) => StatePanel(
              title: 'Couldn’t load your profile',
              message: friendlyError(e),
              onAction: () => ref.invalidate(userProfileProvider)),
          data: (user) {
            if (user == null) return const SizedBox.shrink();
            final image = MediaService.imageUrl(user.profilePhotoUrl);
            return Padding(
                padding: const EdgeInsets.symmetric(horizontal: 24),
                child: Card(
                    child: Padding(
                        padding: const EdgeInsets.all(22),
                        child: Column(children: [
                          Row(children: [
                            Stack(children: [
                              CircleAvatar(
                                  radius: 32,
                                  backgroundColor: AppTheme.lightTeal,
                                  child: image == null
                                      ? const Icon(Icons.person_outline,
                                          size: 32)
                                      : ClipOval(
                                          child: Image.network(image,
                                              width: 64,
                                              height: 64,
                                              fit: BoxFit.cover,
                                              errorBuilder: (_, __, ___) =>
                                                  const Icon(
                                                      Icons.person_outline,
                                                      size: 32)))),
                              Positioned(
                                  bottom: -4,
                                  right: -4,
                                  child: IconButton.filled(
                                      tooltip: 'Change profile photo',
                                      onPressed: _uploading ? null : _photo,
                                      icon: Icon(
                                          _uploading
                                              ? Icons.hourglass_empty
                                              : Icons.add_a_photo_outlined,
                                          size: 16)))
                            ]),
                            const SizedBox(width: 18),
                            Expanded(
                                child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                  Text(user.fullName ?? 'Rider',
                                      style: Theme.of(context)
                                          .textTheme
                                          .titleLarge),
                                  const SizedBox(height: 4),
                                  Text(user.email,
                                      style: const TextStyle(
                                          color: AppTheme.muted, fontSize: 12),
                                      overflow: TextOverflow.ellipsis)
                                ]))
                          ]),
                          const SizedBox(height: 20),
                          SizedBox(
                              width: double.infinity,
                              child: OutlinedButton(
                                  onPressed: () => _edit(user),
                                  child: const Text('Edit profile')))
                        ]))));
          }),
      const SizedBox(height: 24),
      Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Card(
                child: Column(children: [
              _row(
                  Icons.two_wheeler,
                  'Your garage',
                  'Motorcycles ready for the road',
                  () => _open(const GarageScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.mail_outline,
                  'Ride invitations',
                  'Find your next group ride',
                  () => _open(const InvitationsScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.health_and_safety_outlined,
                  'Safety contacts',
                  'Your people, one tap away',
                  () => _open(const EmergencySosScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.lock_outline,
                  'Change password',
                  'Keep your account secure',
                  () => _open(const _ChangePasswordScreen()))
            ])),
            const SizedBox(height: 24),
            OutlinedButton.icon(
                onPressed: _loggingOut ? null : _logout,
                icon: const Icon(Icons.logout),
                label: Text(_loggingOut ? 'Signing out…' : 'Sign out')),
            const SizedBox(height: 20),
            const Text('RiderSync · Made for the journey',
                textAlign: TextAlign.center,
                style: TextStyle(color: AppTheme.muted, fontSize: 11))
          ]))
    ]));
  }

  Widget _row(IconData icon, String title, String subtitle, VoidCallback tap) =>
      ListTile(
          contentPadding:
              const EdgeInsets.symmetric(horizontal: 18, vertical: 6),
          leading: Icon(icon, color: AppTheme.primaryTeal),
          title: Text(title),
          subtitle: Text(subtitle, style: const TextStyle(fontSize: 12)),
          trailing: const Icon(Icons.chevron_right, size: 19),
          onTap: tap);
}

class _ChangePasswordScreen extends StatefulWidget {
  const _ChangePasswordScreen();
  @override
  State<_ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<_ChangePasswordScreen> {
  final _current = TextEditingController(),
      _new = TextEditingController(),
      _confirm = TextEditingController();
  final _form = GlobalKey<FormState>();
  bool _busy = false;
  @override
  void dispose() {
    _current.dispose();
    _new.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!_form.currentState!.validate()) return;
    setState(() => _busy = true);
    try {
      await ApiClient.post('/users/me/change-password',
          body: {'current_password': _current.text, 'new_password': _new.text});
      if (mounted) {
        showMessage(context, 'Password updated');
        Navigator.pop(context);
      }
    } catch (e) {
      if (mounted) showMessage(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
      appBar: AppBar(title: const Text('Change password')),
      body: Form(
          key: _form,
          child: ListView(padding: const EdgeInsets.all(24), children: [
            TextFormField(
                controller: _current,
                obscureText: true,
                decoration:
                    const InputDecoration(labelText: 'Current password'),
                validator: (s) => s?.isNotEmpty == true
                    ? null
                    : 'Enter your current password'),
            const SizedBox(height: 18),
            TextFormField(
                controller: _new,
                obscureText: true,
                decoration: const InputDecoration(labelText: 'New password'),
                validator: (s) =>
                    (s?.length ?? 0) >= 8 ? null : 'Use at least 8 characters'),
            const SizedBox(height: 18),
            TextFormField(
                controller: _confirm,
                obscureText: true,
                decoration:
                    const InputDecoration(labelText: 'Confirm new password'),
                validator: (s) =>
                    s == _new.text ? null : 'Passwords do not match'),
            const SizedBox(height: 24),
            FilledButton(
                onPressed: _busy ? null : _save,
                child: Text(_busy ? 'Saving…' : 'Update password'))
          ])));
}
