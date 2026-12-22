# Contributing to Retune

Thank you for helping build **Retune**.

## Principles

1. Preserve official provider infrastructure — never add DRM bypasses, unauthorized stream extractors, default ad-blocking, or hidden credential collectors.
2. Keep modifications optional and recoverable (`Safe Mode` and `Restore Official Interface` must always work).
3. Community-supplied synchronized lyrics must continue working without mandatory AI models or GPU runtimes.
4. Keep `native/retune-core` zero-dependency and thoroughly audited.
5. Never commit personal filesystem paths, credentials, cookies, evaluation recordings, external model weights, or proprietary GPU runtime DLLs.

## Local Workflow

```powershell
npm ci
npm run build:native   # optional: builds retune-core and retune-neural
npm run test:all       # runs Rust core, Rust neural, and Node test suites
npm start              # launches Retune locally
```

## Pull Request Checklist

- [ ] `npm run test:all` (or `npm test` for JS-only changes) passes.
- [ ] New adapters declare honest capabilities (`audioProcessing: false` for DRM-protected media).
- [ ] No hardcoded secrets, personal paths, external weights, or proprietary binaries.
- [ ] Docs updated under `docs/` when adding public formats, IPCs, or settings.
