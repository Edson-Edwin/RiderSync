import Flutter
import ImageIO
import UniformTypeIdentifiers

/// Re-encode selected pixels into a new JPEG. Source metadata stays in the picker's file.
enum PhotoNormalizer {
  enum Failure: String, Error {
    case invalid = "invalid_image"
    case large = "image_too_large"
    case encode = "image_failed"
  }

  // A single queue bounds peak memory if two upload screens submit at once.
  private static let queue = DispatchQueue(label: "io.ridersync.mobile.photo", qos: .userInitiated)

  static func handle(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "normalizePhoto" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let args = call.arguments as? [String: Any], let path = args["path"] as? String,
          let limit = args["maxBytes"] as? Int, (1...5 * 1024 * 1024).contains(limit) else {
      result(FlutterError(code: Failure.invalid.rawValue, message: "Select a photo again.", details: nil))
      return
    }
    let picked = URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath()
    let sandbox = FileManager.default.temporaryDirectory.standardizedFileURL.resolvingSymlinksInPath()
    guard picked.path.hasPrefix(sandbox.path + "/") else {
      result(FlutterError(code: Failure.invalid.rawValue, message: "Select a photo again.", details: nil))
      return
    }
    queue.async {
      do {
        let data = try jpeg(at: picked, maxBytes: limit)
        DispatchQueue.main.async { result(FlutterStandardTypedData(bytes: data)) }
      } catch {
        let code = (error as? Failure ?? .encode).rawValue
        DispatchQueue.main.async {
          result(FlutterError(code: code, message: "Choose another photo and try again.", details: nil))
        }
      }
    }
  }

  static func jpeg(at url: URL, maxBytes: Int) throws -> Data {
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
          let type = CGImageSourceGetType(source),
          UTType(type as String)?.conforms(to: .image) == true else { throw Failure.invalid }
    for size in [1600, 1024, 640] {
      let scaling: [CFString: Any] = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: size,
        kCGImageSourceShouldCacheImmediately: true
      ]
      guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, scaling as CFDictionary) else {
        throw Failure.invalid
      }
      for quality in [0.85, 0.65, 0.45] {
        let data = NSMutableData()
        guard let output = CGImageDestinationCreateWithData(data as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
        else { throw Failure.encode }
        let properties = [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary
        CGImageDestinationAddImage(output, image, properties)
        guard CGImageDestinationFinalize(output) else { throw Failure.encode }
        if data.length <= maxBytes { return data as Data }
      }
    }
    throw Failure.large
  }
}
