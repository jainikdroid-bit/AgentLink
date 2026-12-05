# AgentLink artifact verification

For a production Android build, pass `-PagentlinkProductionRelease=true` to the Gradle release task. It refuses to configure without all signing inputs or when the isolated QA package is requested. Keep signing values in the authorized signing environment, not in command history. Then run the verifier against the exact files intended for release, before uploading. This is a read-only check, not a build, signing, install, or publication step. It requires Node.js, Java on PATH, Android SDK Build Tools (the directory with `aapt` and `lib/apksigner.jar`), and the 7-Zip CLI. Prefer the same Build Tools revision as the Android build.

Place the artifacts and `SHA256SUMS-<version>` in one directory. The manifest uses `<64 hex SHA256>  <filename>` with bare asset names:

- `AgentLink-<version>-arm64-v8a.apk` and `AgentLink-<version>-armeabi-v7a.apk`
- `AgentLink-<version>-x86_64.apk` and `AgentLink-<version>.apk` (include if uploading them)
- `AgentLink-Desktop-<version>-win-x64-setup.exe`
- `AgentLink-launcher-<launcher version>.cjs`

Use a reference APK from an independently trusted, published **production release**, not this candidate build. For [AgentLink v0.27.6](https://github.com/jainikdroid-bit/AgentLink/releases/tag/v0.27.6), the ARM64 production APK's digest in the [GitHub release metadata](https://api.github.com/repos/jainikdroid-bit/AgentLink/releases/tags/v0.27.6) is `838e9800b517be0b29ace4e86442b2b3b55123a3bffad91620be651fff60168d`. Download it independently and retain its trusted hash. The verifier never accesses a signing key.

PowerShell example (adjust candidate version, Android version code and paths):

```powershell
node scripts/verify-release-artifacts.mjs `
  --dir 'C:\release\candidate' --version 0.27.7 --version-code 95 --launcher-version 17 `
  --reference-apk 'C:\release\reference\AgentLink-0.27.6-arm64-v8a.apk' `
  --reference-sha256 838e9800b517be0b29ace4e86442b2b3b55123a3bffad91620be651fff60168d `
  --android-build-tools (Join-Path $env:ANDROID_HOME 'build-tools\36.0.0') `
  --seven-zip 'C:\Program Files\7-Zip\7z.exe'
```

The verifier checks SHA-256 per listed artifact. It verifies APK signatures using Android's [apksigner](https://developer.android.com/tools/apksigner), compares the complete signer certificate set with the pinned production APK, and checks package ID, release mode, version, and ABI. It checks NSIS archive integrity and the x64 payload entry, plus PE resource product identity/version. It syntax-checks the launcher bundle and verifies its static version declaration without executing it. In a dry run of the published release itself, use `--rehearsal` to allow a reference APK with the same version; do not use that flag for a new release. Intentional signing-key rotation must be reviewed separately.

Success is not proof of Authenticode, on-device install/upgrade, app runtime behavior, source-to-binary reproducibility, or GitHub publication. A checksum manifest checks the bytes against supplied expectations; its provenance still matters. After release, compare downloaded asset digests to the independently preserved pre-upload hashes.

Tests: `node --test scripts/verify-release-artifacts.test.mjs`.

## Copy to a physical Android device after release

Use the exact published split APK and pre-upload hash for the chosen device. Confirm `adb devices -l` shows the authorized physical serial, not an emulator. Then use:

```text
node scripts/copy-release-apk.mjs <adb-path> <physical-serial> <published-APK> <release-SHA256> <Android-build-tools> <trusted-0.27.6-arm64-APK>
```

The helper verifies the expected signature, application ID, release mode, version, architecture and hash, checks the physical device's ABI, then verifies the copied bytes in `Download`. It does not install the application or overwrite a different file of the same name. A deliberately new Android package identity or signing lineage must be reviewed before changing the trusted release reference.
