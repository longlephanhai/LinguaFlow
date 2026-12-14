# DEPLOYMENT.md — LinguaFlow

> Deployment topology, Infrastructure as Code (Terraform), and CI/CD runbook for LinguaFlow (`backend/`, `frontend/`, `extension/`).

## 1. Deployment Topology

| Component | Platform / Target | Artifact / Build | Managed By |
|---|---|---|---|
| **Backend API** (`backend/`) | **Render** (`render_web_service`) | Docker image (`linux/amd64`) on **public GHCR** | **Terraform** (`render-oss/render`) + GitHub Actions |
| **Frontend Web / PWA** (`frontend/`) | **Vercel** | Static Vite SPA build (`dist/`) | Vercel Git integration / CLI |
| **Database** | **MongoDB Atlas** | Existing managed cluster (`MONGODB_URI`) | MongoDB Atlas (pre-provisioned) |
| **Chrome Extension** (`extension/`) | Chrome Web Store / Unpacked `.zip` | Vite MV3 bundle (`dist/`) | GitHub Actions build artifact |
| **Container Registry** | **GitHub Container Registry (GHCR)** | `ghcr.io/longlephanhai/linguaflow-backend` (**public**) | GitHub Actions (`GITHUB_TOKEN`) |

```mermaid
flowchart LR
    Dev["Developer (dev -> main)"] --> GHA["GitHub Actions CI/CD"]
    GHA -->|"CI: lint, unit, e2e, build"| GHA
    GHA -->|"Push linux/amd64 image"| GHCR["GHCR (Public)"]
    Dev -->|"Local Terraform apply (infra/)"| Render["Render Web Service"]
    GHA -->|"POST Deploy Hook (?imgURL=:sha)"| Render
    GHCR -->|"Pull image"| Render
    Vercel["Vercel (Frontend SPA + PWA)"] -->|"HTTPS REST + Bearer JWT"| Render
    Ext["Chrome Extension (MV3)"] -->|"HTTPS REST + Bearer JWT"| Render
    Render -->|"TLS (MONGODB_URI)"| Atlas[("MongoDB Atlas")]
    Render -->|"AiModule"| Gemini[("Google Gemini API")]
```

---

## 2. Infrastructure as Code (`infra/` — Terraform for Render)

Terraform manages **only Render infrastructure** using the official `render-oss/render` provider. MongoDB Atlas is already provisioned, and Vercel is deployed independently.

### Scope & Design Decisions
- **Provider:** `render-oss/render` (`~> 1.9.0`).
- **Public GHCR Image:** Because `ghcr.io/longlephanhai/linguaflow-backend` is public, **no `render_registry_credential` resource or PAT is required**.
- **State Management:** Terraform runs **locally** from the maintainer's workstation (local `terraform.tfstate`, git-ignored, no HCP Terraform account required), while GitHub Actions validates formatting and syntax on every change.
- **Image Tagging Strategy:** Terraform configures the baseline `render_web_service` (`runtime_source.image`), while application rollouts are triggered by GitHub Actions using Render's **Deploy Hook** with the immutable commit SHA (`&imgURL=...%3A<sha>`). This prevents app commits from causing unnecessary Terraform state drift while ensuring Render pulls the newly pushed image (Render does not auto-redeploy when overwriting `:latest`).

### `infra/` Layout
```text
infra/
├── main.tf                   # render_web_service resource + image source + env_vars + ignore_changes(tag)
├── providers.tf              # render provider block
├── variables.tf              # service_name, plan, region, ghcr_image_url, secrets, cors_origin
├── outputs.tf                # service id, service url
├── versions.tf               # Terraform >= 1.6.0, render-oss/render ~> 1.9.0
└── terraform.tfvars.example  # Sample variable values for local runs
```

### Render Service Requirements
- **Architecture:** Container image MUST be built for `linux/amd64`.
- **Port Binding:** Render injects `PORT` (typically `10000`) at runtime; NestJS reads `process.env.PORT ?? 3000`.
- **Health Check:** Configure `health_check_path` (e.g., `/health`) on a `@SkipThrottle()` endpoint.
- **Free Plan Caveats:** `plan = "free"` spins down after 15 minutes of inactivity (~30–60s cold start) and provides 0.1 CPU / 512 MB RAM with 750 workspace hours/month.

---

## 3. GitHub Actions CI/CD (`.github/workflows/`)

### 3.1 Continuous Integration (`ci.yml`)
Triggered on Pull Requests and pushes to `dev` and `main`.

- **Backend (`backend/`):**
  - `npm ci`
  - `npm run lint` (`oxlint`)
  - `npm test` (Vitest unit tests)
  - `npm run test:e2e` (Vitest + Supertest against a `mongo:7` service container with CI env vars: `MONGODB_URI`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `GEMINI_API_KEY`)
  - `npm run build`
- **Frontend (`frontend/`):**
  - `npm ci`
  - `npm run lint` (`oxlint`)
  - `npm run test:run` (Vitest + React Testing Library)
  - `npm run build`
- **Extension (`extension/`):**
  - `npm ci`
  - `npm test` (Vitest with mocked Chrome APIs)
  - `npm run build`
  - Package `extension/dist/` as `linguaflow-extension-ci.zip` workflow artifact for testing/distribution.

### 3.2 Backend Container Build, Render Deploy & Extension Packaging (`deploy.yml`)
Triggered on push to `main` (when `backend/**`, `extension/**`, or `.github/workflows/deploy.yml` changes) or `workflow_dispatch`.

- **`deploy-backend` job:**
  1. Authenticate to GHCR (`ghcr.io`) using `GITHUB_TOKEN` (`packages: write`).
  2. Build multi-stage Docker image from `backend/Dockerfile` targeting `linux/amd64`.
  3. Push tags `ghcr.io/longlephanhai/linguaflow-backend:${{ github.sha }}` and `:latest`.
  4. Trigger Render Deploy Hook (`RENDER_DEPLOY_HOOK_URL`) with URL-encoded `imgURL` pointing to the commit SHA tag so Render rolls out the exact build.
- **`package-extension` job:**
  1. Build `extension/` with `VITE_API_URL` (`vars.PROD_API_URL`) and `VITE_WEB_APP_URL` (`vars.PROD_WEB_APP_URL`).
  2. Package `extension/dist/` as `linguaflow-extension-prod.zip` workflow artifact (30-day retention).

### 3.3 Terraform Pipeline (`terraform.yml`)
Triggered when `infra/**` or `.github/workflows/terraform.yml` changes (and via `workflow_dispatch`).

- **Format & Validate (`validate` job):** Runs `terraform fmt -check -recursive`, `terraform init -backend=false`, and `terraform validate` to ensure IaC syntax and formatting stay clean. Actual `terraform plan`/`apply` runs locally from the maintainer's machine.

---

## 4. Application Production Readiness Checklist

Before enabling automated production deploys:

1. **Backend CORS (`backend/src/main.ts`):**
   - Restrict `enableCors` via `CORS_ORIGIN` (comma-separated allowlist containing the Vercel production URL and `chrome-extension://<extension-id>`), rather than open wildcard CORS.
2. **Health Check (`backend/src/app.controller.ts`):**
   - Expose an unthrottled `GET /health` endpoint (`@SkipThrottle()`) for Render's health probe.
3. **Backend Container (`backend/Dockerfile`):**
   - Multi-stage Node 24 build producing `dist/main.js`, running as non-root `node` user.
4. **Frontend SPA Routing (`frontend/vercel.json`):**
   - Rewrite `/(.*)` to `/index.html` so direct loads or page refreshes on `/dashboard`, `/vocabulary`, `/video`, etc. do not return `404` on Vercel.
   - Verify PWA Service Worker (`frontend/public/sw.js`) bypasses external API origins when `VITE_API_URL` points to Render.
5. **Extension Production URLs (`extension/`):**
   - Parameterize `API_BASE_URL` in `extension/src/background.ts` (`VITE_API_URL`) and the Web App URL in `extension/src/popup.ts` (`VITE_WEB_APP_URL`).
   - Inject the production API origin into `dist/manifest.json` `host_permissions` during production builds.
6. **MongoDB Atlas Network Access:**
   - Since Render outbound IPs are dynamic on lower plans, ensure Atlas Network Access permits connections from Render (e.g., `0.0.0.0/0` paired with strong DB credentials and TLS).

---

## 5. Environment Variables & Secrets Matrix

### Render (Backend Runtime)
| Variable | Required | Description |
|---|---|---|
| `PORT` | Yes | Injected by Render (e.g., `10000`) |
| `NODE_ENV` | Yes | `production` |
| `MONGODB_URI` | Yes | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | Strong random secret (no fallback in code) |
| `JWT_REFRESH_SECRET` | Yes | Distinct strong random secret |
| `JWT_EXPIRATION` | No | Default `15m` |
| `JWT_REFRESH_EXPIRATION` | No | Default `7d` |
| `GEMINI_API_KEY` | Yes | Google Gemini API key |
| `CORS_ORIGIN` | Yes | Comma-separated allowed origins (Vercel URL, Extension ID) |
| `THROTTLE_TTL_MS` / `THROTTLE_*_LIMIT` | No | Override per-user AI rate limits |

### Vercel (Frontend Build)
| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | Yes | Public HTTPS URL of the Render backend (no trailing slash) |

### GitHub Actions Repository Secrets & Variables
| Name | Kind | Used By | Purpose |
|---|---|---|---|
| `RENDER_DEPLOY_HOOK_URL` | Secret | `deploy.yml` | Base Render Deploy Hook URL (`https://api.render.com/deploy/srv-...?key=...`) |
| `PROD_API_URL` | Variable | `deploy.yml` | Production Render URL injected into Extension `VITE_API_URL` |
| `PROD_WEB_APP_URL` | Variable | `deploy.yml` | Production Vercel URL injected into Extension `VITE_WEB_APP_URL` |

### Local Terraform Variables (`infra/terraform.tfvars`, git-ignored)
| Variable | Purpose |
|---|---|
| `mongodb_uri` | MongoDB Atlas connection string |
| `gemini_api_key` | Google Gemini API key |
| `jwt_secret` | Production JWT access secret |
| `jwt_refresh_secret` | Production JWT refresh secret |
| `cors_origin` | Allowed origins (Vercel URL + `chrome-extension://*`) |
| `region` / `plan` | Render region (default `singapore`) and plan (default `free`) |
