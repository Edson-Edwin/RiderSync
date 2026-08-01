import 'dart:async';
import 'package:flutter/material.dart';
import '../services/geocoding_service.dart';
import 'app_ui.dart';

Future<GeocodingResult?> pickPlace(BuildContext context, String title,
        {String initialQuery = '', ValueChanged<String>? onQuery}) =>
    showModalBottomSheet<GeocodingResult>(
        context: context,
        isScrollControlled: true,
        useSafeArea: true,
        builder: (_) => PlacePicker(
            title: title, initialQuery: initialQuery, onQuery: onQuery));

class PlacePicker extends StatefulWidget {
  final String title;
  final String initialQuery;
  final ValueChanged<String>? onQuery;
  const PlacePicker(
      {super.key, required this.title, this.initialQuery = '', this.onQuery});
  @override
  State<PlacePicker> createState() => _PlacePickerState();
}

class _PlacePickerState extends State<PlacePicker> {
  Timer? _debounce;
  int _version = 0;
  bool _loading = false;
  String? _error;
  String _query = '';
  late final TextEditingController _input;
  @override
  void initState() {
    super.initState();
    _input = TextEditingController(text: widget.initialQuery);
    if (widget.initialQuery.isNotEmpty) _search(widget.initialQuery);
  }

  List<GeocodingResult> _results = [];
  void _search(String query) {
    _query = query.trim();
    _debounce?.cancel();
    final version = ++_version;
    setState(() {
      _loading = query.trim().length >= 2;
      _error = null;
      _results = [];
    });
    if (!_loading) return;
    _debounce = Timer(const Duration(milliseconds: 450), () async {
      try {
        final results = await GeocodingService.searchDestinations(query);
        if (mounted && version == _version) setState(() => _results = results);
      } catch (e) {
        if (mounted && version == _version) {
          setState(() => _error = friendlyError(e));
        }
      } finally {
        if (mounted && version == _version) setState(() => _loading = false);
      }
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
      height: MediaQuery.sizeOf(context).height * .85,
      child: Padding(
          padding: EdgeInsets.fromLTRB(
              24, 0, 24, MediaQuery.viewInsetsOf(context).bottom),
          child:
              Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(widget.title, style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 16),
            TextField(
                autofocus: true,
                controller: _input,
                onChanged: (s) {
                  widget.onQuery?.call(s);
                  _search(s);
                },
                decoration: const InputDecoration(
                    hintText: 'Search a town or place',
                    prefixIcon: Icon(Icons.search))),
            const SizedBox(height: 12),
            if (_loading) const LinearProgressIndicator(minHeight: 2),
            Expanded(
                child: _error != null
                    ? SingleChildScrollView(
                        child: StatePanel(
                            title: 'Search unavailable',
                            message: _error!,
                            actionLabel: 'Retry search',
                            onAction: () => _search(_query),
                            icon: Icons.wifi_off))
                    : _results.isEmpty
                        ? SingleChildScrollView(
                            child: StatePanel(
                                title: _loading
                                    ? 'Searching…'
                                    : _query.length >= 2
                                        ? 'No places found'
                                        : 'Find your next stop',
                                message: _loading
                                    ? 'Looking for matching places.'
                                    : _query.length >= 2
                                        ? 'Try a nearby town or a different place name.'
                                        : 'Type at least two letters. Select a result to use its exact location.',
                                icon: Icons.place_outlined))
                        : ListView.builder(
                            itemCount: _results.length,
                            itemBuilder: (context, i) {
                              final r = _results[i];
                              return ListTile(
                                  contentPadding:
                                      const EdgeInsets.symmetric(vertical: 6),
                                  leading: const Icon(Icons.place_outlined),
                                  title: Text(r.title),
                                  subtitle: Text(r.subtitle),
                                  trailing:
                                      const Icon(Icons.north_west, size: 18),
                                  onTap: () => Navigator.pop(context, r));
                            })),
          ])));
}
