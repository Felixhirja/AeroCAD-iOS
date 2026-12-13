# Gemini edit service

This service implements the AERO-CAD Gemini Model Editor. It requires Node.js
22 or later, a Gemini API key, and access to `gemini-2.5-flash`.

## Deploy to Cloud Run

Run these commands from the `backend` directory in an authenticated Google
Cloud shell. Replace the project ID and region; the project must have billing
enabled. The service and secret account creation commands assume new names.

```bash
export PROJECT_ID="YOUR_PROJECT_ID"
export REGION="us-central1"
gcloud config set project "$PROJECT_ID"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com iam.googleapis.com

gcloud secrets create gemini-api-key --replication-policy=automatic
read -r -s -p "Gemini API key: " GEMINI_API_KEY
echo
printf '%s' "$GEMINI_API_KEY" | gcloud secrets versions add gemini-api-key --data-file=-
unset GEMINI_API_KEY

gcloud iam service-accounts create aerocad-gemini --display-name="AERO-CAD Gemini service"
gcloud secrets add-iam-policy-binding gemini-api-key \
  --member="serviceAccount:aerocad-gemini@$PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/secretmanager.secretAccessor"

gcloud run deploy aerocad-gemini \
  --source . \
  --region "$REGION" \
  --service-account "aerocad-gemini@$PROJECT_ID.iam.gserviceaccount.com" \
  --set-secrets "GEMINI_API_KEY=gemini-api-key:latest" \
  --allow-unauthenticated \
  --port 8080 \
  --memory 1Gi \
  --timeout 110 \
  --concurrency 4 \
  --max-instances 2
```

If the secret or service account already exists, skip its creation command.
Grant the deployer the necessary Cloud Run, Cloud Build, Artifact Registry,
Secret Manager, and service-account permissions. After deployment, copy the
service URL from `gcloud run services describe aerocad-gemini --region "$REGION" --format='value(status.url)'`
into **Backend URL** in the app's **API Settings**. Do not append `/api/edit`;
the app adds it. The deployment uses a Secret Manager reference rather than
storing the default API key in the image, source code, or repository.

The app can instead send a user-supplied Gemini API key in the
`X-Gemini-Api-Key` request header. It takes precedence over the backend key for
that request only. The app keeps this key in the page until reload or close; it
does not save it with the backend URL. Only send a key to a backend you trust:
the backend and any intermediary terminating TLS can access it. Avoid logging
request headers. If all users supply their own keys, the service can run
without `GEMINI_API_KEY`; omit the secret creation, IAM binding, and
`--set-secrets` deployment steps above.

**Public access and cost:** the app does not send an access token, so the
service is publicly callable and accepts CORS from any origin. CORS is not
authentication. Anyone who discovers the URL can use the configured Gemini
key and incur charges. Set Google Cloud budget alerts and Gemini quotas; for
production, add an external protection layer such as a load balancer with
Cloud Armor rate limits. The instance/concurrency limits above are not an
authentication or per-user billing control.

For local development, optionally set `GEMINI_API_KEY` in your environment,
then run `npm ci` and `npm start` in `backend`. The service listens on `PORT`
(8080 by default). The app accepts `http://localhost:8080` for local use.

## Frontend contract

`POST /api/edit` accepts JSON of up to 25 MiB:

- `prompt`: the edit description.
- `modelSummary`: scene, optimizer, bounds, animation, mesh, material, and
  texture metadata. `nodes` contains up to 500 objects with unique paths,
  names, transforms, material IDs, and `animationProtected` flags;
  `materials` contains up to 200 objects with IDs and current PBR properties.
- `views`: exactly six objects named `perspective`, `front`, `back`, `left`,
  `right`, and `top`. Each has `mimeType: "image/jpeg"`, raw base64 JPEG
  `data` without a data-URL prefix, and a three-number `cameraDirection`.

The service sends the scene metadata and each labeled image as multimodal
parts to Gemini. Requests exceeding the inline-image limit use the Gemini Files
API and attempt to delete the uploaded views afterward; if cleanup fails,
Google retains them temporarily under its Files API retention policy. The
service returns `{ "plan": { "summary": "...", "operations": [] } }`.
Each operation is either a `transform` targeting an exact node path with
absolute local `position`, `rotationDegrees`, and/or `scale` vectors, or a
`material` operation targeting an exact material ID with `color` (`#RRGGBB`),
`roughness`, and/or `metalness`. It rejects invalid, unknown, or protected
targets and unsafe values before returning a plan. This also blocks transforms
of ancestors of protected nodes and edits to materials used by protected nodes.
The app handles review, application to a cloned scene, and undo.

The separate **Export manual Gemini context ZIP** action does not call this
service. It produces `views/{perspective,front,back,left,right,top}.jpg`,
`review.json` (summary, coordinate convention, and view directions), and
`gemini-review-prompt.txt`; it is a manual review pack, not an edit request.

Run the backend checks with `npm test` and the shared validation checks with
`npm test --prefix gemini-edit`.
