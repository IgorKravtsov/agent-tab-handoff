# Agent Tab Handoff

Take an open tab from an [agent-browser](https://github.com/vercel-labs/agent-browser) session and continue it in your own browser (Dia, or any Chromium browser) with one click: same URL, same cookies, same localStorage and sessionStorage. Typical use: the agent fills a shop cart as a guest, you finish checkout yourself.

```
Dia extension (popup)  ──native messaging──▶  host/host.mjs  ──agent-browser CLI──▶  session list, tabs, cdp-url
        ▲                                          │
        │ cookies + storage (in memory)            └──CDP WebSocket (127.0.0.1)──▶  agent Chrome: Storage.getCookies,
        │                                                                          Runtime.evaluate (web storage)
        └─ chrome.cookies.set, stage storage on <origin>/robots.txt, then navigate to the URL
```

## Install

Requirements: macOS, Node ≥ 22 (built-in WebSocket) and `agent-browser` on `PATH`.

1. Install the native messaging host:
   ```sh
   ./install.sh
   ```
   It writes `host/run-host.sh` (absolute paths to `node` and `agent-browser`, since browsers start hosts with an empty environment) and the host manifest `com.shatori.agent_tab_handoff.json` into `~/Library/Application Support/Google/Chrome/NativeMessagingHosts/`. That is where Dia looks: it ignores both its own `~/Library/Application Support/Dia/User Data/NativeMessagingHosts` and the Chromium directory (checked on Dia 1.59 with probe manifests in all three). Google Chrome reads the same directory, so the extension works there too. For another browser pass its directory, e.g. `NMH_DIRS="$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts" ./install.sh`. Re-run after moving the repo or changing Node versions. `./install.sh --uninstall` removes it.
2. Load the extension in Dia: menu bar **Extensions → Manage Extensions**, turn on **Developer mode** (top right), click **Load unpacked** and choose the `extension/` folder. Its ID is fixed by the `key` in `manifest.json`: `kojkamipcmblejkdeneeioinhaenlbml`, the only origin the host manifest allows.
3. Pin the extension if Dia didn't (it pins new extensions by default).

## Use

Click the toolbar button, pick a session and a tab (the session's active tab is preselected), click **Take this tab**. The tab opens in Dia with the agent's state. The popup reports how many cookies and storage keys were copied and names any cookie that could not be set.

**Clear this site's existing cookies and storage in this browser first**: off by default. Turn it on when your own state for the site would conflict with the agent's (for example you are signed in to the shop in Dia and the agent built a guest cart). It removes Dia's cookies for the whole site and clears the origin's storage before writing the agent's.

Debug without the browser (prints names and counts, never values):

```sh
node host/cli.mjs sessions
node host/cli.mjs inspect <session> [targetId]
```

## What is copied

- **URL** of the chosen tab (http/https only).
- **Cookies of the tab's site**: every cookie whose domain is the tab's registrable domain or a subdomain (for `www.ikea.com/pl/...`: `ikea.com`, `www.ikea.com`, `pl.accounts.ikea.com`, ...), plus third-party cookies partitioned under that site (CHIPS). Attributes kept: domain vs host-only (so `__Host-` cookies work), path, Secure, HttpOnly, SameSite, expiry or session, partition key. Cookies of unrelated sites (ad trackers etc.) are left behind.
- **localStorage and sessionStorage** of the tab's origin (top frame).

Storage must be in place before the page's scripts read it, otherwise many sites initialise an empty cart and overwrite it. The extension therefore opens `<origin>/robots.txt` in a background tab (normally plain text, no scripts), writes the storage there, then navigates that same tab to the real URL; sessionStorage is per tab and survives the same-origin navigation. If `robots.txt` redirects off-origin or can't be scripted, it falls back to: open the URL, write storage, reload once.

## Privacy

Everything stays on this Mac. The host talks to the agent browser over its loopback CDP endpoint (non-loopback endpoints are refused) and to Dia over stdin/stdout. Cookie and storage values are never written to disk or logged; they exist only in the host's memory and in the extension's service worker until they are set. Replies larger than the 1 MB native-messaging limit are split into chunks in memory.

## Limitations

- Not copied: IndexedDB, Cache Storage and service workers, form field contents, tab history (back/forward), in-memory page state, HTTP auth, client certificates.
- Site detection uses a heuristic, not the Public Suffix List: last two labels, or three under common `co.`/`com.`/`org.`... country suffixes. Unusual suffixes (e.g. `github.io`, `blogspot.com`) would share cookies of sibling sites, which only adds unrelated cookies, never drops the site's own.
- Only the top frame's origin gets its storage; iframes from other origins (payment widgets) keep only their cookies.
- Server-side binding can still reject the session: IP address changes, device fingerprinting, or bot-protection cookies (Cloudflare `cf_clearance`) tied to the agent browser's fingerprint. The agent Chrome launched via `~/.agent-browser/chrome-wrapper.sh` uses a normal Chrome UA, which helps but is not a guarantee.
- Overwrites existing cookies in Dia with the same name/domain/path; others stay unless the clear option is on.
- Only local agent-browser sessions. The host reaches sessions through a *source* (`host/sources/local.mjs`: `listSessions`, `tabs`, `cdpEndpoint`); a remote source (agent-browser on another host over SSH, with the CDP port forwarded) can be added without changing the rest.

## Test

`test/server.mjs` is a small site with an HttpOnly session cookie, a `SameSite=Lax` cookie with an expiry, a `__Host-` cookie, a cart in localStorage and a checkout step in sessionStorage. An inline script in `<head>` shows what storage held before any page code ran and resets a missing cart to `[]`, like a real shop would.

```sh
node test/server.mjs &
S=handoff-test
agent-browser --session $S open http://localhost:8765/login
agent-browser --session $S click "#add"; agent-browser --session $S click "#add"
agent-browser --session $S click "#checkout"; agent-browser --session $S reload
agent-browser --session $S get text body
```

Then take the tab in Dia: the page must show the same `sid…`/`tok…` suffixes, `pref`, and `["item-1","item-2"]` / `checkout` in the "before page code" rows.

## License

[MIT](LICENSE)
