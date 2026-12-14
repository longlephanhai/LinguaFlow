# LinguaFlow Infrastructure (Terraform — Render + Public GHCR)

Terraform manages the **Render Web Service** (`linguaflow-api`) running the backend container image published to **GitHub Container Registry (GHCR)** (`ghcr.io/longlephanhai/linguaflow-backend`).

- **Execution Model:** Run `terraform plan` / `terraform apply` **locally** from your workstation (`terraform.tfstate` stays local and git-ignored — no HCP Terraform account required).
- **CI Validation:** GitHub Actions (`.github/workflows/terraform.yml`) automatically runs `terraform fmt -check` and `terraform validate` on PRs and pushes.
- **App Rollouts:** GitHub Actions (`.github/workflows/deploy.yml`) builds and pushes Docker images to public GHCR on `main`, then triggers Render's **Deploy Hook**.
- **Frontend:** Deployed directly on Vercel (`frontend/vercel.json` handles SPA rewrites).
- **Database:** Existing MongoDB Atlas cluster (`MONGODB_URI`).

---

## 1. Prerequisites

1. **Render:**
   - Create a Render API Key (`Account Settings → API Keys`) → `RENDER_API_KEY`.
   - Find your Render Owner ID (`usr-...` or `tea-...`, e.g., via `curl -s -H "Authorization: Bearer $RENDER_API_KEY" https://api.render.com/v1/owners`) → `RENDER_OWNER_ID`.
2. **Local `terraform.tfvars`:**
   - Copy `infra/terraform.tfvars.example` to `infra/terraform.tfvars` (git-ignored) and fill in `mongodb_uri`, `gemini_api_key`, `jwt_secret`, `jwt_refresh_secret`, and `cors_origin` (your Vercel URL + `chrome-extension://*`).

---

## 2. Apply Infrastructure Locally

```bash
export RENDER_API_KEY="rnd_..."
export RENDER_OWNER_ID="usr-..."

terraform -chdir=infra init
terraform -chdir=infra plan
terraform -chdir=infra apply
```

> **Note:** Keep a secure backup of `infra/terraform.tfstate` (it contains sensitive env values and is excluded from git).

---

## 3. GitHub Repository Secrets & Variables (for App CD)

Once `terraform apply` creates the Render service (`linguaflow-api`):

1. Ensure the GHCR package `ghcr.io/longlephanhai/linguaflow-backend` is set to **Public** after its first push (`GitHub Packages → Package settings → Change visibility → Public`).
2. Copy the **Deploy Hook URL** from Render Dashboard (`linguaflow-api → Settings → Deploy Hook`).
3. Configure in GitHub (`Settings → Secrets and variables → Actions`):

| Kind | Name | Value |
|---|---|---|
| **Secret** | `RENDER_DEPLOY_HOOK_URL` | `https://api.render.com/deploy/srv-...?key=...` |
| **Variable** | `PROD_API_URL` | `https://linguaflow-api.onrender.com` |
| **Variable** | `PROD_WEB_APP_URL` | `https://your-app.vercel.app` |
