# Security model

Toolkit is designed for local, transparent file processing. It is not a
security boundary against a compromised operating system, but it follows
Electron hardening practices and avoids the common pitfalls of desktop utility
apps.

## Process isolation

- `contextIsolation: true`
- `nodeIntegration: false`
- `nodeIntegrationInWorker: false`
- `sandbox: true`
- `webSecurity: true`
- `allowRunningInsecureContent: false`
- DevTools disabled in packaged builds unless `--dev` is passed.

The renderer has no `require`, `fs`, `path`, `child_process` or Electron module
access. It can only call the methods explicitly exposed on `window.toolkit`.

## Preload surface

`src/main/preload.js` exposes:

- App info, theme application, allowlisted external links
- Settings get/update/reset
- History list/recent/stats/remove/clear/add
- File dialogs, save/write/reveal/open
- Image load, ICO inspect
- PE inspect/extract/apply
- Obfuscator detect/run/cancel/tool
- Progress, log, navigation and menu subscriptions

There is no general-purpose `invoke(channel, payload)` escape hatch.

## IPC validation

Every channel:

1. Checks that the sender is the app's own `webContents` (by ID).
2. Validates payload types, ranges and lengths.
3. Resolves and checks file extensions and existence where relevant.
4. Returns `{ ok: false, error }` instead of leaking stack traces.

Path-like inputs are resolved in the main process. File names for writes go
through `validateFilename`, and batch writes reject path separators.

## Content Security Policy

`index.html` sets:

```
default-src 'self';
img-src 'self' data: blob:;
style-src 'self' 'unsafe-inline';
script-src 'self';
font-src 'self' data:;
connect-src 'self';
object-src 'none';
base-uri 'none';
form-action 'none';
frame-src 'none';
```

No remote scripts, frames or network requests are permitted.

## DOM safety

- `h()` inserts text with `textContent`.
- User-supplied strings are never passed to `innerHTML`.
- Static SVG icon markup is authored in `icons.js` and contains no user data.
- Preview images use `data:` URLs generated from validated binary data.

## External links

`app:open-external` accepts only HTTPS URLs whose hostname is on a short
allowlist (Electron, GitHub, Node.js, npm, Open Source Initiative). Navigation
and new-window requests are denied by default; allowlisted HTTPS links are
opened with the system browser.

## Command execution

Toolkit never runs shell commands from renderer input. The only child process
is a ConfuserEx CLI executable whose path the user configured, spawned with:

- `shell: false`
- `windowsHide: true`
- fixed arguments: the generated `.crproj` path
- stdout/stderr captured into the build log

JavaScript protection runs in-process with `javascript-obfuscator`; it does not
execute the code being obfuscated.

## File writes

- Writes use a temporary file in the destination directory followed by a rename.
- In-place executable edits copy a timestamped backup first.
- The PE output is re-parsed and checked for icon-group resources before writing.
- Source projects are never modified by the protection module.

## Data stored locally

- `settings.json` — preferences
- `history.json` — operation metadata (paths, sizes, counts, messages)
- `window-state.json` — window bounds
- `logs/toolkit.log` — diagnostics

No file contents, credentials or telemetry are stored or transmitted.

## Reporting a vulnerability

Open an issue in the project repository with steps to reproduce. Do not include
sensitive files. Toolkit is a local utility and has no server component.
