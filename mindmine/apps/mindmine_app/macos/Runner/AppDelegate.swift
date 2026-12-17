import Cocoa
import FlutterMacOS

@main
class AppDelegate: FlutterAppDelegate {
  // Launched by a test tool with MINDMINE_BACKGROUND set, the app leaves the
  // focus to whatever the user was doing: its window opens behind theirs.
  override func applicationDidFinishLaunching(_ notification: Notification) {
    super.applicationDidFinishLaunching(notification)
    #if DEBUG
    if ProcessInfo.processInfo.environment["MINDMINE_BACKGROUND"] != nil {
      NSApp.deactivate()
    }
    #endif
  }

  override func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  override func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool {
    return true
  }
}
