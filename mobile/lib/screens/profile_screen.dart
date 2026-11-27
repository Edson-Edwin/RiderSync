import 'notification_inbox_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../providers/app_providers.dart';
import '../features/auth/domain/password_policy.dart';
import '../services/api_service.dart';
import '../services/media_service.dart';
import '../services/live_tracking_controller.dart';
import '../core/network/api_client.dart';
import '../core/storage/secure_storage.dart';
import '../models/user_model.dart';
import '../models/contact_phone.dart';
import '../models/person_name.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/entity_form.dart';
import '../widgets/rider_avatar.dart';
import 'garage_screen.dart';
import 'account_privacy_screen.dart';
import 'ride_push_settings_screen.dart';
import 'family_sharing_screen.dart';
import 'emergency_sos_screen.dart';
import 'invitations_screen.dart';
import 'messages_screen.dart';
import 'tickets_screen.dart';
import 'rentals_screen.dart';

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
            includeEmptyOptionalFields: true,
            fields: [
              FormFieldSpec('full_name', 'Full name',
                  value: u.fullName,
                  maxLength: null,
                  normalize: normalizePersonName,
                  validator: (value) =>
                      value == normalizePersonName(u.fullName ?? '')
                          ? null
                          : personNameError(value)),
              FormFieldSpec('phone_number', 'Phone number',
                  value: u.phoneNumber,
                  optional: true,
                  hint: phoneHint,
                  validator: (value) => value == u.phoneNumber?.trim()
                      ? null
                      : phoneError(value)),
              FormFieldSpec('nationality', 'Nationality',
                  value: u.nationality, optional: true),
              FormFieldSpec('blood_group', 'Blood group',
                  value: u.bloodGroup, optional: true),
              FormFieldSpec('address', 'Address',
                  value: u.address, optional: true)
            ],
            onSave: (data) async {
              if (data['full_name'] == normalizePersonName(u.fullName ?? '')) {
                data.remove('full_name');
              }
              final phone = data['phone_number'] as String;
              if (phone == (u.phoneNumber ?? '').trim()) {
                data.remove('phone_number');
              } else {
                data['phone_number'] = normalizedPhone(phone) ?? '';
              }
              await ApiService.updateProfile(data);
            }));
    if (saved == true && mounted) ref.invalidate(userProfileProvider);
  }

  Future<void> _photo() async {
    final account = SecureStorage.sessionGeneration;
    setState(() => _uploading = true);
    try {
      final url = await MediaService.pickAndUpload();
      if (url != null &&
          mounted &&
          account == SecureStorage.sessionGeneration) {
        await ApiService.updateProfile({'avatar_url': url});
        if (mounted) ref.invalidate(userProfileProvider);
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
      const PageHeading(eyebrow: 'Rider / Account', title: 'Rider Profile'),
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
                              RiderAvatar(
                                  userId: user.id, url: image, size: 64),
                              Positioned(
                                  bottom: 0,
                                  right: 0,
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
                  Icons.forum_outlined,
                  'Messages',
                  'Catch up with your ride groups',
                  () => _open(const MessagesScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.confirmation_number_outlined,
                  'My tickets',
                  'Event tickets and entry codes',
                  () => _open(const TicketsScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.key_outlined,
                  'Rent a bike',
                  'Find a motorcycle for your next ride',
                  () => _open(RentalsScreen(
                      pickupName: profile.valueOrNull?.fullName))),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.two_wheeler,
                  'Your garage',
                  'Motorcycles ready for the road',
                  () => _open(const GarageScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.location_on_outlined,
                  'Location shared with me',
                  'See rides shared with your account',
                  () => _open(const FamilyInboxScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.notifications_outlined,
                  'Notifications',
                  'Trip updates, reminders and delivery preferences',
                  () => _open(const NotificationInboxScreen())),
              const Divider(height: 1, indent: 56),
              _row(
                  Icons.phone_android_outlined,
                  'Ride update notifications',
                  'Manage alerts on this device',
                  () => _open(const RidePushSettingsScreen())),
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
                  Icons.privacy_tip_outlined,
                  'Account data and deletion',
                  'View your export or request account deletion',
                  () => _open(const AccountPrivacyScreen())),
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
    if (_busy || !_form.currentState!.validate()) return;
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
                validator: passwordPolicyError),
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
