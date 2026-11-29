# Installation

Toolkit is a Windows desktop application. It runs from source with Node.js, or
from a packaged build produced with `electron-builder`.

## Requirements

| Component | Requirement |
| --- | --- |
| Operating system | Windows 10 or 11, x64 |
| Node.js (from source) | 22.12 or newer (required by Electron 45) |
| npm | 10 or newer |
| Disk space | ~400 MB for dependencies and build output |
| Optional | ConfuserEx2 CLI for .NET protection |

## Run from source

1. Install [Node.js](https://nodejs.org/) (LTS).
2. Open a terminal in the Toolkit folder.
3. Install dependencies:

   ```bat
   npm install
   ```

4. Start the app:

   ```bat
   npm start
   ```

You can also double-click `run.bat`. For a console-free launch, use
`run-silent.bat` (which calls `run.vbs`).

> If PowerShell blocks `npm.ps1`, use `npm.cmd` instead — for example
> `npm.cmd install` and `npm.cmd start`.

## First launch

On first launch Toolkit creates:

```
%APPDATA%\Toolkit\
  settings.json
  history.json
  window-state.json
  logs\toolkit.log
```

The default output folder is `Documents\Toolkit`. Change it in
**Settings → Output and files**.

## Optional: ConfuserEx2 for .NET

Toolkit does not bundle ConfuserEx2 because it is GPL-3.0 software. To enable
.NET protection:

1. Download a ConfuserEx2 release from
   <https://github.com/mkaring/ConfuserEx/releases>.
2. Extract it somewhere permanent.
3. In Toolkit, open **Settings → Code protection**.
4. Browse to `Confuser.CLI.exe` and save.
5. In **Code Protection**, choose a folder containing compiled assemblies
   (`bin\Release\net8.0`, `publish`, etc.).

If the tool is not configured, Toolkit still generates a `.crproj` file and
reports that external tooling is required. It never silently claims success.

## Uninstalling

- Portable/source copy: delete the Toolkit folder and, if desired,
  `%APPDATA%\Toolkit`.
- Installed build: use **Settings → Apps → Installed apps** in Windows, then
  remove the `%APPDATA%\Toolkit` folder to clear preferences and history.

Toolkit never deletes user-generated files outside its own data folder.
