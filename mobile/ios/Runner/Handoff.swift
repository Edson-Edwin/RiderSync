import Flutter
import MessageUI
import UIKit

/// Track only the modal presented by RiderSync so a session change can dismiss private content.
@MainActor
final class Handoff: NSObject, MFMessageComposeViewControllerDelegate {
  private var sheet: UIViewController?
  private var pending: FlutterResult?

  private var presenter: UIViewController? {
    let scene = UIApplication.shared.connectedScenes
      .compactMap { $0 as? UIWindowScene }
      .first { $0.activationState == .foregroundActive }
    guard sheet == nil, let root = scene?.windows.first(where: { $0.isKeyWindow })?.rootViewController,
          root.viewIfLoaded?.window != nil, root.presentedViewController == nil,
          !root.isBeingDismissed else { return nil }
    return root
  }

  func share(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "shareText" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let args = call.arguments as? [String: String], let text = args["text"], !text.isEmpty else {
      result(FlutterError(code: "invalid_arguments", message: "Choose text to share.", details: nil))
      return
    }
    guard let presenter = presenter else {
      result(FlutterError(code: "busy", message: "Close the current sheet and try again.", details: nil))
      return
    }
    let controller = UIActivityViewController(activityItems: [text], applicationActivities: nil)
    if let popover = controller.popoverPresentationController {
      let bounds = presenter.view.bounds
      popover.sourceView = presenter.view
      popover.sourceRect = CGRect(x: bounds.midX, y: bounds.midY, width: 1, height: 1)
      popover.permittedArrowDirections = []
    }
    controller.completionWithItemsHandler = { [weak self, weak controller] _, completed, _, error in
      guard let controller = controller else { return }
      if error != nil {
        self?.finish(controller, FlutterError(code: "unavailable", message: "Sharing could not finish.", details: nil))
      } else {
        self?.finish(controller, completed)
      }
    }
    sheet = controller
    pending = result
    presenter.present(controller, animated: true)
  }

  static func message(_ arguments: Any?) -> (recipient: String, body: String)? {
    guard let values = arguments as? [String: String],
          let recipient = values["recipient"],
          recipient.range(of: #"\A\+[1-9][0-9]{1,14}\z"#, options: .regularExpression) != nil,
          let body = values["body"], !body.isEmpty else { return nil }
    return (recipient, body)
  }

  func compose(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "compose" else {
      result(FlutterMethodNotImplemented)
      return
    }
    guard let message = Self.message(call.arguments), MFMessageComposeViewController.canSendText(),
          let presenter = presenter else {
      result("unavailable")
      return
    }
    let controller = MFMessageComposeViewController()
    controller.isModalInPresentation = true
    controller.messageComposeDelegate = self
    controller.recipients = [message.recipient]
    controller.body = message.body
    sheet = controller
    pending = result
    presenter.present(controller, animated: true)
  }

  static func status(for result: MessageComposeResult) -> String {
    switch result {
    case .sent: return "sent"
    case .cancelled: return "cancelled"
    case .failed: return "failed"
    @unknown default: return "failed"
    }
  }

  func messageComposeViewController(
    _ controller: MFMessageComposeViewController, didFinishWith result: MessageComposeResult
  ) {
    controller.dismiss(animated: true) { self.finish(controller, Self.status(for: result)) }
  }

  func dismiss(_ call: FlutterMethodCall, result: @escaping FlutterResult) {
    guard call.method == "dismissPrivateSheets" else {
      result(FlutterMethodNotImplemented)
      return
    }
    if let controller = sheet {
      if controller is MFMessageComposeViewController {
        finish(controller, "cancelled")
      } else {
        finish(controller, false)
      }
      controller.dismiss(animated: false)
    }
    result(nil)
  }

  private func finish(_ controller: UIViewController, _ value: Any) {
    guard sheet === controller else { return }
    sheet = nil
    let completion = pending
    pending = nil
    completion?(value)
  }
}
