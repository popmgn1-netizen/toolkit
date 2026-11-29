# Build and packaging

Toolkit uses [`electron-builder`](https://www.electron.build/) with the
configuration in `package.json` → `build`.

## Prerequisites

- `npm install` completed
- `assets/toolkit.ico` present (run `npm run generate-icon` if missing)
- Windows x64 host for the configured targets

## Unpacked build

```bat
npm run pack
```

Output: `dist\win-unpacked\Toolkit.exe`. This is the fastest way to verify a
packaged runtime without creating an installer.

## Installer and portable builds

```bat
npm run build
```

Targets:

- **NSIS installer** — `dist\Toolkit Setup <version>.exe`
- **Portable** — `dist\Toolkit <version>.exe`

The NSIS target is configured with a selectable install directory, Start-menu
shortcut and desktop shortcut. The portable target writes its data to the
normal Electron `userData` folder.

## Packaging notes

- `files` includes `src/**/*`, `assets/**/*`, `docs/**/*`, README, LICENSE,
  THIRD_PARTY_NOTICES.md and package.json.
- Production builds exclude DevTools unless `--dev` is passed (see
  `webPreferences.devTools` in `src/main/main.js`).
- No code-signing certificate is configured. Unsigned builds trigger Windows
  SmartScreen warnings; sign the output with your own certificate if you
  distribute it.
- ConfuserEx2 is **not** bundled. Users install it separately and point Toolkit
  to `Confuser.CLI.exe`.
- The app icon is generated deterministically by `scripts/generate-icon.js`
  (multi-resolution ICO plus PNG logo).

## Versioning

Update `version` in `package.json`. The About page reads it at runtime. The
window title, installer names and portable file name follow the same value.

## Troubleshooting builds

| Symptom | Fix |
| --- | --- |
| `Cannot find module 'electron'` | Run `npm install` |
| Icon error from electron-builder | Run `npm run generate-icon`, confirm `assets/toolkit.ico` |
| Antivirus quarantines the portable EXE | Common for unsigned Electron apps; sign the binary or whitelist it |
| Build cannot download Electron | Use a cached Electron version or configure a mirror |
| `dist` locked | Close any running Toolkit instance, then retry |
