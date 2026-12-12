# AERO-CAD iOS / iPadOS App

Native SwiftUI + WKWebView wrapper for the AERO-CAD glTF / GLB / ZIP 3D Inspector & Optimizer.

## Features Included
- **Bundled Web App (`AeroCAD/Resources/index.html`)**: Served over an HTTPS base URL so Three.js ES module `importmap` imports work cleanly inside `WKWebView`.
- **Native Export Bridge**: Intercepts `.glb`, `.gltf`, and `.zip` Blob exports and opens the native iOS Share / **Save to Files** sheet (with iPadOS popover anchoring).
- **Files App Integration**: Registers `.glb`, `.gltf`, and `.zip` document types so tapping a 3D model in the iOS Files app or AirDrop opens it straight into AERO-CAD.
- **Custom App Icon & Dark Launch Screen**: Includes a 1024x1024 icon and `#0b0f17` launch color matching the app UI.

## Option 1: Build `.ipa` in the Cloud via GitHub Actions (No Mac Required)
1. Push the unzipped contents of this archive to a GitHub repository.
2. Open the **Actions** tab and run **Build AERO-CAD iOS (.ipa)** (or push to `main`).
3. Download the `AeroCAD-iOS-IPA` artifact containing `AeroCAD-unsigned.ipa`.
4. Install it on your iPhone or iPad using **AltStore**, **SideStore**, **Sideloadly**, or sign it with your Apple Developer certificate.

## Web Version (GitHub Pages)
The same web app bundled into the iOS wrapper is also deployed to GitHub Pages, so it runs in any modern browser:
1. In the repository settings, open **Settings → Pages** and set **Source** to **GitHub Actions** (one-time setup).
2. Push to `main` (or run the **Deploy AERO-CAD Web (GitHub Pages)** workflow from the **Actions** tab).
3. Open `https://<your-username>.github.io/AeroCAD-iOS/`.

The site is published straight from `AeroCAD/Resources/index.html`, so the web and iOS versions always stay in sync.

## Option 2: Build Locally in Xcode (macOS)
1. Install XcodeGen (`brew install xcodegen`).
2. Run:
   ```bash
   cd AeroCAD
   xcodegen generate
   open AeroCAD.xcodeproj
   ```
3. Select your Apple Development Team under **Signing & Capabilities** and run on your iPhone or iPad.
