# FileShare Vault

Solo vault for **files**, **links**, and **credentials** with folders and public/private sharing.

Production: https://files.zaforiqbal.tech

## Stack

- **web** — Next.js static export, served as Cloudflare Workers static assets
- **worker** — Cloudflare Worker (Hono) serving `/api/*`
- **D1** — database (`worker/migrations`)
- **R2** — uploaded files

## Features

- **Public library** (`/`) — browse public files/folders/links with no login
- **Private vault** (`/vault`) — manage everything after sign-in
- Single owner account: registration closes after the first account is created
- Nested folders
- Upload files (up to 50 MB), preview them in the browser, save links, store credentials
- Credentials encrypted at rest (AES-256-GCM)
- Private by default; mark a folder or item public to list it and share a link

## Local development

```bash
npm install
npm --prefix web install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run preview
```

Open http://localhost:8787

For frontend hot reload, run `npm run dev` and, in a second terminal, `npm run dev:web`, then open http://localhost:3000.

## Deploy to Cloudflare

To enable read-only Google Drive browsing, follow the [Google Drive setup guide](docs/google-drive.md).

See the [deployment guide](docs/deployment.md) for local preview, production updates, and verification.

First-time setup:

```bash
npx wrangler login
npm run setup:cloudflare   # creates D1, R2 and any missing secrets
```

R2 must be enabled on the Cloudflare account.

Deploy:

```bash
npm run deploy
```

After the first deploy, open `/register` right away and create your owner account.

Do not replace `ENCRYPTION_KEY` after storing credentials. Changing it makes them unreadable.

## Share URLs

- Folder: `/share/folder/<token>`
- Item: `/share/item/<token>`

## Legacy

`api/`, `deploy/`, and the Docker Compose files are the previous VPS setup and are no longer used.
