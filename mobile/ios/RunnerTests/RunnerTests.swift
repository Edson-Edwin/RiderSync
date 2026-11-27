import Flutter
import ImageIO
import MessageUI
import Security
import UniformTypeIdentifiers
import XCTest
@testable import Runner

final class RunnerTests: XCTestCase {
  func testHostRequestsForegroundLocationAndOptInMessaging() throws {
    let info = try XCTUnwrap(Bundle.main.infoDictionary)
    XCTAssertEqual(info["FirebaseMessagingAutoInitEnabled"] as? Bool, false)
    XCTAssertFalse((info["UIBackgroundModes"] as? [String] ?? []).contains("location"))
    for key in ["NSLocationWhenInUseUsageDescription", "NSPhotoLibraryUsageDescription",
                "NSCameraUsageDescription"] {
      XCTAssertFalse(try XCTUnwrap(info[key] as? String).isEmpty)
    }
  }

  @MainActor
  func testSmsBridgeAcceptsOneRecipientAndPreservesTheDraft() {
    let draft = Handoff.message(["recipient": "+12025550123", "body": "Meet at A & B"])
    XCTAssertEqual(draft?.recipient, "+12025550123")
    XCTAssertEqual(draft?.body, "Meet at A & B")
    XCTAssertNil(Handoff.message(["recipient": "+12025550123,+12025550124", "body": "Help"]))
    XCTAssertNil(Handoff.message(["recipient": "+12025550123", "body": ""]))
  }

  @MainActor
  func testMessageComposerPreservesTheRidersDecision() {
    XCTAssertEqual(Handoff.status(for: .cancelled), "cancelled")
    XCTAssertEqual(Handoff.status(for: .failed), "failed")
    XCTAssertEqual(Handoff.status(for: .sent), "sent")
  }

  @MainActor
  func testShareSheetRejectsAnEmptyExport() {
    var code: String?
    Handoff().share(FlutterMethodCall(methodName: "shareText", arguments: ["text": ""])) {
      code = ($0 as? FlutterError)?.code
    }
    XCTAssertEqual(code, "invalid_arguments")
  }

  func testPhotoExportAppliesOrientationAndOmitsPrivateMetadata() throws {
    let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".jpg")
    defer { try? FileManager.default.removeItem(at: url) }
    let context = try XCTUnwrap(CGContext(data: nil, width: 30, height: 10, bitsPerComponent: 8,
      bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
    let image = try XCTUnwrap(context.makeImage())
    let destination = try XCTUnwrap(CGImageDestinationCreateWithURL(url as CFURL,
      UTType.jpeg.identifier as CFString, 1, nil))
    let properties: [CFString: Any] = [kCGImagePropertyOrientation: 6,
      kCGImagePropertyGPSDictionary: [kCGImagePropertyGPSLatitude: 12.0, kCGImagePropertyGPSLatitudeRef: "N"],
      kCGImagePropertyTIFFDictionary: [kCGImagePropertyTIFFArtist: "private fixture"]]
    CGImageDestinationAddImage(destination, image, properties as CFDictionary)
    XCTAssertTrue(CGImageDestinationFinalize(destination))

    let data = try PhotoNormalizer.jpeg(at: url, maxBytes: 327680)
    let source = try XCTUnwrap(CGImageSourceCreateWithData(data as CFData, nil))
    let decoded = try XCTUnwrap(CGImageSourceCreateImageAtIndex(source, 0, nil))
    XCTAssertLessThan(decoded.width, decoded.height)
    let metadata = try XCTUnwrap(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
    XCTAssertNil(metadata[kCGImagePropertyGPSDictionary])
    let tiff = metadata[kCGImagePropertyTIFFDictionary] as? [CFString: Any]
    XCTAssertNil(tiff?[kCGImagePropertyTIFFArtist])
    XCTAssertThrowsError(try PhotoNormalizer.jpeg(at: url, maxBytes: 1))
  }

  func testInstallationMarkerIsExcludedFromBackupAndSurvivesRelaunch() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: directory) }
    let first = InstallationMarker(directory: directory)
    XCTAssertFalse(try first.isInitialized())
    try first.markInitialized()
    XCTAssertTrue(try InstallationMarker(directory: directory).isInitialized())
    XCTAssertEqual(try directory.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true)
    try FileManager.default.removeItem(at: directory)
    XCTAssertFalse(try first.isInitialized())
  }

  @MainActor
  func testBackgroundCoverLeavesTheAppWindowKey() throws {
    let scene = try XCTUnwrap(UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.first)
    let previousKey = scene.windows.first { $0.isKeyWindow }
    let delegate = SceneDelegate()
    delegate.showSnapshotCover(in: scene)
    defer { delegate.hideSnapshotCover() }
    let first = try XCTUnwrap(delegate.snapshotCover)
    XCTAssertFalse(first.isHidden)
    XCTAssertFalse(first.isKeyWindow)
    XCTAssertFalse(first.isUserInteractionEnabled)
    XCTAssertTrue(previousKey === scene.windows.first(where: { $0.isKeyWindow }))
    delegate.showSnapshotCover(in: scene)
    XCTAssertTrue(first === delegate.snapshotCover)
    delegate.hideSnapshotCover()
    XCTAssertNil(delegate.snapshotCover)
  }

  func testPrivateKeychainRoundTripOnSignedPhone() throws {
    #if targetEnvironment(simulator)
    throw XCTSkip("Signed device lane verifies the app's provisioned Keychain access group.")
    #else
    let record: [CFString: Any] = [kSecClass: kSecClassGenericPassword,
      kSecAttrService: "RiderSync.NativeTests", kSecAttrAccount: UUID().uuidString]
    let value = Data("disposable fixture".utf8)
    var insert = record
    insert[kSecValueData] = value
    insert[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
    defer { SecItemDelete(record as CFDictionary) }
    XCTAssertEqual(SecItemAdd(insert as CFDictionary, nil), errSecSuccess)
    var query = record
    query[kSecReturnData] = true
    var result: CFTypeRef?
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecSuccess)
    XCTAssertEqual(result as? Data, value)
    XCTAssertEqual(SecItemDelete(record as CFDictionary), errSecSuccess)
    XCTAssertEqual(SecItemCopyMatching(query as CFDictionary, &result), errSecItemNotFound)
    #endif
  }
}
