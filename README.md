# AERO-CAD iOS / iPadOS App

Native SwiftUI + WKWebView wrapper for the AERO-CAD glTF / GLB / ZIP 3D Inspector & Optimizer.

## Features Included
- **Bundled Web App (`AeroCAD/Resources/index.html`)**: Served over an HTTPS base URL so Three.js ES module `importmap` imports work cleanly inside `WKWebView`.
- **Native Export Bridge**: Intercepts `.glb`, `.gltf`, and `.zip` Blob exports and opens the native iOS Share / **Save to Files** sheet (with iPadOS popover anchoring).
- **Gemini Review Pack**: Exports six JPEG model views, scene metrics, and a review prompt as a ZIP; extract it to provide the images and JSON context to Gemini. No API key or model upload is built into the app.
- **Files App Integration**: Registers `.glb`, `.gltf`, and `.zip` document types so tapping a 3D model in the iOS Files app or AirDrop opens it straight into AERO-CAD.
- **Custom App Icon & Dark Launch Screen**: Includes a 1024x1024 icon and `#0b0f17` launch color matching the app UI.

## Option 1: Build `.ipa` in the Cloud via GitHub Actions (No Mac Required)
1. Push the unzipped contents of this archive to a GitHub repository.
2. Open the **Actions** tab and run **Build AERO-CAD iOS (.ipa)** (or push to `main`).
3. Download the `AeroCAD-iOS-IPA` artifact containing `AeroCAD-unsigned.ipa`.
4. Install it on your iPhone or iPad using **AltStore**, **SideStore**, **Sideloadly**, or sign it with your Apple Developer certificate.

## Web Version (Public GitHub Pages Repository)
The private iOS repository publishes the web app to the public deploy-only repository
`Felixhirja/AeroCAD-iOS-Web`. The published HTML, including its JavaScript and CSS,
and its deployment history are public.

One-time setup:
1. Create the public `Felixhirja/AeroCAD-iOS-Web` repository.
2. Create a fine-grained GitHub personal access token limited to that public repository
   with **Contents: Read and write** permission.
3. In this private repository, open **Settings → Secrets and variables → Actions**
   and add the token as `DEPLOY_PAT`.
4. Push this workflow to the default branch (`main`), then run **Deploy AERO-CAD
   Web (Public Repository)** from the **Actions** tab if it hasn't run already.
   The workflow creates the `gh-pages` branch.
5. In the public repository, open **Settings → Pages**, set **Source** to
   **Deploy from a branch**, and select `gh-pages` / `(root)`.

The public site will be available at
`https://felixhirja.github.io/AeroCAD-iOS-Web/`.

Changes to `AeroCAD/Resources/index.html` on the default branch trigger a new
deployment. Manual runs must also select the default branch.

## Option 2: Build Locally in Xcode (macOS)
1. Install XcodeGen (`brew install xcodegen`).
2. Run:
   ```bash
   cd AeroCAD
   xcodegen generate
   open AeroCAD.xcodeproj
   ```
3. Select your Apple Development Team under **Signing & Capabilities** and run on your iPhone or iPad.
