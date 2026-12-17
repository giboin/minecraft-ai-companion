import Cocoa
import FlutterMacOS

class MainFlutterWindow: NSWindow {
  #if DEBUG
  // A debug build is driven by test tools while it sits behind other
  // windows: without this, App Nap slows its frames and its timers down
  // until it comes to the front.
  private var awake: NSObjectProtocol?
  #endif

  override func awakeFromNib() {
    #if DEBUG
    awake = ProcessInfo.processInfo.beginActivity(
      options: [.userInitiated, .latencyCritical],
      reason: "A debug build driven by test tools in the background"
    )
    #endif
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
