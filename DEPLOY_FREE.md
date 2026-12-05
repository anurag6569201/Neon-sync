# Deploy Neon Sync on Oracle Always Free

This path can run without a monthly hosting charge **if you stay within the Always Free limits and already own a domain on Cloudflare**. A new domain is an additional cost. Oracle can reclaim idle Always Free VMs, and available A1 capacity is not guaranteed. Check the [current Oracle limits](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) before creating resources.

## Cost boundary: check this first

1. In Oracle Cloud, check **Billing → Upgrade and Manage Payment**. Keep the account on **Free Trial / Always Free**; do not select **Upgrade to Pay As You Go**. Trial credits can temporarily cover resources that will disappear when the trial ends, so use only items labeled **Always Free eligible**.
2. Confirm the tenancy's **home region**. Create the VM and boot volume there. Check **Governance & Administration → Limits, Quotas and Usage** and existing compute/volume usage before allocating anything.
3. Use one `VM.Standard.A1.Flex` VM with **no more than 2 OCPUs and 12 GB RAM total across all A1 VMs**. Start with **1 OCPU and 6 GB RAM** if the console offers it; increase only if needed and still within the free limit. Oracle currently includes **200 GB total** of Always Free boot and block volumes in the home region. The default 50 GB boot volume is enough to start.
4. Choose an Ubuntu image marked **Always Free eligible**. Avoid paid images, extra volumes, paid networking products, and other trial-credit resources. Review the console's free labels before clicking **Create**. Oracle's cost panel may show a retail boot-volume estimate because it says the estimate does not reflect free-tier pricing; verify the volume remains within the Always Free allowance before proceeding.
5. A public IP for SSH is convenient. Open only TCP **22**, ideally restricted to your current IP. Ports **80, 443, and 8000** do not need inbound rules for Cloudflare Tunnel. The VM still needs outbound internet access for Docker images, updates, and the tunnel.

Oracle says a Free Tier card [will not be charged unless you upgrade](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm), but Always Free resources can be [reclaimed when idle](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm#idle-compute-instances). Do not create a larger trial VM to work around an A1 capacity error: try another availability domain in the home region or wait.

## Cloudflare prerequisite

A stable public hostname such as `sync.example.com` requires a domain already added to Cloudflare. The tunnel and Cloudflare Free plan can be free; the domain registration itself is not included. [Cloudflare's tunnel instructions](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/) require a domain for a published application.

Cloudflare [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/) provide a temporary `trycloudflare.com` URL without a domain, but the hostname changes and uptime is not guaranteed. They are suitable for testing, not this persistent deployment. For this account, Cloudflare Zero Trust Free checkout showed `$0/month` but required authorizing charges for usage above free limits on a saved card. **Do not activate Zero Trust or accept that authorization for a strict no-charge setup.** This deployment uses Neon Sync's own password gate instead.

## Create the VM

In the Oracle console, choose **Compute → Instances → Create instance** in your home region. Select the Always Free eligible Ubuntu image, `VM.Standard.A1.Flex`, 1 OCPU / 6 GB RAM (or another allocation within 2 OCPU / 12 GB total), and the default 50 GB boot volume. Save the SSH private key securely. Check all free labels and the estimate, then create the instance.

If the A1 shape is unavailable or Oracle reports **Out of capacity**, wait and retry in another availability domain in the home region, if one exists. Waiting does not cost anything. Do not upgrade your account or switch to a paid shape to get capacity. The 1 GB E2 Micro free shape is too small for this Docker stack.

On 5 December 2026, this account's Hyderabad home region offered only AD-1. Oracle rejected both 1 OCPU / 6 GB and 1 OCPU / 4 GB A1 attempts as out of capacity. The instance and boot-volume lists were empty afterward. Retry the same Always Free shape later; no larger paid shape is needed.

## Create a Cloudflare Tunnel

1. In Cloudflare, open **Networking → Tunnels → Create a tunnel**. Create a remotely managed `cloudflared` tunnel and copy its token. Treat the token as a password. If this sends you to a checkout that authorizes possible charges, stop.
2. In the tunnel's **Routes** tab, add a **Published application** route for `sync.prcheck.dev`. Set the service URL to `http://api:8000` (the Docker service name, not `localhost`). The route will have no healthy connector until the VM deploys; the application password gate must be enabled before starting the connector.

## Deploy on the VM

SSH into the VM, then run:

```bash
git clone https://github.com/anurag6569201/Neon-sync.git neon-sync
cd neon-sync
cp .env.example .env
chmod 600 .env
nano .env
```

Set `CLOUDFLARE_TUNNEL_TOKEN` and `NEON_SYNC_BASIC_AUTH_USERNAME` in `.env`. Generate a unique password with `openssl rand -hex 24` and put it in `NEON_SYNC_BASIC_AUTH_PASSWORD`. Save the password in your password manager. Do not paste either secret into chat or commit `.env`. The browser will ask for this username and password when you open Neon Sync. Keep the R2 settings empty; local artifact storage is already included on the VM. The Compose overlay sets the production API settings, so you do not need to change the development defaults in `.env`.

```bash
./scripts/deploy-vm.sh
```

The script checks the API on the VM's loopback address. Then verify that the tunnel shows **Healthy** in Cloudflare, that `https://sync.prcheck.dev/v1/health` loads, and that `https://sync.prcheck.dev/` asks for your username and password. A local API health check alone does not verify the public route.

To update later:

```bash
cd neon-sync
git pull
./scripts/deploy-vm.sh
```

## Keep optional paid services off

Do not enable Cloudflare R2 for a strict zero-spend deployment. Its [free allowance](https://developers.cloudflare.com/r2/pricing/) is limited to 10 GB-month of Standard storage, 1 million Class A operations, and 10 million Class B operations per month; usage beyond that is billed. R2 setup also requires a subscription checkout. The default local storage avoids that billing path.

No provider promises uninterrupted 24/7 availability for this free setup. Back up anything you need to keep: Oracle may reclaim idle instances, and local files disappear if the boot volume is deleted.
