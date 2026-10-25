import 'package:flutter/material.dart';
import '../services/media_service.dart';

// Match the web profile's stable FNV-1a assignment; names never change an avatar.
String riderAvatarAsset(String userId) {
  const names = ['green', 'purple', 'pink', 'heart', 'blue', 'red', 'cyan'];
  int hash = 2166136261;
  for (final unit in userId.codeUnits) {
    hash = ((hash ^ unit) * 16777619) & 0xffffffff;
  }
  return 'assets/avatars/${names[hash % names.length]}.webp';
}

class RiderAvatar extends StatelessWidget {
  final String userId;
  final String? url;
  final double size;
  final bool offline;
  const RiderAvatar(
      {super.key,
      required this.userId,
      this.url,
      this.size = 38,
      this.offline = false});

  @override
  Widget build(BuildContext context) {
    final source = MediaService.imageUrl(url);
    Widget fallback() => Image.asset(riderAvatarAsset(userId),
        width: size, height: size, fit: BoxFit.cover);
    Widget image = ClipOval(
        child: source == null
            ? fallback()
            : Image.network(source,
                width: size,
                height: size,
                fit: BoxFit.cover,
                errorBuilder: (_, __, ___) => fallback()));
    if (offline) {
      image = ColorFiltered(
          colorFilter: const ColorFilter.matrix([
            0.2126,
            0.7152,
            0.0722,
            0,
            0,
            0.2126,
            0.7152,
            0.0722,
            0,
            0,
            0.2126,
            0.7152,
            0.0722,
            0,
            0,
            0,
            0,
            0,
            1,
            0,
          ]),
          child: image);
    }
    return SizedBox(width: size, height: size, child: image);
  }
}
