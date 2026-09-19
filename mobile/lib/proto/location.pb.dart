// This is a generated file - do not edit.
//
// Generated from location.proto.

// @dart = 3.3

// ignore_for_file: annotate_overrides, camel_case_types, comment_references
// ignore_for_file: constant_identifier_names
// ignore_for_file: curly_braces_in_flow_control_structures
// ignore_for_file: deprecated_member_use_from_same_package, library_prefixes
// ignore_for_file: non_constant_identifier_names, prefer_relative_imports

import 'dart:core' as $core;

import 'package:fixnum/fixnum.dart' as $fixnum;
import 'package:protobuf/protobuf.dart' as $pb;

export 'package:protobuf/protobuf.dart' show GeneratedMessageGenericExtensions;

class LocationUpdate extends $pb.GeneratedMessage {
  factory LocationUpdate({
    $core.String? userId,
    $core.String? rideId,
    $core.double? latitude,
    $core.double? longitude,
    $core.double? speedKmh,
    $core.double? heading,
    $fixnum.Int64? timestamp,
  }) {
    final result = LocationUpdate._();
    if (userId != null) result.userId = userId;
    if (rideId != null) result.rideId = rideId;
    if (latitude != null) result.latitude = latitude;
    if (longitude != null) result.longitude = longitude;
    if (speedKmh != null) result.speedKmh = speedKmh;
    if (heading != null) result.heading = heading;
    if (timestamp != null) result.timestamp = timestamp;
    return result;
  }

  LocationUpdate._();

  factory LocationUpdate.fromBuffer($core.List<$core.int> data,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      LocationUpdate()..mergeFromBuffer(data, registry);
  factory LocationUpdate.fromJson($core.String json,
          [$pb.ExtensionRegistry registry = $pb.ExtensionRegistry.EMPTY]) =>
      LocationUpdate()..mergeFromJson(json, registry);

  static final $pb.BuilderInfo _i = $pb.BuilderInfo(
      _omitMessageNames ? '' : 'LocationUpdate',
      package: const $pb.PackageName(_omitMessageNames ? '' : 'location'),
      createEmptyInstance: LocationUpdate.$_createMessage)
    ..aOS(1, _omitFieldNames ? '' : 'userId')
    ..aOS(2, _omitFieldNames ? '' : 'rideId')
    ..aD(3, _omitFieldNames ? '' : 'latitude')
    ..aD(4, _omitFieldNames ? '' : 'longitude')
    ..aD(5, _omitFieldNames ? '' : 'speedKmh')
    ..aD(6, _omitFieldNames ? '' : 'heading')
    ..aInt64(7, _omitFieldNames ? '' : 'timestamp')
    ..hasRequiredFields = false;

  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  LocationUpdate clone() => deepCopy();
  @$core.Deprecated('See https://github.com/google/protobuf.dart/issues/998.')
  LocationUpdate copyWith(void Function(LocationUpdate) updates) =>
      super.copyWith((message) => updates(message as LocationUpdate))
          as LocationUpdate;

  @$core.override
  $pb.BuilderInfo get info_ => _i;

  @$core.pragma('dart2js:noInline')
  @$core.Deprecated('Use LocationUpdate() / LocationUpdate.new instead')
  static LocationUpdate create() => LocationUpdate._();
  static $pb.GeneratedMessage $_createMessage() => LocationUpdate._();
  @$core.override
  LocationUpdate createEmptyInstance() => LocationUpdate._();
  @$core.pragma('dart2js:noInline')
  static LocationUpdate getDefault() =>
      _defaultInstance ??= $pb.GeneratedMessage.$_defaultFor<LocationUpdate>(
          LocationUpdate.$_createMessage);
  static LocationUpdate? _defaultInstance;

  @$pb.TagNumber(1)
  $core.String get userId => $_getSZ(0);
  @$pb.TagNumber(1)
  set userId($core.String value) => $_setString(0, value);
  @$pb.TagNumber(1)
  $core.bool hasUserId() => $_has(0);
  @$pb.TagNumber(1)
  void clearUserId() => $_clearField(1);

  @$pb.TagNumber(2)
  $core.String get rideId => $_getSZ(1);
  @$pb.TagNumber(2)
  set rideId($core.String value) => $_setString(1, value);
  @$pb.TagNumber(2)
  $core.bool hasRideId() => $_has(1);
  @$pb.TagNumber(2)
  void clearRideId() => $_clearField(2);

  @$pb.TagNumber(3)
  $core.double get latitude => $_getN(2);
  @$pb.TagNumber(3)
  set latitude($core.double value) => $_setDouble(2, value);
  @$pb.TagNumber(3)
  $core.bool hasLatitude() => $_has(2);
  @$pb.TagNumber(3)
  void clearLatitude() => $_clearField(3);

  @$pb.TagNumber(4)
  $core.double get longitude => $_getN(3);
  @$pb.TagNumber(4)
  set longitude($core.double value) => $_setDouble(3, value);
  @$pb.TagNumber(4)
  $core.bool hasLongitude() => $_has(3);
  @$pb.TagNumber(4)
  void clearLongitude() => $_clearField(4);

  @$pb.TagNumber(5)
  $core.double get speedKmh => $_getN(4);
  @$pb.TagNumber(5)
  set speedKmh($core.double value) => $_setDouble(4, value);
  @$pb.TagNumber(5)
  $core.bool hasSpeedKmh() => $_has(4);
  @$pb.TagNumber(5)
  void clearSpeedKmh() => $_clearField(5);

  @$pb.TagNumber(6)
  $core.double get heading => $_getN(5);
  @$pb.TagNumber(6)
  set heading($core.double value) => $_setDouble(5, value);
  @$pb.TagNumber(6)
  $core.bool hasHeading() => $_has(5);
  @$pb.TagNumber(6)
  void clearHeading() => $_clearField(6);

  @$pb.TagNumber(7)
  $fixnum.Int64 get timestamp => $_getI64(6);
  @$pb.TagNumber(7)
  set timestamp($fixnum.Int64 value) => $_setInt64(6, value);
  @$pb.TagNumber(7)
  $core.bool hasTimestamp() => $_has(6);
  @$pb.TagNumber(7)
  void clearTimestamp() => $_clearField(7);
}

const $core.bool _omitFieldNames =
    $core.bool.fromEnvironment('protobuf.omit_field_names');
const $core.bool _omitMessageNames =
    $core.bool.fromEnvironment('protobuf.omit_message_names');
