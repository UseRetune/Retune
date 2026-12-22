# Retune Plugin SDK & Scripting

Retune supports two extension layers in `src/core/sdk-runtime.js`:

1. **Retune Plugins (`retune.plugin.v1`)**: Directory packages containing `manifest.json` and an entry JS file exporting `(retune) => disposeFn`.
   - Scoped strictly by `targetApps` and `origins`.
   - Global (`"*"`) plugins require explicit global user consent (`confirmGlobal: true`).
   - API provided to plugins: `retune.addStyle(css)`, `retune.registerShortcut(combo, fn)`, `retune.toast(msg)`, `retune.storage.get/set(key, val)`.
2. **User Scripts**: Scoped JavaScript snippets targeting specific apps/origins, executed with `retune` SDK handle and automatic cleanup on disable or navigation.

## Trust & Isolation
- Plugins/scripts execute inside the targeted tab's page context and are isolated **between different applications and sessions** (a YouTube Music plugin never loads into X or Instagram).
- Safe Mode (`Ctrl+Shift+S` or `--safe-mode`) prevents all plugins and scripts from running.
- Repeated runtime errors (`>= 3`) auto-disable the failing extension.
