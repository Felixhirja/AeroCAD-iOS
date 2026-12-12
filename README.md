# AERO-CAD iOS / iPadOS App

Native SwiftUI + WKWebView wrapper for the AERO-CAD glTF / GLB / ZIP 3D Inspector & Optimizer.

## Features Included
- **Bundled Web App (`AeroCAD/Resources/index.html`)**: Served over an HTTPS base URL so Three.js ES module `importmap` imports work cleanly inside `WKWebView`.
- **Native Export Bridge**: Intercepts `.glb`, `.gltf`, and `.zip` Blob exports and opens the native iOS Share / **Save to Files** sheet (with iPadOS popover anchoring).
- **Gemini Model Editor**: Sends six rendered views and scene metadata to a configured backend; reviews validated transform/material edits before applying them to a cloned scene. The Gemini API key stays on the backend.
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

## Gemini Model Editing

The editor supports named-node position, rotation, and scale changes plus PBR material color, roughness, and metalness. It does not rewrite mesh topology or generate new geometry. Gemini returns a constrained edit plan; AeroCAD applies it to a cloned scene, lets you inspect the result and undo it, and exports the resulting model through the existing GLB export.

The app does not contain a Gemini API key or default backend. For local backend development, copy `backend/gemini-edit/.env.example` to `backend/gemini-edit/.env` and add your Gemini API key there. `.env` is ignored by Git; do not commit it. Start the backend with `npm start --prefix backend/gemini-edit`. The backend still requires `AERO_CAD_ACCESS_TOKEN` and `ALLOWED_ORIGINS` in its environment.

To enable editing in the hosted app:
1. Deploy `backend/gemini-edit` to Cloud Run. Create Secret Manager secrets for `GEMINI_API_KEY` and a random `AERO_CAD_ACCESS_TOKEN` (at least 32 characters). The token is an access control for your service, not the Gemini key.
2. Set `ALLOWED_ORIGINS` to the exact origins you use, typically `https://felixhirja.github.io` and `https://aerocad.local`.
3. Deploy the service with those environment settings and secrets:
   ```bash
   gcloud run deploy aerocad-gemini-edit \
     --source backend/gemini-edit \
     --region YOUR_REGION \
     --allow-unauthenticated \
     --set-secrets=GEMINI_API_KEY=gemini-api-key:latest,AERO_CAD_ACCESS_TOKEN=aerocad-access-token:latest \
     --set-env-vars="ALLOWED_ORIGINS=https://felixhirja.github.io\,https://aerocad.local"
   ```
4. In AERO-CAD’s **Optimizer** tab, enter the Cloud Run URL and the same access token, describe the desired changes, then review and apply Gemini’s edit plan.

The edit prompt, six rendered JPEG views, and scene metadata are sent to the configured backend; the original GLB is not uploaded. The backend requires HTTPS outside localhost, validates edit targets and value ranges, and rate-limits requests. The access token is kept in the current page session and is not saved by the app. Run backend checks with `npm test --prefix backend/gemini-edit`.
