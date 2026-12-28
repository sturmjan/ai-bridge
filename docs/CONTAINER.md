# Running in a container

The only setup where the AI is separated from your disk by the operating system. Use it when other people get a key. Claude only; Codex and Gemini are not in the image.

## What is isolated

| Inside the container | Not reachable |
| --- | --- |
| one folder mounted read-only as `/workspace`, the bridge data, the Claude sign-in | the rest of your disk, your user profile, your other programs |

It runs without root and without Linux capabilities, the system disk is read-only, memory and process count are limited.

> [!WARNING]
> A container limits files, not the network: a full key inside it can still reach the internet and your local network, and can read the Claude sign-in and keys stored in the container. Keep giving others `chat` or `read` keys only.

## Start

Needs Docker with Compose.

```bash
cp .env.example .env      # set AIBRIDGE_PANEL_PASSWORD (12+ characters) and AIBRIDGE_WORKSPACE
docker compose up -d --build
docker compose exec -it bridge claude     # sign in with /login, then exit
```

Open `http://127.0.0.1:7778/ui`, any user name plus the panel password. The new installation starts with the main token in `chat` mode. A read key takes `/workspace` as its folder.

Set `TZ` in `.env` (e.g. `Europe/Prague`), otherwise key expiry dates and daily caps follow UTC.

Both ports are published on this computer only. For outside access use the **Remote access** tab: `cloudflared` is in the image. Tailscale is not; run `tailscale serve` on the host, pointing at port 7777. In the container, any request carrying `X-Forwarded-For` counts as tunnelled, so a full key is refused unless you allow it. A forwarder that adds no such header (an SSH tunnel) is not detected.

The panel password protects against others, not against the AI: a full key can find it and take over the bridge.

The folder must not be your home folder or contain secrets. To let a full key write, remove `:ro` in `compose.yaml`.

## Update and remove

```bash
docker compose build --pull --no-cache && docker compose up -d   # newer versions
docker compose down -v                                    # remove including data and sign-in
```

The image is built and started in CI (access control, read-only disk, tools present). A real model call inside the container has not been verified yet.
