# Ledger for Android

The preview APK bundles a phone layout for Ledger. Sign in with your existing account to use subscriptions, invoices, shared bills, reports, and account settings. Stripe Checkout opens in the phone’s browser. The Android preview requires Android 8.0 or newer and an internet connection to reach the live Ledger API.

To build on Windows, install the project’s npm dependencies and use a JDK and the Android SDK build tools. Run the following from the repository root with the paths from your SDK installation.

```powershell
./android/build-apk.ps1 -AndroidJar "<SDK>/platforms/android-35/android.jar" `
  -BuildTools "<SDK>/build-tools/35.0.0" -Jdk "<JDK>" `
  -OutputDirectory ".ledger-test-runtime/android-preview"
```

The script builds and verifies a signed preview APK. Keep the signing keystore private and reuse it to sign updates for existing preview installations.
