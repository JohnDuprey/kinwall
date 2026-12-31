# The Kinwall apps

Kinwall for iPhone and iPad is on the App Store. The Apple Watch app comes with the iPhone app.

[![Download on the App Store](../assets/download-on-the-app-store.svg)](https://apps.apple.com/us/app/kinwall/id6825375031)

[Android: join the closed test](#android-closed-test). You can also use Kinwall in the browser and [add it to the Home Screen](put-it-on-the-wall.md#1-install-it-as-an-app-pwa),
which works on any phone without an app store.

## Android closed test

1. Join the [kinwall-testers group](https://groups.google.com/g/kinwall-testers).
2. [Become a tester](https://play.google.com/apps/testing/family.kinwall.app) with the same Google account.
3. Install [Kinwall from Google Play](https://play.google.com/store/apps/details?id=family.kinwall.app).

The Play page shows only after you opt in; if it says the app isn't found, wait a few minutes and try again.

## Signing in

The app opens your family's own Kinwall server; it doesn't hold any family data of its own.

1. Open the app and type your Kinwall address (the one you open in a browser, like
   `http://192.168.1.50:8080`). **Try the demo** opens the sample family instead, with nothing saved.
2. Sign in:
   * **On a parent's phone**: sign in with your passkey and approve **Full access**. Under
     **Whose device is this?**, pick yourself.
   * **On a kid's tablet or a wall screen**: tap **Set up with a code** and approve the code from a
     parent's phone, as in [Pair the display](put-it-on-the-wall.md#2-pair-the-display).

Widgets and the Watch use the phone's sign-in, so they show the same family. See [Widgets, Apple Watch and Siri](../using/widgets-watch-siri.md) for what each one shows and how to add it.

## Test builds

To try upcoming versions:

* **iPhone and iPad**: open the [Kinwall beta on TestFlight](https://testflight.apple.com/join/WhWaQB2G) on the device and follow its steps.
* **Android**: [join the closed test](#android-closed-test).

Test builds can change, expire or stop taking new testers.

## Building the app yourself

The app's source and build steps are in the [kinwall-mobile](https://github.com/JohnDuprey/kinwall-mobile)
repository. Only the official builds can use the [push gateway](../self-hosting/configuration.md#push-gateway).
How the app signs in (OAuth, its redirect address and consent screen) is in
[MCP server → Native apps](../integrations/mcp.md#native-apps).
