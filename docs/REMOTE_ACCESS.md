# Keys and remote access

## Keys: what a caller may do

The owner sets the mode on each key (**Keys** tab). A request can narrow it, never widen it.

| Mode | Tools | Files | Providers | Sessions | Working folder |
| --- | --- | --- | --- | --- | --- |
| `chat` (text only) | none | none | Claude | no | empty temporary folder |
| `read` (read one folder) | `Read`, `Glob`, `Grep` | the key's folder only | Claude | no | inside the key's folder |
| `full` (full access) | by provider permissions | by provider permissions | all enabled | yes | by the whitelist |

- Text and read keys do not get your app tools (CA over MCP) unless you tick it, and they cannot set `user_id`.
- A full key is as good as a login to the computer. Do not give it to anyone you would not give that to.
- Extra keys are stored only as SHA-256 and shown once. Deleting a key also drops its approval.
- Every key still needs your approval, and all keys share your subscription limits (see [LIMITS.md](LIMITS.md)).
- Each extra key can have a **valid until** date (that day included) and a number of **requests per day**. Set them when creating the key or later. An expired key gets 401, a used-up one 429 with `key_limit: true`. The count covers requests that ran (also failed ones) and resets at midnight of the computer running the bridge. It counts requests, not tokens. The main token has neither.
- A new installation starts with the main token in `chat` mode. An upgraded one keeps `full`.

### What a text key can still learn

The Claude CLI adds the e-mail address of the signed-in account to the model context, and a caller can ask the model for it. To avoid that, give shared keys their own sign-in: run `claude setup-token` and save the token to the file `claude-shared-token` in the data folder. The bridge then runs text and read keys with a separate configuration and that token. This option has not been verified yet.

> [!NOTE]
> Sharing your own AI subscription with other people may break the terms of the provider. Check them first. Other people can instead install the bridge with their own sign-in.

## Remote access (**Remote access** tab)

The panel is never published, only the API port. A new installation listens on `127.0.0.1` only.

A full key is refused when the request arrives through a tunnel, unless you allow it for that key.

### Tailscale (private)

Requires Tailscale installed and signed in. The **Enable** button runs `tailscale serve --bg http://127.0.0.1:<port>`; only devices in your tailnet can connect. The bridge does not overwrite another configuration on port 443.

### Cloudflare Tunnel (public)

Requires `cloudflared` (Windows: `winget install Cloudflare.cloudflared`). The bridge runs it and stops it together with itself.

- **Quick tunnel:** no account, a random `trycloudflare.com` address that changes on every start. Good for trying it out.
- **Tunnel token:** create a tunnel in the Cloudflare dashboard, set its service to `http://localhost:<port>`, paste the token into the panel. You keep your own domain. Protect it with Cloudflare Access (service token) as a second lock.

The address is public: anyone can try it. After 20 invalid tokens an address is refused for 10 minutes.
