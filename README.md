# AERO-CAD iOS / iPadOS App

Native SwiftUI + WKWebView wrapper for the AERO-CAD glTF / GLB / ZIP 3D Inspector & Optimizer.

## Features Included
- **Bundled Web App (`AeroCAD/Resources/index.html`)**: Served over an HTTPS base URL so Three.js ES module `importmap` imports work cleanly inside `WKWebView`.
- **Native Export Bridge**: Intercepts `.glb`, `.gltf`, and `.zip` Blob exports and opens the native iOS Share / **Save to Files** sheet (with iPadOS popover anchoring).
- **Gemini Model Editor**: Sends six rendered views and scene metadata to a configured backend; reviews validated transform/material edits before applying them to a cloned scene. Use a backend-configured key or enter a session-only key in API Settings.
- **Files App Integration**: Registers `.glb`, `.gltf`, and `.zip` document types so tapping a 3D model in the iOS Files app or AirDrop opens it straight into AERO-CAD.
- **Custom App Icon & Dark Launch Screen**: Includes a 1024x1024 icon and `#0b0f17` launch color matching the app UI.

## Option 1: Build `.ipa` in the Cloud via GitHub Actions (No Mac Required)
1. Push the unzipped contents of this archive to a GitHub repository.
2. Open the **Actions** tab and run **Build AERO-CAD iOS (.ipa)** (or push to `main`).
3. Download the `AeroCAD-iOS-IPA` artifact containing `AeroCAD-unsigned.ipa`.
4. Install it on your iPhone or iPad using **AltStore**, **SideStore**, **Sideloadly**, or sign it with your Apple Developer certificate.

## Web Version (GitHub Pages)
The public repository publishes the web app at
`https://felixhirja.github.io/AeroCAD-iOS/` using GitHub Pages.
In **Settings → Pages**, set **Source** to **GitHub Actions**. No personal
access token or deploy key is required.

Changes to `AeroCAD/Resources/index.html` or the deployment workflow on the
default branch trigger a deployment. You can also run **Deploy AERO-CAD Web**
from the **Actions** tab, selecting the default branch.

## Option 2: Build Locally in Xcode (macOS)
1. Install XcodeGen (`brew install xcodegen`).
2. Run:
   ```bash
   cd AeroCAD
   xcodegen generate
   open AeroCAD.xcodeproj
   ```
3. Select your Apple Development Team under **Signing & Capabilities** and run on your iPhone or iPad.

## Gemini Model Editing

The editor supports named-node position, rotation, and scale changes plus PBR material color, roughness, and metalness. It does not rewrite mesh topology or generate new geometry. Gemini returns a constrained edit plan; AeroCAD applies it to a cloned scene, lets you inspect the result and undo it, and exports the resulting model through the existing GLB export.

The app has no built-in Gemini API key or default backend. Deploy the service
described in [backend/README.md](backend/README.md), then enter its URL in the
**Optimizer** tab's **API Settings**. Optionally enter a Gemini API key for the
current page session; it is sent to that backend, so use only a backend you
trust. Describe the edit and review the plan before applying it.
The prompt, six rendered JPEG views, and scene metadata are sent to the
configured backend; the original GLB is not uploaded. The service is publicly
callable unless protected separately; see the backend README for cost and
security guidance.
