# Local Markdown

Local Markdown is a Windows desktop Markdown viewer that wraps `md-reader` in Electron 45.5.0 with a native C# launcher. It opens local Markdown and plain-text files in a single-instance multi-window shell with live reload, a directory and outline sidebar, diagram pan/zoom, and per-user Windows file associations.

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
| **Desktop shell** | [Electron](https://www.electronjs.org) `45.5.0` | Window host, `local-md://` protocol, `chrome.*` shim, single-instance multi-window |
| **Language** | [TypeScript](https://www.typescriptlang.org) `^5.7.3` | Strict ESM main process and isolated CJS preload compilation |
| **Diagrams** | [Mermaid](https://mermaid.js.org) `^11.17.2` / `@mermaid-js/layout-elk` `^0.2.3` | Lazy-loaded diagrams and ELK orthogonal layout with schematic wire-crossing jump arcs |
| **Bundler** | Webpack 5 / `esbuild-loader` (via `md-reader`) | Bundles the `content.js` entry and async diagram chunks |
| **Markdown engine** | `markdown-it` / KaTeX / `highlight.js` / `@viz-js/viz` (via `md-reader`) | GFM, math, syntax highlighting, and lazy-loaded Graphviz WASM |
| **Windows integration** | C# / .NET Framework 4.x / PowerShell | `local-markdown.exe` launcher, `.ico` generation, per-user `.md` file association |

## How it extends md-reader

### Stack-based additions

- **Electron protocol and extension shim.** Registers a `local-md://` protocol handler and a `chrome.*` storage/runtime shim so the `md-reader` content bundle runs inside Electron without Chrome extension APIs.
- **Lazy Mermaid v11 with ELK layout.** Loads Mermaid and `@mermaid-js/layout-elk` on demand only when a document contains Mermaid blocks, adding schematic wire-crossing jump arcs for orthogonal ELK edges.
- **Lazy Graphviz WASM.** Aliases `@viz-js/viz` to a dynamic-import shim so the Graphviz WASM binary loads only when a document renders a DOT block.
- **Native C# launcher.** `local-markdown.exe` spawns Electron without a console window and passes file arguments through; Electron's single-instance lock hands them off to any running window.

### Custom desktop additions

- **Window chrome and sidebar.** Inset rounded window rim paired with a resizable Files and Outline sidebar showing the active directory tree alongside document headings.
- **In-place navigation and live reload.** Zero-flicker in-place document swap with back/forward history and automatic live reload via file watching.
- **Diagram and image viewers.** Pan, zoom, and fullscreen controls on rendered diagrams, plus a multi-image lightbox gallery for document images.
- **Search and tables.** Floating `Ctrl+F` find bar with match stepping and bounded, focusable wide tables.
- **File handling and persistence.** File and folder drag-and-drop (ignoring folders without Markdown files), per-user `.md`, `.markdown`, `.mkd`, and `.mdx` Windows file associations (plus `.txt` viewing), auto/light/dark theme sync, and atomic persistence of reader settings, recent files, sidebar tab, and last open directory in `%AppData%\Local Markdown\state.json`.

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open file dialog |
| `Ctrl+F` | Open find bar (`Enter`/`F3` next, `Shift+Enter`/`Shift+F3` previous, `Esc` close) |
| `Ctrl+W` | Close current window |
| `Ctrl+R` / `F5` | Reload active document |
| `Ctrl+=` / `Ctrl+-` / `Ctrl+0` | Zoom in, zoom out, reset zoom |
| `Alt+Left` / `Alt+Right` | Navigate document history back and forward |
| `Alt+Shift+T` | Toggle light and dark theme |
| `Alt+Shift+C` | Toggle centered layout |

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
   - `scripts/webpack.reader.cjs`: Webpack overrides extending `md-reader/build/webpack.prod.js` with desktop Mermaid, table/front-matter, and lazy Graphviz aliases.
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
