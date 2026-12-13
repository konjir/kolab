import XCTest

/// Drives Safari and the Home Screen in the simulator: opens a URL, adds it to the Home Screen as a
/// web app, and opens it from its icon. Steps are chosen by the RIG_STEP environment variable
/// (passed as TEST_RUNNER_RIG_STEP to xcodebuild): dump, open, install, launch.
final class RigUITests: XCTestCase {
  let env = ProcessInfo.processInfo.environment
  lazy var url = URL(string: env["RIG_URL"] ?? "https://konnect.localtest.me:8443/")!
  lazy var label = env["RIG_LABEL"] ?? "rig8"

  func dump(_ app: XCUIApplication, _ name: String) {
    let a = XCTAttachment(string: app.debugDescription); a.name = name; a.lifetime = .keepAlways; add(a)
    print("=== DUMP \(name) ===\n\(app.debugDescription)\n=== END \(name) ===")
  }

  func tapFirst(_ app: XCUIApplication, _ labels: [String], timeout: TimeInterval = 5) -> Bool {
    let deadline = Date().addingTimeInterval(timeout)
    while Date() < deadline {
      for l in labels {
        for q in [app.buttons[l].firstMatch, app.links[l].firstMatch, app.cells[l].firstMatch, app.staticTexts[l].firstMatch, app.otherElements[l].firstMatch] where q.exists && q.isHittable {
          q.tap(); print("tapped \(l)"); return true
        }
      }
      // Something there but under the toolbar: scroll it up.
      if labels.contains(where: { app.buttons[$0].firstMatch.exists || app.links[$0].firstMatch.exists }) { app.swipeUp(); sleep(1) }
      usleep(300_000)
    }
    return false
  }

  func testStep() throws {
    let step = env["RIG_STEP"] ?? "dump"
    let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    switch step {
    case "open":
      safari.open(url); sleep(UInt32(env["RIG_WAIT"] ?? "8") ?? 8); dump(safari, "safari")
    case "install":
      dump(safari, "safari-before")
      if !tapFirst(safari, ["Share"], timeout: 2) {
        XCTAssertTrue(tapFirst(safari, ["Page Menu", "More", "Tab Options", "Page menu", "Options"]), "no page menu")
        sleep(1); dump(safari, "menu")
        if !tapFirst(safari, ["Share"]) { _ = tapFirst(safari, ["More"]); sleep(1); dump(safari, "more"); _ = tapFirst(safari, ["Share"]) }
      }
      sleep(2); dump(safari, "share")
      if !tapFirst(safari, ["Add to Home Screen"], timeout: 3) {
        safari.swipeUp(); sleep(1); dump(safari, "share-scrolled")
        XCTAssertTrue(tapFirst(safari, ["Add to Home Screen"]), "no Add to Home Screen")
      }
      sleep(2); dump(safari, "add")
      XCTAssertTrue(tapFirst(safari, ["Add"]), "no Add")
      sleep(2); dump(springboard, "home")
    case "launch":
      XCUIDevice.shared.press(.home); sleep(1)
      let icon = springboard.icons[label]
      _ = icon.waitForExistence(timeout: 5); if !icon.isHittable { springboard.swipeLeft(); sleep(2) }
      dump(springboard, "home")
      icon.tap()
      sleep(UInt32(env["RIG_WAIT"] ?? "12") ?? 12)
      let apps = XCUIApplication(bundleIdentifier: env["RIG_WEBAPP"] ?? "com.apple.webapp")
      dump(apps, "webapp")
    case "tapat":
      // A tap at a point of the screen, in points, whatever app is in front.
      let x = Double(env["RIG_X"] ?? "0")!, y = Double(env["RIG_Y"] ?? "0")!
      springboard.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0)).withOffset(CGVector(dx: x, dy: y)).tap()
      sleep(UInt32(env["RIG_WAIT"] ?? "2") ?? 2)
      dump(safari, "safari"); dump(springboard, "springboard")
    case "tapweb":
      // Taps a button by its label in whatever is in front (the web app), then waits.
      let front = XCUIApplication(bundleIdentifier: env["RIG_APP"] ?? "com.apple.webapp")
      dump(front, "front")
      XCTAssertTrue(tapFirst(front, (env["RIG_TAP"] ?? "whoami").components(separatedBy: "|"), timeout: 15), "no button")
      sleep(UInt32(env["RIG_WAIT"] ?? "10") ?? 10); dump(front, "after")
    default:
      dump(safari, "safari"); dump(springboard, "springboard")
    }
  }
}
