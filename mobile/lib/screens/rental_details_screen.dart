import '../core/errors/exceptions.dart';
import 'package:flutter/material.dart';
import '../services/rental_service.dart';
import '../theme/app_theme.dart';
import '../widgets/app_ui.dart';
import '../widgets/rental_date_picker.dart';
import '../widgets/rental_booking_summary.dart';
import '../models/rental_pickup_schedule.dart';
import 'rental_bookings_screen.dart';
import 'rental_booking_detail_screen.dart';
import 'rentals_screen.dart';

class RentalDetailsScreen extends StatefulWidget {
  final String id;
  final String? pickupName, searchSelection, searchTermsKey;
  final RentalTripQuote? searchQuote;
  final DateTime? suggestedPickup, suggestedReturn;
  final DateTime Function() now;
  const RentalDetailsScreen(
      {super.key,
      required this.id,
      this.pickupName,
      this.suggestedPickup,
      this.suggestedReturn,
      this.searchSelection,
      this.searchQuote,
      this.searchTermsKey,
      this.now = DateTime.now});
  @override
  State<RentalDetailsScreen> createState() => _RentalDetailsScreenState();
}

enum _Availability { checking, free, blocked, outsideHours, removed, unknown }

class _RentalDetailsScreenState extends State<RentalDetailsScreen> {
  RentalListing? _listing;
  String? _error, _bookingError;
  bool _loading = true, _busy = false;
  String? _unit;
  late String? _selection = widget.searchSelection;
  RentalTripQuote? get _currentSearchQuote => _listing == null ||
          _start == null ||
          _end == null ||
          _selection == null
      ? null
      : RentalTripQuote.cheapest(_listing!.rates, _selection!, _start!, _end!);
  DateTime? _start, _end;
  int _availabilityRevision = 0;
  _Availability? _availability;
  RentalAvailability? _checkedTimes;
  RentalPickupSchedule? _pickupSchedule;
  bool _scheduleUnreadable = false;
  bool _refreshingSchedule = false;
  String? _availabilityMessage;

  bool get _cannotReview =>
      _scheduleUnreadable ||
      _refreshingSchedule ||
      _availability == _Availability.checking ||
      _availability == _Availability.blocked ||
      _availability == _Availability.outsideHours ||
      _availability == _Availability.removed;
  void _resetAvailability() {
    _availabilityRevision++;
    _availability = null;
    _availabilityMessage = null;
    _checkedTimes = null;
  }

  bool _timeField(Object error) =>
      error is ServerException &&
      const {'startTime', 'endTime'}.contains(error.field);

  Future<void> _refreshSchedule() async {
    setState(() => _refreshingSchedule = true);
    try {
      final schedule = await RentalService.pickupSchedule(widget.id);
      if (mounted) {
        setState(() {
          _pickupSchedule = schedule;
          _scheduleUnreadable = false;
          _resetAvailability();
        });
      }
    } catch (_) {
      // Keep the retry action available if the published hours cannot be read.
    } finally {
      if (mounted) setState(() => _refreshingSchedule = false);
    }
  }

  Future<void> _checkAvailability() async {
    final start = _start, end = _end;
    if (start == null || end == null || _availability == _Availability.checking)
      return;
    final revision = ++_availabilityRevision;
    setState(() => _availability = _Availability.checking);
    _Availability result;
    RentalAvailability? checkedTimes;
    String? message;
    try {
      checkedTimes =
          await RentalService.checkAvailability(widget.id, start, end);
      result =
          checkedTimes.available ? _Availability.free : _Availability.blocked;
    } catch (error) {
      if (_timeField(error)) {
        result = _Availability.outsideHours;
        message = (error as ServerException).message;
      } else {
        result = error is ServerException && error.statusCode == 404
            ? _Availability.removed
            : _Availability.unknown;
      }
    }
    if (mounted && revision == _availabilityRevision) {
      setState(() {
        _availability = result;
        _availabilityMessage = message;
        _checkedTimes = checkedTimes;
      });
    }
  }

  Map<String, dynamic>? _booking;
  late final _pickupName = TextEditingController(text: widget.pickupName);
  late final _request = RentalBookingRequest(now: widget.now);
  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _pickupName.dispose();
    super.dispose();
  }

  Future<void> _load({bool preserveDates = false}) async {
    setState(() {
      _resetAvailability();
      _loading = true;
      _error = null;
    });
    try {
      final listing = await RentalService.detail(widget.id);
      RentalPickupSchedule? schedule;
      var scheduleUnreadable = false;
      try {
        schedule =
            RentalPickupSchedule.fromJson(listing.data['pickupSchedule']);
      } on FormatException {
        scheduleUnreadable = true;
      }
      final pending = await _request.restore(widget.id);
      if (mounted) {
        setState(() {
          _listing = listing;
          _pickupSchedule = schedule;
          _scheduleUnreadable = scheduleUnreadable;
          if (pending?.renterName != null) {
            _pickupName.text = pending!.renterName!;
          }
          _start = (pending?.start ??
                  (preserveDates ? _start : widget.suggestedPickup))
              ?.toLocal();
          _end =
              (pending?.end ?? (preserveDates ? _end : widget.suggestedReturn))
                  ?.toLocal();
          if (pending != null)
            _selection = pending.reviewedQuote?['pricingSelection'] ??
                pending.pricingUnit;
          final fresh = _currentSearchQuote;
          final previous = widget.searchQuote;
          _unit =
              pending != null && listing.rates.containsKey(pending.pricingUnit)
                  ? pending.pricingUnit
                  : _selection != null
                      ? fresh?.unit
                      : preserveDates && listing.rates.containsKey(_unit)
                          ? _unit
                          : listing.rates.keys.firstOrNull;
          if (!preserveDates &&
              pending == null &&
              previous != null &&
              (fresh?.unit != previous.unit ||
                  fresh?.amounts['totalAmount'] !=
                      previous.amounts['totalAmount'] ||
                  (widget.searchTermsKey != null &&
                      widget.searchTermsKey != listing.data['termsKey']))) {
            _bookingError =
                'The trip price or listing terms changed since your search. Review the current details.';
          }
        });
      }
    } catch (e) {
      if (mounted) setState(() => _error = friendlyError(e));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _pickTime(bool pickup) async {
    final selected = await pickRentalTime(context,
        pickup: pickup,
        now: widget.now(),
        start: _start,
        current: pickup ? _start : _end);
    if (selected == null || !mounted) return;
    setState(() {
      _resetAvailability();
      if (pickup) {
        _start = selected;
      } else {
        _end = selected;
      }
      if (_selection != null && _start != null && _end != null)
        _unit = _currentSearchQuote?.unit;
      _bookingError = RentalService.periodError(_start, _end, widget.now());
    });
  }

  int? get _units =>
      _start != null && _end != null && _end!.isAfter(_start!) && _unit != null
          ? RentalService.billableUnits(_unit!, _start!, _end!)
          : null;

  Future<void> _book() async {
    if (_busy || _cannotReview || _booking != null) return;
    if (_start == null || _end == null || _unit == null) {
      setState(
          () => _bookingError = 'Choose a rate, pickup time, and return time.');
      return;
    }
    final error = RentalService.periodError(_start, _end, widget.now());
    if (error != null) {
      setState(() => _bookingError = error);
      return;
    }
    final renterName = _pickupName.text.trim();
    if (renterName.isEmpty ||
        renterName.runes.length > 120 ||
        RegExp(r'[\x00-\x1f\x7f-\x9f]').hasMatch(renterName)) {
      setState(
          () => _bookingError = 'Enter a pickup name of up to 120 characters.');
      return;
    }
    if (_pickupSchedule != null && _availability != _Availability.free) {
      await _checkAvailability();
      if (!mounted || _availability != _Availability.free) return;
    }
    late final Map<String, String> quote;
    try {
      quote = {
        ...reviewedRentalQuote(_listing!.rates[_unit]!, _units!),
        if (_selection != null) 'pricingSelection': _selection!
      };
    } on FormatException catch (error) {
      setState(() => _bookingError = error.message);
      return;
    }
    final confirmed = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
              scrollable: true,
              title: const Text('Review booking request'),
              content: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(_listing!.title),
                    Text('Pickup name: $renterName'),
                    if (_request.pending != null)
                      const Text(
                          'An earlier request is unconfirmed. Sending changed details starts a separate booking request.'),
                    const SizedBox(height: 12),
                    Text(
                        'Pickup: ${shortDate(_start)} · Device time (${_start!.timeZoneName})'),
                    Text(
                        'Return: ${shortDate(_end)} · Device time (${_end!.timeZoneName})'),
                    if (_checkedTimes case final times?
                        when times.venueZone != null &&
                            times.pickupLocalTime != null &&
                            times.returnLocalTime != null) ...[
                      Text(
                          'Venue pickup: ${rentalBookingTime(context, times.pickupLocalTime, times.venueZone)}'),
                      Text(
                          'Venue return: ${rentalBookingTime(context, times.returnLocalTime, times.venueZone)}'),
                    ],
                    if (_pickupSchedule case final schedule?)
                      Text(
                          'Published pickup and return hours use ${schedule.timeZone}.')
                    else
                      const Text(
                          'Confirm pickup and return hours with the owner.'),
                    const SizedBox(height: 12),
                    Text('Rental rate (INR): ${quote['unitPrice']} per $_unit'),
                    Text('Estimated total (INR): ${quote['totalAmount']}'),
                    for (final term in _listing!.terms.entries)
                      if (_pickupSchedule == null || term.key != 'Pickup hours')
                        Text('${term.key}: ${term.value}'),
                    if (_unit == 'DAILY')
                      const Text(
                          'Daily billing uses 24-hour periods from pickup. Partial periods round up.'),
                    const Text(
                        'Return by the agreed time. Confirm any late-return grace with the owner.'),
                    if (_listing!.data['rentalTerms'] case final String terms
                        when terms.trim().isNotEmpty)
                      Text('Rental terms: $terms'),
                    const Text(
                        'Deposit, taxes and extra charges have no agreed amounts on this request. Review any proposed charges with the agency before confirming them.'),
                    const SizedBox(height: 12),
                    const Text(
                        'The owner must confirm availability before pickup. No payment is collected by submitting this request. Wait for a confirmed booking before travelling.'),
                    const SizedBox(height: 8),
                    const Text(
                        'You can cancel a pending request from your bookings. Check deposits, extra charges and confirmed-booking cancellation terms with the provider.'),
                  ]),
              actions: [
                TextButton(
                    onPressed: () => Navigator.pop(context, false),
                    child: const Text('Go back')),
                FilledButton(
                    onPressed: () => Navigator.pop(context, true),
                    child: const Text('Send request'))
              ],
            ));
    if (confirmed != true || !mounted) return;
    await _submit(_start!, _end!, _unit!,
        renterName: renterName,
        reviewedQuote: quote,
        reviewedTermsKey: _listing!.data['termsKey'] as String?);
  }

  Future<void> _submit(DateTime start, DateTime end, String unit,
      {String? renterName,
      String? retryKey,
      Map<String, String>? reviewedQuote,
      String? reviewedTermsKey}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _bookingError = null;
    });
    try {
      final booking = await _request.submit(
          listingId: widget.id,
          start: start,
          end: end,
          pricingUnit: unit,
          renterName: renterName,
          retryKey: retryKey,
          reviewedQuote: reviewedQuote,
          reviewedTermsKey: reviewedTermsKey);
      if (mounted) setState(() => _booking = booking);
    } catch (e) {
      if (e is ServerException &&
          const {'reviewedQuote', 'reviewedTermsKey'}.contains(e.field) &&
          mounted) {
        await _load(preserveDates: true);
        if (mounted)
          setState(() => _bookingError = e.field == 'reviewedTermsKey'
              ? 'The provider updated the listing terms. Review them before requesting.'
              : 'The price changed. Review the current rate and total before requesting.');
      } else if (mounted && _timeField(e)) {
        await _load(preserveDates: true);
        if (mounted) {
          setState(() {
            _availability = _Availability.outsideHours;
            _availabilityMessage = (e as ServerException).message;
          });
        }
      } else if (mounted) {
        setState(() => _bookingError = friendlyError(e));
        if (e is ServerException && e.statusCode == 409 && e.field == null) {
          setState(_resetAvailability);
          await _checkAvailability();
        }
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: const Text('Motorcycle details')),
        body: _loading
            ? const LoadingPanel()
            : _error != null
                ? SingleChildScrollView(
                    child: StatePanel(
                        title: 'Couldn’t load motorcycle',
                        message: _error!,
                        onAction: _load))
                : ListView(padding: const EdgeInsets.all(20), children: [
                    ClipRRect(
                        borderRadius: BorderRadius.circular(20),
                        child: RentalImage(
                            path: _listing!.data['primaryImageUrl'])),
                    const SizedBox(height: 20),
                    Text(_listing!.title,
                        style: Theme.of(context).textTheme.headlineMedium),
                    const SizedBox(height: 8),
                    if (_listing!.data['agencyName'] != null)
                      Text(_listing!.data['agencyName'].toString(),
                          style: const TextStyle(color: AppTheme.primaryTeal)),
                    Wrap(spacing: 12, runSpacing: 6, children: [
                      if (_listing!.data['year'] != null)
                        Text('${_listing!.data['year']}'),
                      if (_listing!.data['displacementCc'] != null)
                        Text('${_listing!.data['displacementCc']} cc'),
                    ]),
                    if (_listing!.data['description'] != null)
                      Padding(
                          padding: const EdgeInsets.symmetric(vertical: 16),
                          child:
                              Text(_listing!.data['description'].toString())),
                    const SizedBox(height: 20),
                    if (_booking != null)
                      Card(
                          child: Padding(
                              padding: const EdgeInsets.all(20),
                              child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    const Icon(Icons.check_circle_outline,
                                        size: 40, color: AppTheme.primaryTeal),
                                    const SizedBox(height: 12),
                                    Text(
                                        _booking!['status'] == 'PENDING'
                                            ? 'Booking requested'
                                            : 'Your booking',
                                        style: Theme.of(context)
                                            .textTheme
                                            .titleLarge),
                                    const SizedBox(height: 8),
                                    Text(
                                        'Status: ${_booking!['status'] ?? 'Unknown'}'),
                                    if (_booking!['startTime'] != null ||
                                        _booking!['endTime'] != null)
                                      RentalBookingTimes(_booking!),
                                    if (_booking!['status'] == 'PENDING')
                                      const Text(
                                          'Await the owner’s confirmation before pickup.'),
                                    if (_booking!['totalAmount'] is num)
                                      Text(
                                          'Reservation total: ${recordedRentalMoney(_booking!['totalAmount'], _booking!['currency'])}'),
                                    const SizedBox(height: 16),
                                    FilledButton(
                                        onPressed: () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) =>
                                                    RentalBookingDetailScreen(
                                                        id: _booking!['id']))),
                                        child:
                                            const Text('View booking details')),
                                  ])))
                    else if (!_listing!.canBook)
                      const StatePanel(
                          icon: Icons.event_busy,
                          title: 'Currently unavailable',
                          message:
                              'This motorcycle is not accepting booking requests. Try another listing.')
                    else
                      Card(
                          child: Padding(
                              padding: const EdgeInsets.all(18),
                              child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    if (_listing!.data['rentalTerms']
                                        case final String terms
                                        when terms.trim().isNotEmpty) ...[
                                      Text('Rental terms',
                                          style: Theme.of(context)
                                              .textTheme
                                              .titleMedium),
                                      Text(terms),
                                      const SizedBox(height: 16),
                                    ],
                                    for (final term in _listing!.terms.entries)
                                      Text('${term.key}: ${term.value}'),
                                    const SizedBox(height: 12),
                                    Text('Plan your rental',
                                        style: Theme.of(context)
                                            .textTheme
                                            .titleLarge),
                                    const SizedBox(height: 12),
                                    TextField(
                                      controller: _pickupName,
                                      enabled: !_busy,
                                      autofillHints: const [AutofillHints.name],
                                      textCapitalization:
                                          TextCapitalization.words,
                                      decoration: const InputDecoration(
                                          labelText: 'Name for pickup',
                                          helperText:
                                              'Shared with the rental provider.'),
                                    ),
                                    const SizedBox(height: 12),
                                    Wrap(spacing: 8, runSpacing: 8, children: [
                                      for (final rate
                                          in _listing!.rates.entries)
                                        ChoiceChip(
                                          label: Text(
                                              '${rentalMoney(rate.value)} / ${rate.key == 'HOURLY' ? 'hour' : rate.key == 'DAILY' ? 'day' : '30 days'}'),
                                          selected: _unit == rate.key,
                                          onSelected: _busy
                                              ? null
                                              : (_) => setState(() {
                                                    _unit = rate.key;
                                                    _selection = rate.key;
                                                    _bookingError =
                                                        RentalService
                                                            .periodError(
                                                                _start,
                                                                _end,
                                                                widget.now());
                                                  }),
                                        )
                                    ]),
                                    const SizedBox(height: 16),
                                    Text(
                                        'The date pickers use device time. Choose pickup at least ${RentalService.pickupLeadTime.inMinutes} minutes ahead.'),
                                    if (_pickupSchedule
                                        case final schedule?) ...[
                                      const SizedBox(height: 8),
                                      Text(
                                          'Pickup and return hours · ${schedule.timeZone}',
                                          style: Theme.of(context)
                                              .textTheme
                                              .titleSmall),
                                      for (final window in schedule.windows)
                                        Text(window.label),
                                      const Text(
                                          'Pickup and return must be during these hours, before closing.'),
                                    ] else if (_scheduleUnreadable)
                                      TextButton(
                                          onPressed: _refreshingSchedule
                                              ? null
                                              : _refreshSchedule,
                                          child: const Text(
                                              'Published hours could not be read. Reload hours.'))
                                    else
                                      const Text(
                                          'Confirm pickup and return hours with the owner.'),
                                    const SizedBox(height: 8),
                                    OutlinedButton.icon(
                                        onPressed: _busy
                                            ? null
                                            : () => _pickTime(true),
                                        icon: const Icon(
                                            Icons.calendar_today_outlined),
                                        label: Text(_start == null
                                            ? 'Choose pickup date and time'
                                            : 'Pickup: ${shortDate(_start)}')),
                                    const SizedBox(height: 10),
                                    OutlinedButton.icon(
                                        onPressed: _busy
                                            ? null
                                            : () => _pickTime(false),
                                        icon: const Icon(
                                            Icons.event_available_outlined),
                                        label: Text(_end == null
                                            ? 'Choose return date and time'
                                            : 'Return: ${shortDate(_end)}')),
                                    if (_start != null &&
                                        _end != null &&
                                        RentalService.periodError(
                                                _start, _end, widget.now()) ==
                                            null) ...[
                                      OutlinedButton(
                                          onPressed: _busy ||
                                                  _availability ==
                                                      _Availability.checking
                                              ? null
                                              : _checkAvailability,
                                          child: Text(_availability ==
                                                  _Availability.checking
                                              ? 'Checking availability…'
                                              : _availability == null
                                                  ? 'Check availability'
                                                  : 'Recheck availability')),
                                      if (_availability != null &&
                                          _availability !=
                                              _Availability.checking)
                                        Semantics(
                                            liveRegion: true,
                                            child: Text(_availabilityMessage ??
                                                switch (_availability) {
                                                  _Availability.free =>
                                                    'Available for these times at the last check. Requesting a booking will check again.',
                                                  _Availability.blocked =>
                                                    'Unavailable for these times. Change pickup or return, or recheck.',
                                                  _Availability.outsideHours =>
                                                    'Choose pickup and return within the published hours.',
                                                  _Availability.removed =>
                                                    'This listing is no longer available. Choose another bike or recheck.',
                                                  _ =>
                                                    'Could not check availability. Retry when connected.',
                                                })),
                                      if (widget.searchQuote != null &&
                                          (_availability ==
                                                  _Availability.blocked ||
                                              _availability ==
                                                  _Availability.removed))
                                        TextButton(
                                            onPressed: () =>
                                                Navigator.pop(context, true),
                                            child: const Text(
                                                'Search again for other bikes')),
                                    ],
                                    if (_units != null) ...[
                                      const SizedBox(height: 16),
                                      Text(
                                          'Estimated total: ${rentalMoney(_listing!.rates[_unit]! * _units!)}',
                                          style: Theme.of(context)
                                              .textTheme
                                              .titleMedium),
                                      Text(
                                          '$_units ${_unit == 'HOURLY' ? 'hour(s)' : _unit == 'DAILY' ? '24-hour period(s)' : '30-day period(s)'}. Partial periods round up.',
                                          style: const TextStyle(
                                              color: AppTheme.muted)),
                                    ],
                                    if (_bookingError != null)
                                      Padding(
                                          padding:
                                              const EdgeInsets.only(top: 12),
                                          child: Text(_bookingError!,
                                              style: const TextStyle(
                                                  color:
                                                      AppTheme.accentCrimson))),
                                    const SizedBox(height: 18),
                                    FilledButton(
                                        onPressed: _busy || _cannotReview
                                            ? null
                                            : _book,
                                        child: Text(_busy
                                            ? 'Sending request…'
                                            : 'Review booking')),
                                    const SizedBox(height: 10),
                                    const Text(
                                        'The owner must confirm availability before pickup. No payment is collected in the app.',
                                        style: TextStyle(
                                            color: AppTheme.muted,
                                            fontSize: 12)),
                                  ]))),
                    if (_request.pending case final attempt?)
                      Card(
                          child: Padding(
                              padding: const EdgeInsets.all(16),
                              child: Column(
                                  crossAxisAlignment:
                                      CrossAxisAlignment.stretch,
                                  children: [
                                    Text('Booking response unconfirmed',
                                        style: Theme.of(context)
                                            .textTheme
                                            .titleMedium),
                                    Text(
                                        'Pickup: ${shortDate(attempt.start.toLocal())} · Return: ${shortDate(attempt.end.toLocal())} · ${attempt.pricingUnit.toLowerCase()}'),
                                    const Text(
                                        'Retry the original request to check whether it went through, or open your bookings before changing the dates.'),
                                    FilledButton(
                                        onPressed: _busy
                                            ? null
                                            : () => _submit(
                                                attempt.start,
                                                attempt.end,
                                                attempt.pricingUnit,
                                                renterName: attempt.renterName,
                                                retryKey: attempt.key),
                                        child: const Text(
                                            'Retry original request')),
                                    TextButton(
                                        onPressed: () => Navigator.push(
                                            context,
                                            MaterialPageRoute(
                                                builder: (_) =>
                                                    const RentalBookingsScreen())),
                                        child: const Text('View my bookings')),
                                  ]))),
                    if (_bookingError != null && !_listing!.canBook)
                      Text(_bookingError!,
                          style:
                              const TextStyle(color: AppTheme.accentCrimson)),
                  ]),
      );
}
