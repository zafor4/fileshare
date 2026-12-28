# Deploy FileShare to Cloudflare

For the optional Drives page, configure [Google Drive OAuth](google-drive.md). Regular vault access works without Google credentials.

Use this guide to update the existing site at [files.zaforiqbal.tech](https://files.zaforiqbal.tech). For a new Cloudflare account, follow the [first-time setup](../README.md#deploy-to-cloudflare) first.

Run all commands in PowerShell from the repository root. On the current workstation, use

```powershell
cd C:\Users\CSE-TECH-04\Desktop\zafor\projects\fileshare
```

For a fresh checkout or after dependency changes, install both sets of dependencies.

```powershell
npm ci
npm --prefix web ci
```

## Preview locally (optional)

For the first local preview, create the local configuration and apply local migrations.

```powershell
if (!(Test-Path .dev.vars)) { Copy-Item .dev.vars.example .dev.vars }
npm run db:migrate:local
```

Run the production build with the local Worker.

```powershell
npm run preview
```

Open [localhost on port 8787](http://localhost:8787). Local data may differ from production. Press Ctrl+C to stop the preview.

## Publish to production

Check that Wrangler is signed in to the intended Cloudflare account.

```powershell
npx wrangler whoami
```

If signed out, run `npx wrangler login` and complete the browser sign-in.

Review any pending migrations in `worker/migrations/` before deploying. The deployment script checks Worker types, builds the frontend, **applies pending migrations to the production D1 database**, then publishes the Worker and static assets.

```powershell
npm run deploy
```

To build without publishing or applying migrations, run `npm run build`. The static files are written to `web/out/`.

## Verify the update

1. Confirm Wrangler reports a successful deployment.
2. Open [FileShare](https://files.zaforiqbal.tech) and press Ctrl+Shift+R if the old UI still appears.
3. Check library search, list and grid views, and mobile navigation. Sign in and confirm an existing vault folder opens.

If a step fails, review the first error before retrying. If publishing fails after migrations ran, those database changes may already be live.

Keep the existing `ENCRYPTION_KEY`. Replacing it makes previously stored credentials unreadable.
