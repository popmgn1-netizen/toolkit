# Modules

## Image → ICO

Converts raster or vector artwork into a Windows ICO file.

### Input

- PNG, JPEG, WebP, BMP, GIF, SVG, TIFF/TIF and AVIF.
- Multiple files can be imported at once; each becomes a source in the left
  panel.
- TIFF is decoded in the main process with `utif`. Other formats are decoded by
  the Chromium canvas in the renderer (including SVG).

### Editing

- **Crop** — drag on the preview to select a region; drag the handles to adjust.
  The crop applies to every exported resolution.
- **Fit** — contain the whole image, optionally with padding.
- **Fill** — cover the square and crop overflow.
- **Center** — place the image at 1:1 and crop around it.
- **Alignment** — center, edges and corners.
- **Background** — transparent or a chosen solid colour.

### Output

- Standard sizes: 16, 24, 32, 48, 64, 128, 256 px.
- Custom sizes: whole numbers from 1 to 256.
- ICO entries use 32-bit BMP/DIB for sizes below 256 and PNG for 256 px.
- Single ICO export, batch ICO export, and per-size PNG previews.
- Naming templates support `{name}` and `{size}`.
- Batch writes are atomic and check for conflicts first when overwrite
  confirmation is enabled.

### History

Every successful export records the source path, output path, resolutions,
byte size and duration. File contents are never stored.

---

## EXE Icon Changer

Reads and replaces `RT_GROUP_ICON` / `RT_ICON` resources in Windows PE files.

### Inspection

- Validates the DOS/PE headers and the resource section.
- Reports architecture (x86, x64, ARM64, ARM), file size, the raw PE header
  checksum (displayed as metadata, not computed or verified) and Authenticode
  certificate presence.
- Reads product name, description, company and version strings when available.
- Lists every icon group with language, image count and per-image dimensions,
  bit depth and preview.

### Extraction

- Extracts the selected group as a valid ICO without re-encoding the images.
- Uses the standard save dialog and writes atomically.

### Replacement

- The imported ICO is validated: header, directory bounds, entry count and
  maximum 256×256 dimensions.
- All groups can be replaced, or only checked groups. Language IDs are
  preserved.
- If the executable has no icon group, a new group is created.
- **Save a new copy** opens a save dialog and writes a new file. The original is
  untouched.
- **Modify in place** requires a confirmation checkbox and writes atomically. A
  timestamped backup is created next to the original when automatic backups are
  enabled in Settings.
- A generated file is re-parsed before writing; if verification fails, nothing
  is written.
- Signed executables are flagged. Windows will no longer trust the signature
  after resource changes.

---

## Code Protection

A transparent, documented protection pipeline. It is not a packer, crypter or
anti-analysis tool.

### Detection

- **JavaScript/Node** — `package.json` present and at least one `.js`, `.mjs` or
  `.cjs` file. Framework hints (Electron, React, Vue, Next.js, Express,
  TypeScript) and package manager are reported.
- **.NET** — `.csproj`, `.fsproj`, `.vbproj` or `.sln` present, plus compiled
  assemblies under `bin`, `Release`, `publish`, `out` or `dist`.
- **Unsupported** — Go, Rust, C/C++, Python, Java/Kotlin, Ruby and unknown
  projects are identified with an explanation. No protection is attempted.

### JavaScript options

| Option | Effect |
| --- | --- |
| String array | Moves literals into an encoded lookup table |
| Encoding | Base64, RC4 or none |
| Control-flow flattening | Restructures branches (slower output) |
| Dead-code injection | Adds unreachable code |
| Split strings | Breaks literals into chunks |
| Numbers to expressions | Replaces numeric constants |
| Self-defending | Makes formatting tampering break the code |
| Rename globals | Renames top-level identifiers |
| Transform object keys | Obfuscates property names |
| Skip minified files | Copies `*.min.js` unchanged |
| Exclude patterns | Comma-separated globs against relative paths |

The service copies the project first, then obfuscates each JavaScript file in
the copy. Non-JavaScript files are copied unchanged. Files larger than 12 MB and
files containing `@toolkit-ignore` are skipped. Failures are reported per file;
the report records protected, skipped and failed files.

Output includes `toolkit-protection-report.json`.

### .NET

Toolkit generates `toolkit-confuser.crproj` with modules and a protection rule
preset:

- **Minimum** — rename, control flow, constants
- **Normal** — adds proxy and resource protection
- **Maximum** — uses dynamic resource encoding

It then runs the explicitly configured `Confuser.CLI.exe` with that
configuration; Toolkit does not search `PATH` or execute an unconfigured tool.
Exit code and output artifacts are verified before success is reported. If the
CLI is not configured, the result is `tool-required`, the configuration stays in
the output folder, and no protection is claimed.

ConfuserEx2 is GPL-3.0 and is not bundled. Anti-tamper, anti-debug and similar
protections are intentionally not enabled.

### Cancellation and logs

- Cancellation stops the loop after the current file, or terminates the
  ConfuserEx child process.
- Progress and log events are streamed over `operation:progress` and
  `operation:log`, filtered by operation ID.
- History records the module, action, status, output paths, counts and duration.

---

## Dashboard, History, Settings

- **Dashboard** — greeting, quick actions, statistics, recent files, recent
  operations and module status.
- **History** — filter by module, status and free text; inspect metadata and
  paths; reveal outputs; remove entries; clear by scope with confirmation.
- **Settings** — interface language (English or Arabic with RTL layout), theme,
  motion, output folder, startup page, overwrite and backup behaviour, ICO
  defaults, naming templates, history limits, ConfuserEx path and data/log folder
  shortcuts.
