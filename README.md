# API balance badge — a DeepSeek Harness plugin

English | [简体中文](README.zh.md)

A small DSH plugin that shows the signed-in DeepSeek account balance in the session header, with host-side automatic refresh — no manual refresh button needed.

## What it is

A **single-package DSH bundle**: the same package is both the bundle (it contributes one plugin row via `cordis.patch.yml`) and the plugin itself (a Host half plus a Client half). Installing it once is enough — there is no second package to declare.

```
library/
├── package.json        # dsh.bundle.patch + dsh.client.platform
├── cordis.patch.yml    # inserts the api-balance row (name points at this package)
├── lib/index.js        # Host: /api/api-balance route + background auto-refresh
├── lib/client.js       # Client: header badge + details panel
├── locale/{en,zh}.json # localized title and description
└── icon.svg
```

## Features

- **Ambient balance**: the host polls the account service every 60 s; however many sessions or badges are open, upstream is hit once per minute.
- **Automatic freshness**: opening the panel, returning to the tab, or focusing the window pulls a fresh value immediately (5 s debounce).
- **Cached reads**: clients poll the host cache only (15 s idle, 5 s while the panel is open), so the upstream is never hammered.
- **Account first, API key fallback**: with `source: auto` it uses the signed-in account and falls back to an API key when the account route is unavailable.
- **Read-only**: one `GET /api/api-balance` route; no account data is modified and no credentials are written to disk.

## Requirements

- DSH **0.2.x or 0.3.x** (verified on 0.2.2-rc.5, 0.3.0-rc.1 and 0.3.0-rc.2).
- A signed-in DeepSeek account. Optionally a `DEEPSEEK_API_KEY` credential for the fallback path.

## Install

> **Use the `file:` form.** The badge is a self-referencing bundle, and DSH 0.3.0 resolves a bundle row's module from the bundle's own package directory. That lookup only finds the package when it is installed as a **real directory** under the profile's `node_modules`, which `file:` produces. A `link:` install resolves through the symlink's real path and fails with `Cannot find package '@dsh-profile/api-balance'`.

```powershell
git clone https://github.com/D-HSR/dsh-api-balance-plugin.git
dsh plugin --profile <your-profile> add "file:$PWD/dsh-api-balance"
```

Or, if you already have the directory locally:

```powershell
dsh plugin --profile <your-profile> add "file:<absolute path to this directory>"
```

This installs the package as a `file:` copy **and** adds `@dsh-profile/api-balance` to `dsh.profile.bundles` (the package declares `dsh.bundle`).

Then restart DSH, or rely on HMR, and the badge appears at the right of the session header.

If you install it through the Plugins page or `plugin_manager install_bundle` and the plugin does not activate, reinstall with the command above.

## Configuration

Configuration lives in the `config` block of the inserted row:

| Field | Default | Meaning |
|---|---|---|
| `source` | `auto` | `auto` tries the account then falls back to the API key; `account` only the account; `apikey` only the key |
| `credentialRef` | `DEEPSEEK_API_KEY` | Credential name used by the API-key path only |
| `endpoint` | `https://api.deepseek.com/user/balance` | Upstream used by the API-key path only |
| `route` | `/api/api-balance` | Read-only route exposed to the browser |
| `timeoutMs` | `10000` | Upstream timeout for the API-key path |
| `cacheMs` | `10000` | Host cache window |
| `autoRefreshMs` | `60000` | Background refresh period; `0` disables it |
| `maxAutoRefreshMs` | `180000` | Backoff ceiling after repeated failures |
| `locale` | `zh_CN` | UI language header sent to the account platform |

## Verify

1. The badge shows a currency amount in the session header.
2. `GET <DSH_WEB_URL>/api/api-balance` (with your session) returns
   `{"ok":true,"source":"account","balances":[…],"fetchedAt":…,"autoRefreshMs":60000}`.
3. Wait one period and `fetchedAt` advances on its own.

## Uninstall

Remove the bundle from the profile (`plugin_manager` → `remove_bundle`, or the Plugins page). The badge and the route disappear together.

## License

[MIT](LICENSE)
