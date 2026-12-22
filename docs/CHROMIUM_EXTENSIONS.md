# Chromium Extension Compatibility (MV2 & MV3)

Retune keeps three extension concepts strictly separated:

1. **Retune Native SDK Plugins & Scripts** (`src/core/sdk-runtime.js`): Built for Retune’s capability API, Studio regions, and semantic hooks.
2. **Retune’s Own External Browser Extension** (`manifest.json` / `src/extension/background.js`): Standalone Chrome/Edge MV3 companion extension.
3. **Third-Party Chromium Extensions (MV2 & MV3)** (`src/core/chromium-extension-manager.js` & `src/desktop/chromium-ext-host.js`): User-authorized external Chrome/Edge extensions running inside Retune Desktop.

---

## Architecture & Security Model

- **Sandboxed Extension Renderer (`retune-ext://`)**: Enabled MV2 background scripts/pages and MV3 service workers run inside hidden `BrowserWindow` hosts configured with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`.
- **Archive Hardening**: `.zip` and `.crx` (CRX2 & CRX3) packages are unpacked via a pure-Node ZIP parser enforcing:
  - Zip Slip traversal rejection (`..`, absolute paths, drive letters)
  - POSIX symlink entry rejection
  - Per-file (20 MB), total extracted (60 MB), archive (25 MB), and entry-count (1,500) caps
- **Disabled Until Explicitly Assigned**: Newly installed extensions start **disabled** with zero assigned applications (`allowedAppIds: []`). An extension enabled for YouTube Music **never** injects content scripts, storage access, or `tabs.query` visibility into Instagram, X, or isolated apps.
- **Honest Execution Risk**: Just as in desktop Chrome, any content script granted access to an authenticated page shares that page’s DOM realm. Retune enforces explicit per-app assignment and reports elevated permissions (`<all_urls>`, `webRequest`) upfront.

---

## Honest MV2 / MV3 API Compatibility Matrix

| API / Surface | MV2 Status | MV3 Status | Scope & Notes |
| --- | --- | --- | --- |
| `manifest.json` (`manifest_version`) | Supported (v2) | Supported (v3) | Validated locally before extraction |
| `background.scripts` / `background.page` | Supported | N/A | Hosted in sandboxed `retune-ext://` renderer |
| `background.service_worker` | N/A | Supported | Hosted in sandboxed `retune-ext://` renderer (`module` supported) |
| `content_scripts` (JS & CSS + `matches` / `exclude_matches`) | Supported | Supported | Isolated per-extension `(chrome, browser)` IIFE wrapper |
| `chrome.runtime` (`id`, `getManifest`, `getURL`, `sendMessage`, `onMessage`, `onInstalled`) | Supported | Supported | Bidirectional background <-> content/popup messaging |
| `chrome.storage.local` & `chrome.storage.sync` + `onChanged` | Supported | Supported | Isolated per-extension JSON persistence on local disk |
| `chrome.browserAction` / `chrome.action` + `default_popup` + Badge | Supported | Supported | Dedicated sandboxed popup window & Chrome bar badge |
| `options_page` / `options_ui` | Supported | Supported | Sandboxed options `BrowserWindow` |
| `chrome.tabs.query` & `chrome.tabs.sendMessage` | Emulated (App-Scoped) | Emulated (App-Scoped) | Sees ONLY tabs belonging to authorized `allowedAppIds` |
| `chrome.alarms` & `chrome.contextMenus` & `chrome.i18n` | Supported / Emulated | Supported / Emulated | Local timer & `_locales` lookup |
| `chrome.webRequest` | Emulated (Origin-Scoped) | Legacy hook | Restricted to authorized app sessions & declared URL patterns |
| `debugger`, `proxy`, `nativeMessaging`, `identity`, `declarativeNetRequest`, `tabCapture`, `desktopCapture`, `history`, `bookmarks` | Unsupported | Unsupported | Flagged honestly during compatibility audit & safely ignored |

---

## Why Custom Host Instead of Electron `session.extensions.loadExtension` Only?

Electron 45 (Chromium 156) deprecated legacy Manifest V2 extensions in Chrome’s native extension loader and binds extensions across an entire `Session` partition rather than individual Retune application profiles. Retune’s `ChromiumExtensionHost` supports both MV2 and MV3 cleanly while isolating storage, messaging, and tab visibility strictly per authorized app.
