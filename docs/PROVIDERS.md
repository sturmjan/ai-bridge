# Providers

On the **Providers** tab of the panel you check which providers a client may use and choose the default one. A request can select another one with the `provider` field (`claude`, `codex`, `gemini`). A provider that is not enabled returns `403`. After installation only `claude` is enabled.

## Installation

| Provider | Installation | Sign-in |
| --- | --- | --- |
| `claude` | `npm i -g @anthropic-ai/claude-code` or the native installer | `claude` |
| `codex` | `npm i -g @openai/codex` | `codex login` |
| `gemini` | [antigravity.google/docs/cli](https://antigravity.google/docs/cli), version 1.1.11+ | `agy` |

The CLI is looked up in `PATH` and in the usual folders (`~/.local/bin`, npm global, nvm). You can set a different path with the `CLAUDE_CODE_PATH`, `CODEX_PATH` or `AGY_PATH` variable.

> [!NOTE]
> Gemini CLI stopped serving personal Google accounts on 18 June 2026. The bridge therefore uses its successor, Antigravity CLI (`agy`).

## What each one can do

| Feature | claude | codex | gemini |
| --- | --- | --- | --- |
| Continuing a conversation (`session_id`) | yes | yes | yes |
| Restricted mode (`tools`) | yes | no | no |
| `system_mode: "replace"` | yes | no | no |
| CA (the client application) tools over MCP | yes | yes | no |
| `max_turns` | yes | ignored | ignored |
| `cost_usd` in the response | yes | no | no |

A feature a provider does not support (`tools`, `system_mode: "replace"`) is rejected by the bridge with `400`. Silently ignoring it would mislead the client into believing it runs restricted.

A `session_id` is valid only with the provider that issued it. Store it together with the `provider` field from the response.

## Permissions

- **claude:** without `tools` it runs with `bypassPermissions` (full access). With `tools` it can only read.
- **codex:** in the panel `read only`, `write in the working folder` (default) or `full access to the computer`. It never asks; whatever the sandbox does not allow is rejected. Your `~/.codex/config.toml` is not loaded, so that the bridge does not inherit your plugins and MCP servers.
- **gemini:** `plan and read only`, `edit files` (default) or `approve everything (including commands)`. Rules from `~/.gemini/antigravity-cli/settings.json` also apply.

## Model

Order of precedence: the `model` field in the request, then the model from the panel, then the CLI's default model. If a client sends model names of one vendor, do not switch its default provider to another one.

## Verified versions

`claude` 2.1.346, `codex` 0.180.0, `agy` 1.1.16 (Windows, December 2026). CLI output formats change, so after updating a CLI verify one real request.

## Adding another one

A new file in `src/providers/` with `id`, `label`, `install`, `features`, `freeProbe`, `resolve()`, `probe()`, `run()`, and one line in `src/providers/index.js`.
