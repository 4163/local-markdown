# Guidelines

Coding standards, architecture rules, and agent workflow.

## Code guidelines
- **Self-documenting code.** Write code that reads clearly on its own. Use descriptive names and flat control flow (early returns over multi-layer nesting). Keep comments minimal and concise. Reserve them for *why*, non-obvious constraints, and maintained module invariants. A short local heading is fine when a file needs to explain an ownership, lifecycle, or persistence rule. Do not add commentary that merely narrates the code.
- **Measure twice, cut once.** Read the surrounding code, verify assumptions, and trace downstream impact before editing so changes land cleanly on the first pass. Prefer small, deliberate changes over broad refactors.
- **Reuse existing helpers.** Before writing new logic, search the codebase for an existing helper that already does the job. Prefer intuitive shared helpers over inlining repeated lines of code for identical operations. If a change duplicates logic across callsites, extract it into a shared helper instead.
- **Work in logical slices.** Prioritize small, precise code changes rather than big blocks to prevent tooling and scope failures, especially during large refactors. Be surgical!
- **YAGNI.** Do not add abstractions, features, or complexity without a clear need.

### Performance first
Avoid dynamic evaluations and allocations in hot paths. Cache aggressively.

## Agent behavior
- Read every rule and referenced skill(s) before proceeding with the session, then confirm adherence.
- Apply `.agents/skills/unslop/SKILL.md` to all writing: docs, prompts, comments, and user-facing copy.
- For documentation edits, write current state only: no change history, migration logs, or "we now..." commentary. Replace stale lines instead of appending clarifications. Trim, split, merge, or reshape sections when text grows dense.

### Guardrails
- **No automated git commits.** Never execute git commit commands or automate commits unless explicitly instructed. The user handles all commits manually or through the commit pipeline.
- **Downstream safety.** When modifying shared code, schemas, configs, or interfaces, trace downstream callers and verify they still work with real checks (typechecks, targeted tests, or runtime runs) rather than speculation.
- **Keep modules decoupled.** Structure code around clean boundaries and extract a focused module when a file outgrows one responsibility rather than letting monoliths accumulate. Avoid unrelated file moves or renames outside the task scope.
- **Preserve behavioral contracts.** Refactors must not alter existing UX or functional behavior, return types, or persisted schemas without a clear UX or performance win. When a contract must change, update all callers and stored-data handling together.
- **Targeted testing.** Run only tests and fast type or syntax checks covering the changed surface during iteration, not the full suite. If no test covers the change, skip unrelated suites. Reserve full suite runs for final verification.
- **No new test harnesses during implementation.** Do not create new test suites or harnesses while implementation is in progress. Runtime tests carry higher value because harnesses written against incomplete code are fragile and waste time. Edit existing tests only when a change breaks them. Running existing test suites, typechecks, or ad-hoc runtime checks to debug active work is allowed.
- **No premature finalization.** Never declare work done, implemented, or complete until the user explicitly says so. Do not write completion summaries or treat a slice as finished on your own.

## Architecture rules

Keep the `md-reader/` submodule unmodified and route desktop extensions through `src/reader/`, `src/main.ts`, `src/preload.ts`, and `scripts/`:

- **Bootstrap order and content type.** `src/protocol.ts` serves viewable files as `text/plain; charset=utf-8` to match `CONTENT_TYPES` in `md-reader/src/shared/index.ts`. `buildReaderBootstrapScript` in `src/main.ts` must install `window.chrome` before `content.js` evaluates because `md-reader/src/core/storage.ts` reads `chrome.storage.local` at module load.
- **In-place swap hook.** `applySwappedContent` in `src/preload.ts` and `src/reader/swap.js` rely on the `toggleRefresh` and `fetch` message flow in `md-reader/src/main.ts` to re-render without a page reload.
- **Reader bundle rewrites and diagram shims.** `scripts/webpack.reader.cjs` aliases `@md-reader/markdown-it-mermaid` to `scripts/mermaid-plugin.mjs`, `markdown-it-multimd-table` to `scripts/multimd-table-plugin.mjs`, `@viz-js/viz` to `scripts/viz-lazy.mjs`, `highlight.js` to `scripts/hljs-lazy.mjs`, and `katex` to `scripts/katex-lazy.mjs`. `GRAPHVIZ_SOURCE_PREFIX` in `scripts/mermaid-plugin.mjs` must match `md-reader/src/core/graphviz.ts`, `scripts/viz-lazy.mjs` assumes upstream only imports `instance` from `@viz-js/viz`, `scripts/hljs-lazy.mjs` assumes upstream highlights via `getLanguage`/`highlight` and falls back to `<code class="hljs ${lang}">`, and `IMG_RESET_RE` in `scripts/build-reader.mjs` depends on `@md-reader/theme` 1.x's image reset rule in `content.css`.
- **DOM, message, and theme hooks.** `ACTION_MAP` and `PRE_HIDE_CSS` in `src/main.ts`, `src/reader/` scripts, and `src/reader/overrides.css` depend on `body.md-reader`, `.md-reader__side`, `article.md-reader__markdown-content`, `.md-reader__btn--code-toggle`, `.md-reader__btn`, `pre.md-reader__graphviz`, and `data-md-reader-theme`. Reconcile overrides if upstream changes those selectors or ships competing diagram pan/zoom or image-viewer controls, and note that `npm run typecheck` excludes `src/reader/*.js`.
