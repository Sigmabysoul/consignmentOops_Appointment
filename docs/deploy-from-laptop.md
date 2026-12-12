# Deploy from your laptop (the VPS doesn't build)

The VPS (2 CPU / 4 GB) should not run `npm ci` + `next build`: it pins the CPU at 100% and fills
the disk with build cache. Instead the laptop builds the Docker image, pushes it to GitHub's
registry (GHCR), and Dokploy only pulls and runs it.

Image: `ghcr.io/sigmabysoul/consignmentoops_appointment` (tags: `latest` and the git commit, e.g. `:a1b2c3d`).

## Easiest: GitHub builds it for you

Every push to `main` runs `.github/workflows/docker-image.yml` (GitHub → Actions): GitHub builds the
image on its own machines and pushes `ghcr.io/sigmabysoul/consignmentoops_appointment:latest` and `:<short commit>`.
Just `git push`: GitHub builds, then tells Dokploy to redeploy. For that, the repo needs one secret,
`DOKPLOY_WEBHOOK_URL` = Dokploy → the app → **Deployments** → Webhook URL
(GitHub → Settings → Secrets and variables → Actions, or `gh secret set DOKPLOY_WEBHOOK_URL`).
Without it, press **Deploy** in Dokploy after the green tick in Actions.

`./scripts/ship.sh` below does the same from the laptop, for when you want to deploy without pushing.

## Dokploy registry form (Settings → Registry)

- Registry Name: `GitHub` (anything)
- Username: `Sigmabysoul` (the GitHub username, not the email)
- Password: a GitHub token (classic) with only `read:packages`
- Image Prefix: leave empty
- Registry URL: `ghcr.io` (hostname only; the image name goes in the app, not here)

## One-time setup on the laptop

```bash
sudo pacman -S docker-buildx            # Docker 29 needs buildx to build
sudo systemctl enable --now docker
gh auth refresh -s write:packages       # let your GitHub login push images
gh auth token | docker login ghcr.io -u Sigmabysoul --password-stdin
```

## One-time setup in Dokploy

1. **Registry login** (the image is private): fill the registry form as shown above.
2. **Switch the app to the image**: open the app → General → Provider → **Docker**.
   Docker image `ghcr.io/sigmabysoul/consignmentoops_appointment:latest`, registry = the one from step 1. Save.
   Environment variables, domains, volumes and port stay as they are.
3. Push an image once (below), then press **Deploy**.
4. Free the disk once: Dokploy → Settings → Web Server → Space → clean the Docker builder
   and unused images (or on the VPS: `docker builder prune -af && docker image prune -af`).

## Every deploy

```bash
git commit ...                 # the script refuses uncommitted changes
./scripts/ship.sh              # builds on the laptop, pushes :<commit> and :latest
```

Then press **Deploy** in Dokploy, or let the script do it: create `.ship.env` (git-ignored) with

```bash
DOKPLOY_URL=https://<your dokploy address>
DOKPLOY_API_KEY=<Dokploy → Settings → Profile → API/CLI → Generate>
DOKPLOY_APP_ID=<the id in the app's Dokploy URL>
```

**Rollback:** in Dokploy change the image tag from `:latest` to an earlier commit tag and Deploy.
Every pushed version stays in GitHub → your profile → Packages.

Database changes still apply by themselves: `docker-entrypoint.sh` runs the migrations when the
container starts, exactly as before.
