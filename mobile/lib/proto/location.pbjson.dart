// This is a generated file - do not edit.
//
// Generated from location.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports
// ignore_for_file: unused_import

import 'dart:convert' as $convert;
import 'dart:core' as $core;
import 'dart:typed_data' as $typed_data;

@$core.Deprecated('Use locationUpdateDescriptor instead')
const LocationUpdate$json = {
  '1': 'LocationUpdate',
  '2': [
    {'1': 'user_id', '3': 1, '4': 1, '5': 9, '10': 'userId'},
    {'1': 'ride_id', '3': 2, '4': 1, '5': 9, '10': 'rideId'},
    {'1': 'latitude', '3': 3, '4': 1, '5': 1, '10': 'latitude'},
    {'1': 'longitude', '3': 4, '4': 1, '5': 1, '10': 'longitude'},
    {'1': 'speed_kmh', '3': 5, '4': 1, '5': 1, '10': 'speedKmh'},
    {'1': 'heading', '3': 6, '4': 1, '5': 1, '10': 'heading'},
    {'1': 'timestamp', '3': 7, '4': 1, '5': 3, '10': 'timestamp'},
  ],
};

/// Descriptor for `LocationUpdate`. Decode as a `google.protobuf.DescriptorProto`.
final $typed_data.Uint8List locationUpdateDescriptor = $convert.base64Decode(
    'Cg5Mb2NhdGlvblVwZGF0ZRIXCgd1c2VyX2lkGAEgASgJUgZ1c2VySWQSFwoHcmlkZV9pZBgCIA'
    'EoCVIGcmlkZUlkEhoKCGxhdGl0dWRlGAMgASgBUghsYXRpdHVkZRIcCglsb25naXR1ZGUYBCAB'
    'KAFSCWxvbmdpdHVkZRIbCglzcGVlZF9rbWgYBSABKAFSCHNwZWVkS21oEhgKB2hlYWRpbmcYBi'
    'ABKAFSB2hlYWRpbmcSHAoJdGltZXN0YW1wGAcgASgDUgl0aW1lc3RhbXA=');
