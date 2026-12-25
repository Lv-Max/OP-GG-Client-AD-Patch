# OP.GG Client AD Patch

A tiny launcher that removes ads and unlocks the subscriber-only features in the
**OP.GG Desktop Client** without modifying the installed executable or `app.asar`.
The same launcher handles signed-in and signed-out sessions.

## 📥 Usage

1. Download `OP.GG Launcher.exe` from the [Releases](https://github.com/Lv-Max/OP-GG-Client-AD-Patch/releases) page (or from a workflow run's artifacts).
2. Double-click it.
3. The launcher enables ad blocking and low-memory mode by default. The console prints `patch applied` when the runtime patch succeeds.

Use the launcher (instead of the original OP.GG shortcut) each time you start the app.

- **Signed in or signed out — both work.** You can sign in with your own OP.GG account once (it's remembered) and keep your real profile, or stay signed out; either way the ads are removed.
- If OP.GG is already running, the launcher closes it first (the client's single-instance lock means the patch can only apply to a fresh launch).

### Turning features off

| Launcher arguments | Ad blocking and privacy filters | Low-memory mode |
|---|---|---|
| None (double-click) | On | On |
| `--no-adblock` | Off | On |
| `--no-low-memory` | On | Off |
| `--no-adblock --no-low-memory` | Off | Off |

Add the flags after the closing quote in a Windows shortcut's Target, or use PowerShell from the launcher directory. For example, to keep ad blocking and use OP.GG's default rendering mode, run

```powershell
& ".\OP.GG Launcher.exe" --no-low-memory
```

Both flags apply only to that launch. A custom path to `OP.GG.exe` can go before or after them. Remove the old `--low-memory` flag from existing shortcuts.

Low-memory mode uses CPU rasterization for OP.GG. This can reduce memory use and increase CPU work during scrolling or overlay updates. The selected rendering mode also applies if the runtime patch fails and the launcher restarts the client.

`--no-adblock` skips the inspector and the entire runtime patch, including the account hook and the filters below. OP.GG handles ads, support, AI and analytics normally in that mode.

### Privacy and background components

- The launcher blocks the embedded Zendesk widget, AI chat window and AI voice controls. External help pages remain available.
- It filters known ad and telemetry requests and prevents desktop pages from creating Overwolf ad views. Game event support stays enabled.
- It skips the standalone Google Analytics module only when its signature matches. The Stratum overlay shares code with game features, so it receives network filtering only.
- Electron loads the desktop filter from a temporary script outside the installation. It is removed on normal exit. A forced exit can leave a small file in the system temporary directory.

Client and remote UI updates can change coverage. `patch applied` confirms that the original launcher hook was installed. Check the console for separate warnings about optional filters.

[![ko-fi](https://ko-fi.com/img/githubbutton_sm.svg)](https://ko-fi.com/I4Z82584B9)

## 🛠️ Build

Requires [Go](https://go.dev/) 1.24+.

```bash
cd launcher
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o "OP.GG Launcher.exe" .
```

CI builds the same binary on every tag push and manual run (see
[`.github/workflows/build-launcher.yml`](.github/workflows/build-launcher.yml)).

### Source layout

| File | Purpose |
|---|---|
| [`launcher/main.go`](launcher/main.go) | Locate the client, launch it paused under the inspector, detach. Falls back to a normal launch if the patch does not take. |
| [`launcher/cdp.go`](launcher/cdp.go) | Minimal Chrome DevTools Protocol client over the inspector WebSocket. |
| [`launcher/inject.go`](launcher/inject.go) | The JavaScript hook run inside the client's main process, and the steps that install it before the app's own code starts. |
| [`launcher/privacy.js`](launcher/privacy.js) | Optional session, AI, support and analytics filters embedded in the launcher at build time. |

### Offline tests

Run `go test ./...` and `node --test test/privacy.test.cjs` inside `launcher` with Go 1.24+ and Node.js 22 or newer.
These tests use a simulated store and Electron APIs. They check signed-in, signed-out and logout behavior without opening OP.GG or using a real account.

## ⚠️ Disclaimer

This project is not affiliated with or endorsed by OP.GG. Use at your own risk.
The maintainer is not responsible for any issues or damages that may occur.

## License

Licensed under the [GNU License](LICENSE).
