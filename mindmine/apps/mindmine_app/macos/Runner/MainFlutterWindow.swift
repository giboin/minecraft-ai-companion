import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  override func awakeFromNib() {
    let flutterViewController = FlutterViewController()
    let windowFrame = self.frame
    self.contentViewController = flutterViewController
    self.setFrame(windowFrame, display: true)
    self.titlebarAppearsTransparent = true
    self.titleVisibility = .hidden
    self.styleMask.insert(.fullSizeContentView)

    RegisterGeneratedPlugins(registry: flutterViewController)

    super.awakeFromNib()
  }

  // The Flutter view covers the title bar and takes its clicks: the window
  // does the double click action of the system itself.
  override func sendEvent(_ event: NSEvent) {
    let titleBarHeight = frame.height - contentLayoutRect.maxY
    let isInTitleBar = event.locationInWindow.y >= frame.height - titleBarHeight
    if event.type == .leftMouseUp && event.clickCount == 2 && isInTitleBar {
      switch UserDefaults.standard.string(forKey: "AppleActionOnDoubleClick") {
      case "Minimize": miniaturize(nil)
      case "None": break
      default: zoom(nil)
      }
    }
    super.sendEvent(event)
  }
}
