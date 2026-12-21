# Local Markdown

Local Markdown is a Windows desktop Markdown viewer that wraps `md-reader` in Electron 45.5.0 with a native C# launcher. It opens local Markdown and plain-text files with live reload, a directory and outline sidebar, diagram pan/zoom, and per-user Windows file associations.

<p align="center">
  <img src="git-diff-light.png" alt="Local Markdown in light mode showing sample Git changes above the E2E architecture diagram">
</p>

## md-reader

Local Markdown builds on [md-reader](https://github.com/md-reader/md-reader) as an unmodified git submodule. The submodule provides the `markdown-it` rendering pipeline: GitHub Flavored Markdown, KaTeX math, `highlight.js` syntax highlighting, table of contents generation, alerts, task lists, footnotes, emoji, and Graphviz DOT diagrams.

## Project structure

```text
local-markdown/
├─ src/
│  ├─ *.ts                 # Main process, local-md:// protocol, find bar, shortcuts, preload, state, file watcher, window rim
│  ├─ empty/               # Empty-window landing page, floating find bar, shared UI helpers
│  └─ reader/              # Sidebar, diagram pan/zoom, image lightbox, in-place swap, desktop CSS
├─ scripts/                # Reader webpack config, Mermaid/Graphviz/table shims, CSS/font build, icon generator, Electron finalizer
├─ tools/                  # C# launcher source and Windows file association script
├─ md-reader/              # Upstream git submodule (unmodified)
├─ dist/                   # Compiled main/preload bundles, reader assets, async chunks
├─ build_binary.bat        # Compiles local-markdown.exe via system csc.exe
├─ .exclusion-config       # Submodule sparse-checkout exclusion list for md-reader
└─ package.json
```

## Stack

| Layer | Technology | Role |
|---|---|---|
| **Desktop shell** | [Electron](https://www.electronjs.org) `45.5.0` | Hosts multiple windows in one app instance and serves files over `local-md://` |
| **Language** | [TypeScript](https://www.typescriptlang.org) `^5.7.3` | Type-checks the ES module main process and isolated CommonJS preload in strict mode |
| **Markdown engine** | `markdown-it`, KaTeX, `highlight.js` (via `md-reader`) | Renders Markdown, math, and syntax-highlighted code |
| **Diagrams** | [Mermaid](https://mermaid.js.org) `^11.17.2`, `@mermaid-js/layout-elk` `^0.2.3`, `@viz-js/viz` (via `md-reader`) | Renders Mermaid with ELK layout and Graphviz with WebAssembly |
| **Git diff** | Git, `diff` `^9.0.0`, `dompurify` `^3.5.1` | Sanitizes the rendered `HEAD` revision and compares it with the open document |
| **Bundler** | Webpack 5, `esbuild-loader` (via `md-reader`) | Bundles `content.js` and the on-demand chunks |

## How it extends md-reader

### Stack-based additions

- **Electron protocol and extension shim.** Electron serves documents and reader assets over `local-md://`. Before `content.js` loads, the app installs the `chrome.*` storage, messaging, and localization APIs that `md-reader` uses.
- **Lazy Mermaid v11 with ELK layout.** The reader loads Mermaid and `@mermaid-js/layout-elk` on demand, draws jump arcs at orthogonal edge crossings, and caches SVGs by source and theme.
- **Lazy Graphviz WASM.** Webpack aliases `@viz-js/viz` to a loader that imports Graphviz on demand and reuses one renderer for all DOT diagrams on the page.
- **Native C# launcher.** `local-markdown.exe` starts Electron without a console window. Electron's single-instance lock forwards file arguments to the running app.

### Custom desktop additions

- **Window chrome and sidebar.** A rounded inset frame surrounds the reader and its resizable sidebar with Files and Outline tabs.
- **In-place navigation and live reload.** The reader tracks which files you visit for back and forward navigation. Saved edits appear in place without adding history entries.
- **Git views.** With Git on `PATH`, the ± button beside Toggle raw highlights staged and unstaged changes against `HEAD`. The clock button shows the last committed version. Click either active button again to return to the modified file. Neither view changes the file on disk.
- **Diagram and image viewers.** Mermaid and Graphviz diagrams support pan, zoom, and fullscreen viewing. The image gallery includes thumbnails, zoom, and rotation.
- **Search and tables.** `Ctrl+F` opens a floating find bar. Wide tables scroll horizontally within the page.
- **File handling.** The app accepts dropped files and folders and supports per-user Windows associations for `.md`, `.markdown`, `.mkd`, and `.mdx`.
- **Single instance mode.** By default, opening a different file from Explorer or the command line opens a separate window. Turn on Single instance mode on the landing page or in the sidebar footer to reuse the last active window. If the file is already open, the app focuses its window.
- **Preferences.** The app saves reader settings, recent files, the selected sidebar tab, and the last folder in `%AppData%\Local Markdown\state.json`.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open a file |
| `Ctrl+W` | Close the window |
| `Ctrl+R` or `F5` | Reload the document |
| `Alt+Left` / `Alt+Right` | Go back / forward |
| `Ctrl+F` | Open the find bar |
| `Enter` or `F3` | Find the next match |
| `Shift+Enter` or `Shift+F3` | Find the previous match |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in / out / reset |
| `Alt+Shift+T` | Switch between light and dark themes |
| `Alt+Shift+C` | Toggle the centered layout |
| `Left` / `Right` | View the previous / next image in the gallery |
| `+` / `-` / `0` | Zoom in / out / reset in the gallery |
| `R` | Rotate the image clockwise |
| `Esc` | Close the find bar or gallery, or exit an expanded diagram |

## Building

Requires [Node.js](https://nodejs.org/) with `npm` on Windows. `scripts/build-reader.mjs` uses `pnpm` when installed and falls back to `npx --yes pnpm@9` otherwise.

```bash
git clone --recursive <repo-url>
npm install
npm run build        # Build md-reader bundle and compile Electron TypeScript into dist/
npm start            # Launch Electron against compiled dist/
npm run dev          # Rebuild Electron TypeScript and launch
npm run typecheck    # Typecheck main and preload without emitting files
```

### Native launcher and file associations

Compile `local-markdown.exe` using the system .NET Framework `csc.exe`:

```cmd
npm run build:binary
```

Or run `build_binary.bat` directly.

Register or remove per-user Windows file associations for `.md`, `.markdown`, `.mkd`, and `.mdx` from the app's landing page or sidebar footer, or via PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File tools/register_file_assoc.ps1
powershell -ExecutionPolicy Bypass -File tools/register_file_assoc.ps1 -Uninstall
```

## Pulling upstream md-reader updates

1. **Inspect and update the submodule.** Fetch `md-reader` and review incoming commits before advancing the pinned commit:
   ```bash
   git -C md-reader fetch origin
   git -C md-reader log --oneline HEAD..origin/main
   git submodule update --remote md-reader
   ```
   To target a specific release instead, check out its tag inside `md-reader/`.
2. **Verify integration hooks.** Confirm these downstream touchpoints still align with upstream:
   - `scripts/webpack.reader.cjs`: Webpack overrides extending `md-reader/build/webpack.prod.js` with desktop Mermaid, table/front-matter, and lazy Graphviz, `highlight.js`, and KaTeX aliases.
   - `scripts/build-reader.mjs`: Bundle staging, `local-md://` font URL rewrites, image `width`/`height` reset stripping, logo copies, and `icon.ico` generation.
   - `src/reader/` and `src/main.ts`: Desktop UI scripts, CSS overrides, and runtime message/storage shims targeting upstream DOM selectors and actions.
   - `.exclusion-config`: Sparse-checkout exclusion list for omitting non-build paths from `md-reader/` when sparse checkout is configured manually.
3. **Rebuild and smoke-test.** Refresh submodule dependencies if `md-reader/package.json` changed, rebuild, and typecheck:
   ```bash
   npm run setup:reader   # Only when md-reader/package.json changed
   npm run build
   npm run typecheck
   ```
   Watch the build output for warnings, then launch `npm start` on a document with Mermaid, Graphviz, and images since `npm run typecheck` only checks main and preload TypeScript.

## Chrome Web Store parity

The published [Markdown Reader](https://chromewebstore.google.com/detail/markdown-reader/medapdbncneneejhbgcjceippjlfkmkg) 3.x Chrome Web Store extension ships features absent from the public `md-reader` repository ([md-reader.github.io](https://md-reader.github.io/)), including pan/zoom diagram controls, the multi-image lightbox gallery, and `@md-reader/theme` 2.x `<img>` sizing rules.

Local Markdown uses [REA](https://github.com/morluto/rea) (`reverse-engineer-anything`) against the published Chrome Web Store package to inspect those behaviors and re-implement them inside `src/reader/` and `scripts/`, keeping the `md-reader/` submodule unmodified.

## License

Licensed under [MIT](LICENSE).
