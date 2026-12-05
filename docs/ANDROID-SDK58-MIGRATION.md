# Android SDK 58 migration trial

This is an isolated source trial, not a release branch or signed APK. Preserve the existing SDK 54 QA branch until the new APK passes native and device acceptance.

## Checked

- The pinned Expo 58.1.1 dependency set resolved with a strict peer check, no `--force`, and no duplicate React Native peers. The current lock audit reports zero high or critical findings. Verify the fresh audit at shipping time.
- Updated four router imports to use the public Expo Router exports. Completed the React Native 0.88 strict type migration for the affected view/input refs, list component props, fill styles, and WebView refs without disabling the checks.
- TypeScript, version parity, and 634 shared tests passed. These tests are not proof that a new APK builds or updates an installed package.

- The first native configure attempt reached Expo and then failed because the Android Gradle plugin requires Gradle 9.4.1. The trial pins the verified 9.4.1 distribution SHA from [Gradle](https://gradle.org/release-checksums/); SDK Build Tools 37.0.0 are available on the test PC. With the AGP 9 compatibility properties from the [Expo native template](https://github.com/expo/expo/blob/main/templates/expo-template-bare-minimum/android/gradle.properties) and the optimized default Proguard configuration, the isolated app Gradle task graph configures successfully. APK compilation and runtime acceptance remain open.

## Required before native or release approval

1. TypeScript 6 and React types now match Expo. The npm graph pins React/DOM/RSC at 19.3.1. Expo recommends the earlier React/DOM 19.3.0 patch, but strict npm cannot resolve it without the matching older RSC package, which is critically flagged. The candidate uses the [documented Expo check exclusion](https://docs.expo.dev/versions/latest/config/package-json/) for React and React DOM only. This is a deliberately tested patch difference, not a declaration of Expo support: never release until the native runtime, UI and upgrade checks pass. No forced npm resolution or native renderer patch is used. See also the [Expo SDK 58 guide](https://expo.dev/blog/how-to-upgrade-to-sdk-58) and [Router migration](https://docs.expo.dev/router/migrate/sdk-57-to-58/).
2. Compare the native project to the official upgrade template without overwriting hand-maintained Gradle signing, APK variants, Kotlin modules, embedded Termux provider, tailnet AAR, llama.cpp build, or app links. Check changes to Android Gradle/JDK, SDK/NDK, and R8 defaults.
3. Build the isolated Android variant and traverse first-run, pairing and deep links, app-resume/chat, project files, Sheets, terminal WebView, dictation and model download. Run the existing x86_64 emulator checks and confirm ARM64 real-device behavior, including the offline engine and permission controls.
4. Use the normal release signer unless a new Android package identity is explicitly approved. Build and verify the exact production files; never publish the QA APK.
