import 'package:flutter/material.dart';
import '../services/geocoding_service.dart';
import '../services/media_service.dart';
import '../services/rental_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/place_picker.dart';
import '../widgets/rental_date_picker.dart';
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
  DateTime? _start, _end;
  bool get _dated => _start != null && _end != null;
  String _datedSort = 'price_asc';
  final _compare = <String, RentalListing>{};
  static const _radii = [10000, 25000, 50000, 100000];

  void _changed() {
    _page = 0;
    _compare.clear();
    _load();
  }

  Future<void> _pickTime(bool pickup) async {
    final value = await pickRentalTime(context,
        pickup: pickup,
        now: DateTime.now(),
        start: _start,
        current: pickup ? _start : _end);
    if (!mounted || value == null) return;
    setState(() {
      if (pickup) {
        _start = value;
      } else {
        _end = value;
      }
    });
    _changed();
  }

  Future<void> _openListing(RentalListing listing) async {
    final rescan = await Navigator.push<bool>(
        context,
        MaterialPageRoute(
            builder: (_) => RentalDetailsScreen(
                id: listing.id,
                pickupName: widget.pickupName,
                suggestedPickup: _start,
                suggestedReturn: _end,
                searchSelection: listing.tripQuote == null ? null : _pricing,
                searchQuote: listing.tripQuote,
                searchTermsKey: listing.data['termsKey'] as String?)));
    if (mounted && rescan == true) {
      setState(_compare.clear);
      await _load();
    }
  }

  Future<void> _compareSelected() async {
    if (_compare.length < 2 || !_dated) return;
    await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
                scrollable: true,
                title: const Text('Compare rentals'),
                content: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text('${shortDate(_start)} – ${shortDate(_end)}'),
                      for (final bike in _compare.values) ...[
                        const Divider(),
                        Text(bike.title,
                            style: Theme.of(ctx).textTheme.titleMedium),
                        Text(bike.data['agencyName']?.toString() ??
                            'Individual provider'),
                        if (bike.data['distanceMeters'] is num)
                          Text(
                              '${((bike.data['distanceMeters'] as num) / 1000).toStringAsFixed(1)} km from pickup area'),
                        Text(
                            'Trip rental: ${bike.tripQuote!.total} · ${bike.tripQuote!.calculation}'),
                        for (final e in bike.terms.entries)
                          Text('${e.key}: ${e.value}'),
                      ]
                    ]),
                actions: [
                  TextButton(
                      onPressed: () => Navigator.pop(ctx),
                      child: const Text('Close'))
                ]));
  }

  @override
  void initState() {
    super.initState();
    _place = widget.initialPlace;
    _start = widget.suggestedPickup?.toLocal();
    _end = widget.suggestedReturn?.toLocal();
    if (_place != null) _load();
  }

  Future<void> _choosePlace() async {
    final place = await pickPlace(context, 'Find rentals near a place');
    if (place == null || !mounted) return;
    setState(() {
      _place = place;
      _page = 0;
    });
    _changed();
  }

  Future<void> _load() async {
    final version = ++_version;
    if (_place == null) return;
    final problem = (_start == null) != (_end == null)
        ? 'Choose both pickup and return times to check available rentals.'
        : RentalService.periodError(_start, _end, DateTime.now());
    if (problem != null) {
      setState(() {
        _result = null;
        _error = problem;
        _loading = false;
        _compare.clear();
      });
      return;
    }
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
          pricing: _pricing,
          sort: _dated ? _datedSort : 'distance',
          start: _start,
          end: _end);
      if (mounted && version == _version)
        setState(() {
          _result = result;
          for (final listing in result.listings) {
            if (_compare.containsKey(listing.id))
              _compare[listing.id] = listing;
          }
        });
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
        bottomNavigationBar: _compare.isEmpty
            ? null
            : SafeArea(
                child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: FilledButton(
                        onPressed:
                            _compare.length >= 2 && !_loading && _error == null
                                ? _compareSelected
                                : null,
                        child: Text(_compare.length < 2
                            ? 'Select another bike to compare'
                            : 'Compare ${_compare.length} rentals')))),
        body: RefreshIndicator(
            onRefresh: () async {
              setState(_compare.clear);
              await _load();
            },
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
                OutlinedButton(
                    onPressed: () => _pickTime(true),
                    child: Text(_start == null
                        ? 'Choose pickup time'
                        : 'Pickup: ${shortDate(_start)}')),
                OutlinedButton(
                    onPressed: () => _pickTime(false),
                    child: Text(_end == null
                        ? 'Choose return time'
                        : 'Return: ${shortDate(_end)}')),
                if (_start != null || _end != null)
                  TextButton(
                      onPressed: () {
                        setState(() {
                          _start = null;
                          _end = null;
                        });
                        _changed();
                      },
                      child: const Text('Browse without dates')),
                Text(_dated
                    ? 'Times use your device’s time zone. Search checks the full interval. Availability can change before booking.'
                    : 'Add pickup and return times to see availability and the price for your trip.'),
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
                          _changed();
                        }),
                ]),
                const SizedBox(height: 8),
                DropdownButtonFormField<int>(
                    key: ValueKey(_radius),
                    initialValue: _radius,
                    decoration:
                        const InputDecoration(labelText: 'Search distance'),
                    items: [
                      for (final radius in _radii)
                        DropdownMenuItem(
                            value: radius, child: Text('${radius ~/ 1000} km'))
                    ],
                    onChanged: (value) {
                      if (value == null) return;
                      setState(() {
                        _radius = value;
                        _page = 0;
                      });
                      _changed();
                    }),
                const SizedBox(height: 20),
                if (_dated)
                  DropdownButtonFormField<String>(
                      initialValue: _datedSort,
                      isExpanded: true,
                      decoration:
                          const InputDecoration(labelText: 'Sort rentals'),
                      items: [
                        for (final option in const {
                          'price_asc': 'Lowest trip price',
                          'price_desc': 'Highest trip price',
                          'distance': 'Nearest pickup'
                        }.entries)
                          DropdownMenuItem(
                              value: option.key,
                              child: Text(option.value,
                                  overflow: TextOverflow.ellipsis))
                      ],
                      onChanged: (value) {
                        if (value != null) {
                          setState(() => _datedSort = value);
                          _changed();
                        }
                      }),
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
                    StatePanel(
                        icon: Icons.two_wheeler,
                        title: _dated
                            ? 'No bikes available for these times'
                            : 'No rentals found',
                        message:
                            'Try another pickup area, distance or set of dates.',
                        onAction: _choosePlace,
                        actionLabel: 'Choose another area'),
                  if ((_result?.listings.isEmpty ?? true) &&
                      _radius < _radii.last)
                    OutlinedButton(
                        onPressed: () {
                          setState(() =>
                              _radius = _radii.firstWhere((r) => r > _radius));
                          _changed();
                        },
                        child: Text(
                            'Search within ${_radii.firstWhere((r) => r > _radius) ~/ 1000} km')),
                  if ((_result?.listings.isEmpty ?? true) && _dated)
                    OutlinedButton(
                        onPressed: () {
                          setState(() {
                            _start = _start!.add(const Duration(hours: 24));
                            _end = _end!.add(const Duration(hours: 24));
                          });
                          _changed();
                        },
                        child: const Text('Search 24 hours later')),
                  for (final listing in _result?.listings ?? <RentalListing>[])
                    Padding(
                        padding: const EdgeInsets.only(bottom: 14),
                        child: Card(
                            clipBehavior: Clip.antiAlias,
                            child: InkWell(
                              onTap: () => _openListing(listing),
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
                                              if (listing.tripQuote
                                                  case final quote?) ...[
                                                Text(
                                                    'Trip rental: ${quote.total}',
                                                    style: Theme.of(context)
                                                        .textTheme
                                                        .titleMedium),
                                                Text(quote.calculation),
                                                for (final e
                                                    in listing.terms.entries)
                                                  Text('${e.key}: ${e.value}'),
                                                CheckboxListTile(
                                                    contentPadding:
                                                        EdgeInsets.zero,
                                                    title:
                                                        const Text('Compare'),
                                                    value: _compare.containsKey(
                                                        listing.id),
                                                    onChanged: _compare
                                                                    .length >=
                                                                3 &&
                                                            !_compare
                                                                .containsKey(
                                                                    listing.id)
                                                        ? null
                                                        : (value) =>
                                                            setState(() {
                                                              if (value ==
                                                                  true) {
                                                                _compare[listing
                                                                        .id] =
                                                                    listing;
                                                              } else {
                                                                _compare.remove(
                                                                    listing.id);
                                                              }
                                                            })),
                                              ] else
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
