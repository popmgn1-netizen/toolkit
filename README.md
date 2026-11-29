Toolkit
كل الأدوات التي تحتاجها، في مكان واحد.
اجعل سير عملك أكثر سهولة واحترافية. حوّل الصور إلى أيقونات، خصّص ملفات Windows التنفيذية، واحمِ مشاريعك البرمجية، كل ذلك من خلال تطبيق واحد يمنحك الأدوات والتحكم والخصوصية التي تحتاج إليها.

# Toolkit

A local-first Windows developer utility for icons, executable resources and
protected builds. Toolkit combines three focused modules in one hardened
Electron desktop app:

- **Image → ICO** — crop, fit and render artwork at multiple resolutions, with
  per-size previews, batch conversion, ICO export and PNG previews.
- **EXE Icon Changer** — inspect and extract icon groups from EXE/DLL files,
  then replace them with a custom ICO in a new copy (default) or in place with
  a backup and a signature warning.
- **Code Protection** — obfuscate JavaScript/Node builds with
  `javascript-obfuscator`, or generate and run a ConfuserEx2 configuration for
  compiled .NET assemblies.

Everything runs on the local machine. There is no account, telemetry, network
upload or arbitrary command execution.

![Toolkit icon](assets/toolkit-256.png)

## Requirements

- Windows 10 or 11 (x64)
- Node.js 22.12+ and npm for running from source (required by Electron 45)
- Optional: [ConfuserEx2](https://github.com/mkaring/ConfuserEx) CLI for .NET
  protection (not bundled — GPL-3.0)

## Quick start

```bat
npm install
npm start
```

Or double-click `run.bat`. `run-silent.bat` / `run.vbs` start Toolkit without a
console window.

The first launch creates its settings, history and log files in
`%APPDATA%\Toolkit` (Electron's `userData` folder). Generated files go to
`Documents\Toolkit` by default; change this in **Settings → Output and files**.

The interface is available in **English** and **العربية (Arabic)**. Open
**Settings → Appearance → Interface language**, choose a language and press
**Save changes**. The whole shell and every module switch immediately, Arabic
uses a right-to-left layout, and the choice is remembered on the next launch.

## Modules at a glance

### Image → ICO

- Drag and drop or browse PNG, JPEG, WebP, BMP, GIF, SVG, TIFF and AVIF images.
- Crop interactively, or use Fit / Fill / Center with nine alignments and
  padding.
- Choose transparent or solid backgrounds.
- Standard sizes (16, 24, 32, 48, 64, 128, 256) plus custom sizes from 1–256 px.
- Preview every resolution before exporting.
- Export one ICO, batch-convert a folder of images, or write per-size PNGs.
- Duplicate output names are detected and never overwritten silently.

### EXE Icon Changer

- Inspect EXE, DLL, SCR, CPL and OCX files without modifying them.
- See architecture, signature state, version metadata and every icon group.
- Preview each image inside a group and extract a group as a valid ICO.
- Import a multi-resolution ICO and validate it before writing.
- Replace all groups or only selected ones.
- **Save a new copy** is the default. **Modify in place** requires an explicit
  acknowledgement and creates a timestamped backup first when automatic backups are enabled in Settings.
- Signed executables are flagged; modifying resources invalidates the
  Authenticode signature.

### Code Protection

- Detects JavaScript/Node projects (`package.json`) and compiled .NET build
  folders (`.csproj`/`.sln` plus assemblies).
- Explains supported features and limitations before running anything.
- **JavaScript:** string-array encoding, control-flow flattening, dead-code
  injection, string splitting, numeric expression transforms, self-defending
  output, global renaming, object-key transforms, exclusions and minified-file
  skipping.
- **.NET:** generates a documented `.crproj` file and runs ConfuserEx2 only when
  its CLI path is configured. If the tool is missing, Toolkit reports
  `tool-required` honestly instead of pretending to protect the build.
- Sources are never modified. Output is written to a separate folder, with a
  `toolkit-protection-report.json` build report.
- Live progress, a build log, cancellation, and full history entries.

## Security model

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`.
- A narrow preload bridge; no `ipcRenderer`, `fs`, `path` or shell access in the
  renderer.
- Every IPC payload is validated in the main process.
- External links use an HTTPS hostname allowlist.
- Permissions, navigation, webviews and new windows are denied by default.
- No `innerHTML` with user data; all dynamic text uses `textContent`.
- No arbitrary command execution. The only process Toolkit spawns is a
  user-configured ConfuserEx CLI, with a generated configuration file.

See [`docs/SECURITY.md`](docs/SECURITY.md) and
[`docs/LIMITATIONS.md`](docs/LIMITATIONS.md) for details.

## Project layout

```
src/
  main/
    main.js                 Window, lifecycle, menu, security, smoke test
    preload.js              contextBridge API
    ipc/index.js            Validated IPC channels
    lib/                    ICO parsing, validation, paths, logging
    services/               Settings, history, files, images, PE, obfuscator
  renderer/
    index.html              App shell and CSP
    styles/                 Design system, module styles and RTL adjustments
    js/
      app.js                Router, command palette, keyboard shortcuts
      api.js                Renderer wrapper around the bridge
      state.js              Shared state, theme, language and event bus
      i18n.js               Language switching and static shell translation
      i18n.ar.js            Arabic UI dictionary
      ui.js                 DOM, toast, modal, progress, dropzone primitives
      lib/                  ICO encoder and image pipeline
      views/                Dashboard and the five feature views
scripts/                    Launcher, icon generator, dependency check
tests/                      Node test suites for the core services
docs/                       Installation, development, build and module docs
assets/                     Generated application icon and logo
```

## Development

```bat
npm install
npm run dev        :: opens with DevTools available
npm test           :: core service and ICO tests
npm run smoke      :: boots the real renderer headlessly and verifies routes
npm run generate-icon
```

See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) and
[`docs/BUILD.md`](docs/BUILD.md) for more.

## Packaging

```bat
npm run pack       :: unpacked app in dist/win-unpacked
npm run build      :: NSIS installer + portable EXE in dist/
```

Packaging uses `electron-builder`. The icon is `assets/toolkit.ico`.

## Documentation

- [Installation](docs/INSTALL.md)
- [Development](docs/DEVELOPMENT.md)
- [Build and packaging](docs/BUILD.md)
- [Modules](docs/MODULES.md)
- [Security model](docs/SECURITY.md)
- [Troubleshooting](docs/TROUBLESHOOTING.md)
- [Limitations](docs/LIMITATIONS.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

## License

Toolkit is released under the MIT License. See [`LICENSE`](LICENSE).

The EXE icon workflow is inspired by the permissively licensed
[IconConverter](https://github.com/dboycht/IconConverter) project
(© 2026 dboycht). Toolkit adds validation, backups, signature detection,
language-aware group replacement and a complete desktop UI. ConfuserEx2 is
optional, separately installed GPL-3.0 software and is not redistributed.
