# Limit protection

So that applications do not use up your subscription through the bridge. It is configured in the panel on the **Limits** tab (**Limit protection**). The thresholds are applied to each provider separately.

| Setting | Default | Meaning |
| --- | --- | --- |
| Watch limits | on | The whole protection. |
| The bridge may use at most (% of session limit) | 30 % | How many percentage points of the session window the bridge alone may consume. |
| Stop when the total session usage reaches (%) | 85 % | Total account usage, including your own work. |
| Stop when the weekly usage reaches (%) | 95 % | The same for the longer window, if the provider has one. |
| Reject the request when usage cannot be measured | off | What to do without a measurement. Off = let it through. |

Once a limit is exceeded, the bridge rejects a new request and **kills the running process**. The client gets:

```json
{ "error": "claude session limit is at 86 % (stops at 85 %).", "usage_limit": true, "provider": "claude", "resets_at": 1798360200000 }
```

with status `429`. `resets_at` is the time the window resets, in milliseconds.

## Where the numbers come from

**Session** is the shortest window the provider reports for the account. For Claude it is 5 hours. Other accounts may have only a weekly or monthly window; the panel shows its length.

| Provider | Source | Cost | During a run |
| --- | --- | --- | --- |
| claude | `rate_limit_event` in every run, plus a tiny Haiku query before and after a run | about 700 tokens per measurement | reported by the CLI itself |
| codex | `codex app-server`, `account/rateLimits/read` | free | every 30 s |
| gemini | `agy -p /usage` | free | every 30 s |

## What it does not guarantee

- **The cap is not token-exact.** A running request may overshoot the limit by whatever it consumes between two measurements. Concurrent requests add up.
- **The bridge's share is an upper estimate.** The provider does not say who consumed how much. The bridge adds up the increase during its own requests, so if you work alongside it, your consumption is counted too.
- **Values are rounded**, usually to whole percent. Small requests may show up only after several of them.
- **Without a measurement requests are let through by default** (CLI not signed in, old `agy`, API key account). If you do not want that, turn on "Reject the request when usage cannot be measured".
