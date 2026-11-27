import Flutter
import UIKit
import firebase_messaging

@main
@objc class AppDelegate: FlutterAppDelegate, FlutterImplicitEngineDelegate {
  private let handoff = Handoff()

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    FLTFirebaseMessagingPlugin.configureNotificationCenterDelegate()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  func didInitializeImplicitFlutterEngine(_ engineBridge: FlutterImplicitEngineBridge) {
    GeneratedPluginRegistrant.register(with: engineBridge.pluginRegistry)
    let messenger = engineBridge.applicationRegistrar.messenger()
    FlutterMethodChannel(name: "ridersync/sms", binaryMessenger: messenger)
      .setMethodCallHandler(handoff.compose)
    FlutterMethodChannel(name: "io.ridersync.mobile/share", binaryMessenger: messenger)
      .setMethodCallHandler(handoff.share)
    FlutterMethodChannel(name: "io.ridersync.mobile/handoff", binaryMessenger: messenger)
      .setMethodCallHandler(handoff.dismiss)
    FlutterMethodChannel(name: "io.ridersync.mobile/installation", binaryMessenger: messenger)
      .setMethodCallHandler(InstallationMarker.handle)
    FlutterMethodChannel(name: "io.ridersync.mobile/image", binaryMessenger: messenger)
      .setMethodCallHandler(PhotoNormalizer.handle)
  }
}
