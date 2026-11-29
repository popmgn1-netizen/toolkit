# Limitations

Toolkit is honest about what it can and cannot do. These limitations are
intentional, not hidden failures.

## General

- Windows-focused. PE resources and ICO output target Windows. The UI runs on
  other platforms in development, but EXE editing is only meaningful on Windows.
- No cloud processing, accounts, sync or telemetry. Everything is local.
- No automatic updates.
- The interface is available in English and Arabic. Choose the language in
  **Settings → Appearance → Interface language** and save; the change applies
  immediately and is remembered on the next launch. RTL layout is applied for
  Arabic.

## Image → ICO

- Maximum icon dimension is 256×256, the Windows ICO limit.
- Sizes below 256 use 32-bit BMP/DIB entries; 256 px uses PNG. Very old Windows
  versions may not render PNG entries, but Windows Vista and newer do.
- SVG rendering depends on Chromium's SVG support. External fonts, scripts and
  remote images inside SVG files are not loaded.
- Very large images are rejected (96 MB limit) to keep memory use predictable.
- Animated GIF/WebP/AVIF sources use the first frame.
- Crop and fit are applied in the renderer; output quality depends on the
  source resolution. Upscaling small artwork cannot invent detail.

## EXE Icon Changer

- Works only on valid PE files (EXE, DLL, SCR, CPL, OCX). Resource-only DLLs and
  unusual packers may fail.
- Replacing resources invalidates Authenticode signatures. Toolkit warns but
  cannot re-sign files.
- The certificate table is not preserved in the generated output. This is
  expected: resource changes invalidate the signature anyway.
- Toolkit does not edit other resource types (version info, manifests, strings).
- In-place editing can fail if the file is in use, read-only or protected by
  Windows Resource Protection. Save a copy instead.
- Only icon groups and their images are replaced. Cursor resources and
  non-standard icon formats are not edited.
- Extract writes a standard ICO from the selected group. It does not merge
  groups from multiple files.
- Icon cache behaviour is controlled by Windows Explorer, not Toolkit.

## Code Protection

Obfuscation raises the cost of reverse engineering. It is **not encryption** and
cannot make code impossible to analyse. Determined attackers can still study the
output.

### JavaScript

- TypeScript and other compile-to-JavaScript sources must be built first.
- Bundlers, native add-ons, dynamic `eval`, `Function` constructors, dependency
  injection and reflection-heavy libraries can break under obfuscation.
- Self-defending output is intentionally fragile with respect to formatting.
- Renaming globals or transforming object keys can break code that exchanges
  data with other systems.
- Files over 12 MB are copied unchanged.
- Files containing `@toolkit-ignore` are copied unchanged.
- Obfuscated code may be larger and slower. Stack traces become less readable.
- Source maps are not generated.
- Toolkit does not minify, bundle or transpile; it obfuscates existing files.

### .NET

- Requires ConfuserEx2, which is GPL-3.0 and installed separately. Toolkit does
  not bundle it.
- Toolkit protects compiled assemblies, not source code. Build in Release mode
  first.
- ConfuserEx output can break reflection, serialization, single-file publishing,
  trimming and some UI frameworks. Test thoroughly.
- Anti-tamper, anti-debug and similar protections are intentionally not enabled.
- Toolkit does not sign, pack or merge assemblies.
- If ConfuserEx fails, Toolkit reports the exit code and keeps the log; it does
  not retry silently.

### Other project languages

- Go, Rust, C/C++, Python, Java/Kotlin, Ruby and unknown projects are detected
  and explained. Toolkit does not automate vendor-specific or commercial
  protectors.
- Native binary hardening (LTO, symbol stripping, control-flow integrity) is a
  compiler/toolchain concern, not something this app performs.

## History and settings

- History stores metadata only (paths, sizes, counts, messages). It cannot
  restore deleted files or undo an executable edit; use the backup created for
  in-place changes when automatic backups are enabled.
- Clearing history is permanent.
- Settings are stored as JSON without encryption. They contain no secrets.
- Arabic translations cover the desktop interface. Raw log messages,
  stack traces, file paths and tool-generated output stay in their original
  language so diagnostics remain exact.
- Recent-file entries may point to files that have since been moved or deleted.

## Packaging

- Builds are unsigned by default. Windows SmartScreen may warn.
- Installer availability depends on `electron-builder` targets and host
  architecture.
- The packaged app requires the same Windows version support as Electron 45.

## Legal and ethical use

Use Toolkit only on files you own or are authorised to modify. Replacing icons
or obfuscating code does not grant rights to redistribute someone else's
software. Respect software licenses, including GPL-3.0 obligations if you
redistribute ConfuserEx2 itself.
