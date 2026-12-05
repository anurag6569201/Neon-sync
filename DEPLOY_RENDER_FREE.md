# Neon Sync Lite on Render Free

This is the **public, on-demand, small-job** option for `sync.prcheck.dev`. It is separate from the full Oracle VM deployment. Render's free web service has 512 MB RAM and 0.1 CPU, sleeps after 15 minutes without traffic, and can take about a minute to wake. Its filesystem is temporary: jobs and saved files disappear on sleep, restart, or redeploy. Download each result immediately. The profile caps jobs at 20 MiB, allows one active download, and disables live playback. Some sites and conversions may still exceed the free instance's memory or time limit.

## Spending boundary

Use only the `free` web service in `render.yaml`. This account's Render workspace was on Hobby with **no card on file** on 5 December 2026. Its two included custom-domain slots were already used, so do not add `sync.prcheck.dev` as a third Render custom domain: that would incur a monthly charge. The workspace's free bandwidth allowance was 5 GB/month, shared with its other services. With no card, Render says it suspends free services for the rest of the month if the bandwidth allowance is exceeded. It also limits free instance hours to 750/month per workspace. Do not add a payment method to bypass limits.

## Deploy the service

1. In Render, choose **New → Blueprint** and connect `anurag6569201/Neon-sync` on the `codex/render-lite` branch. Review that `render.yaml` creates **one web service on the `free` plan**, without a disk, database, or paid worker.
2. The Blueprint sets both `NEON_SYNC_BASIC_AUTH_USERNAME` and `NEON_SYNC_BASIC_AUTH_PASSWORD` to empty strings, so visitors do not need a login. Render preserves variables that are merely omitted from a Blueprint; keep the explicit empty values when changing an existing private deployment.
3. Wait for a successful deploy, then check the service's assigned `https://...onrender.com/v1/health` URL. The root should load without a login prompt. If updating an existing Blueprint, sync it and verify both Basic Auth environment variables are empty in Render.

## Put it on `sync.prcheck.dev`

Render's free custom-domain slots are full, so use a Cloudflare Worker as a small same-origin gateway. Create a Worker on the **Free** plan using `workers/render-lite-gateway.mjs`. Set its non-secret `RENDER_ORIGIN` variable to the exact `https://...onrender.com` URL from Render, with no trailing path. Add `sync.prcheck.dev` as the Worker's **Custom Domain**. Cloudflare will create the DNS record and certificate. Do not activate Cloudflare Access or accept any checkout authorizing charges. Both the custom hostname and the direct `onrender.com` URL are publicly usable.

Check `https://sync.prcheck.dev/v1/health`, then open the root and confirm it loads without a login. Test one small direct download and save it immediately. Keep media transfers low: Cloudflare's Free plan may restrict disproportionate delivery of large files, and Render's 5 GB bandwidth allowance is shared with other services.

## Limits and security

This single Render service does **not** provide the VM deployment's isolated egress proxy or persistent SQLite/volume storage. Neon Sync's URL validation, job-size cap, concurrency cap, and application rate limits remain enabled. Anyone can submit jobs through the custom hostname or direct Render URL. Public traffic can exhaust free usage and suspend the service until the next monthly reset; with no payment method on the Render account, exceeding the included bandwidth does not generate an overage charge. Do not use this profile for large downloads or expect continuous availability under heavy traffic. The Cloudflare Worker forwards requests and responses as streams without buffering files or storing credentials. A password left in your local `.env` only affects local runs; Render uses the environment values set in its dashboard.

Official plan details: [Render Free](https://render.com/docs/free), [Render custom domains](https://render.com/docs/custom-domains), [Cloudflare Workers Free](https://developers.cloudflare.com/workers/platform/limits/), and [Cloudflare Worker custom domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/).
