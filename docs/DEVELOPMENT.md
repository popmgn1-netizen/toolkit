# Development

## Stack

- **Electron 45** (main + renderer, context isolation, sandboxed preload)
- **Vanilla ES modules** in the renderer — no bundler, no framework
- **CommonJS** in the main process
- `resedit` for PE resources
- `javascript-obfuscator` for JavaScript protection
- `utif` for TIFF decoding in the main process

## Commands

```bat
npm.cmd install
npm.cmd run dev          :: start with DevTools available
npm.cmd start            :: normal launch
npm.cmd run smoke        :: headless boot + route verification
npm.cmd test             :: Node test suites
npm.cmd run generate-icon
npm.cmd run pack         :: unpacked build
npm.cmd run build        :: installer + portable build
```

## Architecture

```
main process
  main.js            BrowserWindow, menu, lifecycle, security, smoke test
  preload.js         contextBridge surface (the only renderer <-> main path)
  ipc/index.js       Channel registration, payload validation, error envelopes
  services/          Business logic, one concern per module
  lib/               Pure helpers (ICO parse, validation, paths, logging)

renderer
  app.js             Hash router, command palette, keyboard shortcuts
  api.js             Promise wrapper around the preload bridge
  state.js           Shared settings/app info, theme, event bus
  ui.js              DOM builder, toasts, modals, progress, dropzones
  lib/               ICO encoder and canvas image pipeline
  views/             One module per file, each exporting { mount, unmount }
```

### Adding a module

1. Add a service under `src/main/services/`.
2. Register validated IPC channels in `src/main/ipc/index.js`.
3. Expose only the required methods in `src/main/preload.js` and
   `src/renderer/js/api.js`.
4. Add a route in `src/renderer/js/app.js` and a nav item in
   `src/renderer/index.html`.
5. Create `src/renderer/js/views/<module>.js` with `export default { mount, unmount }`.
6. Reuse the design-system classes in `src/renderer/styles/`.
7. Add tests for the service.

### IPC contract

Every handler returns an envelope:

```js
{ ok: true, data }
{ ok: false, error: { message, code } }
```

`api.js` unwraps envelopes and throws `ToolkitError` for failures. The renderer
never sees stack traces.

### Security rules

- Keep `contextIsolation`, `sandbox` and `nodeIntegration: false`.
- Validate every payload with `src/main/lib/validation.js`.
- Never build a shell command from user input.
- Never use `innerHTML` with user-controlled strings. `h()` and `textContent`
  cover all dynamic text.
- Do not widen the external-link allowlist without review.

## Testing

- Unit tests live in `tests/` and use the built-in `node:test` runner.
- `npm run smoke` launches the real renderer with `--smoke-test`, waits for
  `window.__toolkitReady`, walks every route and fails on renderer console
  errors.
- `npm run smoke -- --smoke-language=ar` verifies the Arabic/RTL shell on boot.
- `npm run smoke -- --smoke-switch-language` actually changes the language in
  Settings, saves it, confirms the UI re-renders and the preference persists,
  then restores the previous value.
- `tests/i18n.test.js` checks that every literal renderer string has an Arabic
  translation and that `{placeholders}` survive translation.
- PE tests run against a copy of `cmd.exe`; the original is never touched.
- Obfuscator tests build a temporary JavaScript project and verify the source
  and output remain separate.

## Code style

- Two-space indentation, semicolons, single quotes.
- Small pure helpers in `lib/`; stateful orchestration in services/views.
- User-facing messages explain what happened and what to do next.
- Wrap every new renderer string in `t()` and add its Arabic translation to
  `src/renderer/js/i18n.ar.js`; `tests/i18n.test.js` enforces this.
- Avoid adding dependencies unless they are necessary and permissively
  licensed. Record them in `THIRD_PARTY_NOTICES.md`.

## Known environment notes

- Some locked-down npm configurations block install scripts. If the Electron
  binary is missing, install it manually from the npm cache or run
  `node node_modules/electron/install.js` once scripts are allowed.
- `scripts/start.js` clears `ELECTRON_RUN_AS_NODE` before launching Electron.
- The renderer is served from `file://`; the CSP in `index.html` forbids remote
  script and network connections.
