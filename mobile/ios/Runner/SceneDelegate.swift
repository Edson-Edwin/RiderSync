import Flutter
import UIKit

class SceneDelegate: FlutterSceneDelegate {
  private(set) var snapshotCover: UIWindow?

  override init() {
    super.init()
    // Leave FlutterSceneDelegate in charge of forwarding all lifecycle calls to plugins.
    let center = NotificationCenter.default
    center.addObserver(self, selector: #selector(background(_:)), name: UIScene.didEnterBackgroundNotification, object: nil)
    center.addObserver(self, selector: #selector(foreground(_:)), name: UIScene.willEnterForegroundNotification, object: nil)
    center.addObserver(self, selector: #selector(foreground(_:)), name: UIScene.didDisconnectNotification, object: nil)
  }

  @objc private func background(_ notification: Notification) {
    guard let scene = notification.object as? UIWindowScene, scene.delegate === self else { return }
    showSnapshotCover(in: scene)
  }

  @objc private func foreground(_ notification: Notification) {
    guard let scene = notification.object as? UIWindowScene, snapshotCover?.windowScene === scene else { return }
    hideSnapshotCover()
  }

  func showSnapshotCover(in scene: UIWindowScene) {
    guard snapshotCover == nil else { return }
    let cover = UIWindow(windowScene: scene)
    let neutral = UIViewController()
    neutral.view.backgroundColor = .systemBackground
    cover.rootViewController = neutral
    cover.windowLevel = UIWindow.Level(rawValue: UIWindow.Level.alert.rawValue + 1)
    cover.isUserInteractionEnabled = false
    snapshotCover = cover
    cover.isHidden = false
  }

  func hideSnapshotCover() {
    snapshotCover?.isHidden = true
    snapshotCover = nil
  }
}
