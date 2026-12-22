# Deploying the Official Retune Showcase Website (`https://retune.p8.lc`)

The `website/` directory (also packaged standalone as `dist-first-light/Retune-Website-v0.0.1.zip`) is a **pure static website** with zero Node.js server, database, build step, external font CDNs, cookies, or analytics. It is completely excluded from `Retune.exe` / `app.asar`.

## 1. Contents

- `index.html` — Main showcase landing page (canonical URL `https://retune.p8.lc/`).
- `styles.css` — Self-contained Champagne Noir stylesheet using local variable fonts.
- `main.js` — Mobile menu, clipboard copy helper, and release-state hydration.
- `release-meta.js` — Single centralized release configuration file.
- `404.html` — Clean static 404 fallback page.
- `robots.txt`, `sitemap.xml` — Search engine metadata for `https://retune.p8.lc/`.
- `assets/fonts/` — Local SIL OFL 1.1 fonts (`Plus Jakarta Sans`, `Inter`, `Geist Mono` + `LICENSES.md`).
- `assets/brand/` — SVG mark, wordmark, `favicon.ico`, `apple-touch-icon.png`, `icon-512.png`, `og-card.png`.
- `assets/screenshots/` — Genuine, rights-clean captures of Retune's own UI (`retune-resonance-studio.png`, `retune-neural-spatial.png`, `retune-launcher-shell.png`, `retune-chrome-studio.png`).

## 2. Static Hosting Options

Upload the contents of `website/` (or extract `Retune-Website-v0.0.1.zip`) to any HTTPS static host:

- **Cloudflare Pages / Netlify / Vercel Static / GitHub Pages:** Point root directory to the extracted folder (build command: *none*, output directory: `/`).
- **Nginx / Caddy / S3 + CDN:** Serve `index.html` as directory index and `404.html` for HTTP 404 responses.

### Recommended Response Headers

```text
Content-Security-Policy: default-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
Cache-Control: public, max-age=3600       (for HTML/JS/CSS)
Cache-Control: public, max-age=31536000, immutable   (for assets/fonts/* and assets/brand/*)
```

### DNS for `retune.p8.lc`

Point the `retune` subdomain under `p8.lc` to your chosen static host (`CNAME` or `A`/`AAAA` record per provider instructions) and enable automatic HTTPS/TLS.

## 3. Flipping from Pre-Launch to Live Release

Once `https://github.com/UseRetune/Retune` and tag `v0.0.1` are published, edit **only** `website/release-meta.js`:

```js
published: true,
```

Re-upload `release-meta.js` (and purge CDN cache if applicable). All hero and download buttons automatically switch from pre-launch repository links to the live `Retune-v0.0.1-windows-x64.zip` download and `SHA256SUMS.txt` link.
