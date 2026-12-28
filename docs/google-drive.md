# Connect Google Drive

FileShare supports one Google account per signed-in vault owner. The Drives page reads file and folder metadata and opens originals in Google. Drive files are never uploaded to R2 or listed in the public library. Pinned folders are bookmarks, not a permission boundary. The requested scope covers metadata across the connected account.

## Configure Google Cloud

1. Open the [Google Cloud console](https://console.cloud.google.com/) and select or create a project. Enable the [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
2. In Google Auth Platform, configure Branding and Audience. For a personal Gmail account, choose External and add your Google email as a test user while in Testing. For a managed organization, check its Google Workspace policies.
3. Under Data Access, add only `https://www.googleapis.com/auth/drive.metadata.readonly`. This is a [restricted scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth). Check Google's verification requirements before opening the app to other users.
4. Under Clients, create a Web application OAuth client. Add the exact authorized redirect URIs below for the environments you use. Do not append a slash.

| Environment | Redirect URI |
| --- | --- |
| Production | `https://files.zaforiqbal.tech/drives` |
| Local preview | `http://localhost:8787/drives` |
| Frontend hot reload | `http://localhost:3000/drives` |

5. Save the client ID and client secret securely. Use a dedicated OAuth client for FileShare. Keep credentials out of Git and never use a NEXT_PUBLIC variable for a secret.

## Configure the existing production Worker

From the repository root, run each command and enter the corresponding value at the prompt. For the third prompt use the production redirect URI above. These commands change the live Worker configuration.

```powershell
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REDIRECT_URI
npm run deploy
```

The deployment applies `worker/migrations/0002_drive.sql` to D1 before publishing the Worker. Keep the existing JWT_SECRET and ENCRYPTION_KEY. The Worker encrypts the Google access and refresh tokens using the existing encryption key. D1 also stores the connected email and pinned folder names, IDs and resource keys.

## Test locally first

Follow [local preview setup](deployment.md#preview-locally-optional) to create an untracked `.dev.vars` with working local vault secrets. Add the following settings with your own client values.

```dotenv
GOOGLE_CLIENT_ID=your-client-id
GOOGLE_CLIENT_SECRET=your-client-secret
GOOGLE_REDIRECT_URI=http://localhost:8787/drives
```

```powershell
npm run db:migrate:local
npm run preview
```

Use the exact localhost host and port above. For hot reload change the redirect URI to port 3000 and restart the Worker. Keep frontend API calls on the same origin through the default /api proxy.

## Verify the connection

1. Sign in to FileShare, choose Drives, then Connect Google Drive. Complete Google's consent screen in the same tab. The authorization request expires after ten minutes.
2. Open My Drive and Shared with me. Paste a folder link accessible to the connected account, open a subfolder and pin it. Reload the page to check the pin persists.
3. Submit a name search with Enter or the search button. Google searches the current view using name prefix matching. Clear the field to reset. Filter files or folders, change sorting and use Load more for additional pages.
4. Select a file to open Google's viewer in a new tab. The browser must also have access to that file. Shared drive folders can be opened by link. This version does not enumerate all organization drives or follow folder shortcuts inside FileShare.
5. Disconnect removes the stored connection and pins and requests Google token revocation. It does not delete Google files. If revocation fails, remove access through [Google Account connections](https://myaccount.google.com/connections).

## Troubleshooting

- For redirect_uri_mismatch, check the protocol, hostname, port and path in the OAuth client and Worker settings.
- For an expired connection, use Reconnect with the same Google account. External apps in Testing typically receive [refresh tokens lasting seven days](https://developers.google.com/identity/protocols/oauth2#expiration) for this scope.
- To switch accounts, disconnect first. Switching removes existing pins.
- For a permission error, check that the connected Google account can open the original link and that the Drive API is enabled. Keep the resourcekey parameter when copying a link.
- To run the offline integration test with Node 24, run `npx tsx --test tests/drive.test.ts`. It uses in-memory SQLite and simulated Google responses.

See Google's [web server OAuth guide](https://developers.google.com/identity/protocols/oauth2/web-server) for details on authorization and offline access.
