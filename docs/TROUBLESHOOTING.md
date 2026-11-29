# Troubleshooting

## The window does not open

- Run `npm.cmd start` from the Toolkit folder and read the console output.
- Make sure `node_modules/electron/dist/electron.exe` exists.
- Confirm `ELECTRON_RUN_AS_NODE` is not set. `scripts/start.js` clears it
  automatically, but a manual `electron .` may fail if it is set.
- Check `%APPDATA%\Toolkit\logs\toolkit.log`.

## "The desktop bridge is unavailable"

The preload script did not load. Verify:

- `src/main/preload.js` exists.
- No error appears in the main log.
- The renderer was loaded from the app's own `index.html` (CSP blocks anything
  else).

Restart Toolkit. If it persists, reinstall dependencies.

## PowerShell blocks npm

PowerShell execution policy may block `npm.ps1`. Use `npm.cmd`:

```bat
npm.cmd install
npm.cmd start
```

## Electron binary is missing

Symptoms: `Electron failed to install correctly` or a missing
`node_modules/electron/dist`.

1. Allow npm install scripts and reinstall:

   ```bat
   npm.cmd config set ignore-scripts false
   npm.cmd rebuild electron
   ```

2. Or run `node node_modules/electron/install.js` manually.
3. Behind a proxy, set `ELECTRON_MIRROR` to an accessible mirror.

## Images fail to load

- Supported formats: PNG, JPEG, WebP, BMP, GIF, SVG, TIFF/TIF, AVIF.
- Very large images (over 96 MB) are rejected.
- TIFF decoding is handled in the main process; unusual compressions may fail.
- For SVG, ensure the file is valid XML and not an HTML page.

## ICO export fails

- Choose at least one size from 1 to 256 px.
- The output folder must be writable.
- If a file with the same name exists, enable overwrite or change the name.
- Windows Explorer sometimes caches icons; refresh the folder or restart
  Explorer to see a replaced EXE icon.

## EXE icon replacement fails

| Message | Meaning |
| --- | --- |
| "not a valid Windows PE executable" | The file is not an EXE/DLL or is corrupt |
| "resource section could not be read" | The PE has no readable resources |
| "The icon file does not contain usable images" | The ICO is empty or truncated |
| "must be at most 256×256" | One or more ICO images are oversized |
| "Access was denied" | The file is in use or protected; save a copy instead |
| "failed verification" | The generated PE did not contain an icon group; nothing was written |

When automatic backups are enabled, in-place edits create a backup named
`<name>.toolkit-backup-<timestamp><ext>` next to the original. Use it to restore
the file.

## The icon did not change in Explorer

- The new copy may have a different name; check which file you opened.
- Windows caches icons. Press F5, rename the file, or restart Explorer.
- For an in-place edit, confirm the operation actually completed and check the
  history entry.
- If the EXE is pinned to the taskbar, unpin and repin it.

## Code protection says "not supported"

- JavaScript: the folder needs `package.json` and at least one `.js`, `.mjs` or
  `.cjs` file. TypeScript-only trees must be compiled first.
- .NET: build in Release mode and select the folder containing the compiled
  assemblies, not the project root.
- Go, Rust, C/C++, Python, Java and Ruby require external tools that Toolkit
  does not integrate.

## ConfuserEx2 is not detected

- Download ConfuserEx2 and extract it.
- In Settings → Code protection, browse to `Confuser.CLI.exe`.
- Save settings, then press **Detect**.
- The CLI must be a real file path; a directory is not accepted.
- The generated `.crproj` is still written when the tool is missing.

## Obfuscated JavaScript breaks

- Disable `Self-defending`, `Rename globals` or `Transform object keys`.
- Add problematic paths to the exclusion list, for example
  `scripts/vendor/**`.
- Files with dynamic `eval`, native add-ons or reflection-heavy code may need to
  remain unmodified. Mark them with `@toolkit-ignore`.
- Obfuscation is not encryption and can change timing, size and stack traces.

## History or settings did not update

- History is written after an operation completes.
- Settings save when you press **Save changes**; theme previews immediately, but
  the language and all other preferences are persisted on save. If the interface
  stays in English, open **Settings → Appearance**, choose **العربية** from
  **Interface language** and press **Save changes**.
- Corrupt JSON files are ignored and defaults are restored. Check the log.

## Reset the app

Delete or rename:

```
%APPDATA%\Toolkit\settings.json
%APPDATA%\Toolkit\history.json
%APPDATA%\Toolkit\window-state.json
```

Toolkit recreates them on the next launch. Generated files are not deleted.

## Collect diagnostics

- **About → System information → Copy**.
- **Settings → Application data → Log file**.
- Include the Toolkit version, Electron version, Windows version and exact error
  text when reporting a problem.
