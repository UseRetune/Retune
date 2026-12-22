# Compatibility & Troubleshooting

## Controlled Degradation
Provider DOM updates can break specific region selectors. Retune isolates selectors inside `src/adapters/*.js` and reports matched vs. missing regions via `runDiagnostics()` in the **System** inspector tab.

## Recovery Checklist
1. **Layout broken or controls hidden?** Press `Ctrl+Shift+0` or click **Restore Official Interface** in the System inspector.
2. **Plugin or script breaking a page?** Press `Ctrl+Shift+S` or launch `npm run start:safe` (`--safe-mode`) to disable all extensions, themes, and layout rules.
3. **Authentication issue on a specific app?** Open System inspector -> **Clear Session Cookies** for that app's isolated session without affecting other apps.
4. **Self-hosted or local development apps?** Retune allows HTTPS apps on custom ports (including `:8080`) and loopback `http://localhost` / `http://127.0.0.1` apps; remote non-loopback `http://` remains blocked by security policy.
