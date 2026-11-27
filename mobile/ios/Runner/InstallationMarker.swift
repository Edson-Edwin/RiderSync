import Flutter
import Foundation

struct InstallationMarker {
  let directory: URL
  private var marker: URL { directory.appendingPathComponent("initialized") }
  private static let version = Data("1".utf8)

  func isInitialized() throws -> Bool {
    do {
      let contents = try Data(contentsOf: marker)
      guard contents == Self.version else { throw CocoaError(.fileReadCorruptFile) }
      return true
    } catch let error as CocoaError where error.code == .fileReadNoSuchFile || error.code == .fileNoSuchFile {
      return false
    }
  }

  func markInitialized() throws {
    var directory = self.directory
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try directory.setResourceValues(values)
    try Self.version.write(to: marker, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  static func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    do {
      guard let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else {
        throw CocoaError(.fileReadUnknown)
      }
      let installation = InstallationMarker(directory: support.appendingPathComponent("RiderSyncInstallation", isDirectory: true))
      switch call.method {
      case "isInitialized": result(try installation.isInitialized())
      case "markInitialized":
        try installation.markInitialized()
        result(nil)
      default: result(FlutterMethodNotImplemented)
      }
    } catch {
      result(FlutterError(code: "installation_unavailable", message: "Unlock this device and try again.", details: nil))
    }
  }
}
