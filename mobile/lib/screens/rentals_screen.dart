import 'package:flutter/material.dart';
import '../services/geocoding_service.dart';
import '../services/media_service.dart';
import '../services/rental_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import 'rental_bookings_screen.dart';
import 'rental_details_screen.dart';

class RentalsScreen extends StatefulWidget {
  final GeocodingResult? initialPlace;
  final String? pickupName;
  final DateTime? suggestedPickup, suggestedReturn;
  const RentalsScreen(
      {super.key,
      this.initialPlace,
      this.pickupName,
      this.suggestedPickup,
      this.suggestedReturn});
  @override
  State<RentalsScreen> createState() => _RentalsScreenState();
}

class _RentalsScreenState extends State<RentalsScreen> {
  GeocodingResult? _place;
  RentalPage? _result;
  bool _loading = false;
  String? _error;
  int _page = 0, _version = 0, _radius = 25000;
  String _pricing = 'ALL';
  @override
  void initState() {
    super.initState();
    _place = widget.initialPlace;
    if (_place != null) _load();
  }

  Future<void> _choosePlace() async {
    final place = await pickPlace(context, 'Find rentals near a place');
    if (place == null || !mounted) return;
    setState(() {
      _place = place;
      _page = 0;
    });
    await _load();
  }

  Future<void> _load() async {
    if (_place == null) return;
    final version = ++_version;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final result = await RentalService.nearby(
          latitude: _place!.location.latitude,
          longitude: _place!.location.longitude,
          page: _page,
          radius: _radius,
          pricing: _pricing);
      if (mounted && version == _version) setState(() => _result = result);
    } catch (e) {
      if (mounted && version == _version) {
        setState(() => _error = friendlyError(e));
      }
    } finally {
      if (mounted && version == _version) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Rent a motorcycle'), actions: [
          IconButton(
              tooltip: 'My bookings',
              icon: const Icon(Icons.receipt_long_outlined),
              onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute(
                      builder: (_) => const RentalBookingsScreen())))
        ]),
        body: RefreshIndicator(
            onRefresh: _load,
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(20),
              children: [
                Text('Your next ride starts here.',
                    style: Theme.of(context).textTheme.headlineMedium),
                const SizedBox(height: 8),
                const Text(
                    'Find a motorcycle nearby and send a booking request to its owner.',
                    style: TextStyle(color: AppTheme.muted)),
                if (widget.suggestedPickup != null ||
                    widget.suggestedReturn != null) ...[
                  const SizedBox(height: 12),
                  Text(
                      'Pickup: ${shortDate(widget.suggestedPickup)} · Return: ${shortDate(widget.suggestedReturn)}'),
                  const Text(
                      'Results are nearby listings. Availability for these times is unverified.'),
                ],
                const SizedBox(height: 20),
                OutlinedButton.icon(
                    onPressed: _choosePlace,
                    icon: const Icon(Icons.place_outlined),
                    label: Text(_place?.title ?? 'Choose a pickup area')),
                const SizedBox(height: 12),
                Wrap(spacing: 8, runSpacing: 4, children: [
                  for (final entry in {
                    'ALL': 'All rates',
                    'HOURLY': 'Hourly',
                    'DAILY': 'Daily',
                    'MONTHLY': 'Monthly'
                  }.entries)
                    ChoiceChip(
                        label: Text(entry.value),
                        selected: _pricing == entry.key,
                        onSelected: (_) {
                          setState(() {
                            _pricing = entry.key;
                            _page = 0;
                          });
                          _load();
                        }),
                ]),
                const SizedBox(height: 8),
                DropdownButtonFormField<int>(
                    initialValue: _radius,
                    decoration:
                        const InputDecoration(labelText: 'Search distance'),
                    items: [
                      for (final radius in [10000, 25000, 50000, 100000])
                        DropdownMenuItem(
                            value: radius, child: Text('${radius ~/ 1000} km'))
                    ],
                    onChanged: (value) {
                      if (value == null) return;
                      setState(() {
                        _radius = value;
                        _page = 0;
                      });
                      _load();
                    }),
                const SizedBox(height: 20),
                if (_place == null)
                  StatePanel(
                      icon: Icons.two_wheeler,
                      title: 'Where would you like to ride?',
                      message:
                          'Choose a pickup area to see nearby motorcycles.',
                      actionLabel: 'Choose an area',
                      onAction: _choosePlace)
                else if (_loading)
                  const LoadingPanel()
                else if (_error != null)
                  StatePanel(
                      title: 'Couldn’t load rentals',
                      message: _error!,
                      onAction: _load)
                else ...[
                  if (_result?.listings.isEmpty ?? true)
                    const StatePanel(
                        icon: Icons.two_wheeler,
                        title: 'No rentals found',
                        message:
                            'Try a larger search distance or another pickup area.'),
                  for (final listing in _result?.listings ?? <RentalListing>[])
                    Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: Card(
                            clipBehavior: Clip.antiAlias,
                            child: InkWell(
                              onTap: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                      builder: (_) => RentalDetailsScreen(
                                          id: listing.id,
                                          pickupName: widget.pickupName,
                                          suggestedPickup:
                                              widget.suggestedPickup,
                                          suggestedReturn:
                                              widget.suggestedReturn))),
                              child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    RentalImage(
                                        path: listing.data['primaryImageUrl']),
                                    Padding(
                                        padding: const EdgeInsets.all(18),
                                        child: Column(
                                            crossAxisAlignment:
                                                CrossAxisAlignment.start,
                                            children: [
                                              Text(
                                                  listing.title.isEmpty
                                                      ? 'Motorcycle rental'
                                                      : listing.title,
                                                  style: Theme.of(context)
                                                      .textTheme
                                                      .titleLarge),
                                              if (listing.data['agencyName'] !=
                                                  null)
                                                Text(
                                                    listing.data['agencyName']
                                                        .toString(),
                                                    style: const TextStyle(
                                                        color: AppTheme.muted)),
                                              const SizedBox(height: 10),
                                              Wrap(
                                                  spacing: 12,
                                                  runSpacing: 6,
                                                  children: [
                                                    for (final rate in listing
                                                        .rates.entries)
                                                      Text(
                                                          '${rentalMoney(rate.value)} / ${rate.key == 'HOURLY' ? 'hour' : rate.key == 'DAILY' ? 'day' : '30 days'}',
                                                          style: const TextStyle(
                                                              color: AppTheme
                                                                  .primaryTeal,
                                                              fontWeight:
                                                                  FontWeight
                                                                      .w600))
                                                  ]),
                                              if (listing.data['distanceMeters']
                                                  is num)
                                                Padding(
                                                    padding:
                                                        const EdgeInsets.only(
                                                            top: 10),
                                                    child: Text(
                                                        '${((listing.data['distanceMeters'] as num) / 1000).toStringAsFixed(1)} km from your pickup area',
                                                        style: const TextStyle(
                                                            color: AppTheme
                                                                .muted))),
                                            ])),
                                  ]),
                            ))),
                  if ((_result?.totalPages ?? 0) > 1)
                    Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        spacing: 12,
                        runSpacing: 8,
                        children: [
                          OutlinedButton(
                              onPressed: _page == 0
                                  ? null
                                  : () {
                                      _page--;
                                      _load();
                                    },
                              child: const Text('Previous')),
                          Text('Page ${_page + 1} of ${_result!.totalPages}'),
                          OutlinedButton(
                              onPressed: _page + 1 >= _result!.totalPages
                                  ? null
                                  : () {
                                      _page++;
                                      _load();
                                    },
                              child: const Text('Next')),
                        ]),
                ],
              ],
            )),
      );
}

class RentalImage extends StatelessWidget {
  final String? path;
  const RentalImage({super.key, this.path});
  @override
  Widget build(BuildContext context) {
    final url = MediaService.imageUrl(path);
    final placeholder = Container(
        color: AppTheme.lightTeal,
        height: 150,
        alignment: Alignment.center,
        child: const Icon(Icons.two_wheeler,
            size: 56, color: AppTheme.primaryTeal));
    return url == null
        ? placeholder
        : Image.network(url,
            height: 150,
            width: double.infinity,
            fit: BoxFit.cover,
            errorBuilder: (_, __, ___) => placeholder);
  }
}
