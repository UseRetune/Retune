/**
 * Retune Trusted Types Helper (src/runtime/retune-trusted-html.js)
 *
 * Satisfies strict `require-trusted-types-for 'script'` CSP headers on
 * YouTube Music and YouTube WITHOUT modifying provider CSP headers or
 * installing a permissive global `'default'` Trusted Types policy.
 *
 * Keeps the named `'retune-ui'` policy private inside a closure, strips
 * `<script>` tags, inline `on*=` event handlers, and `javascript:` URLs
 * as defense-in-depth, and uses `replaceChildren()` for empty clears.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object' && root.document && !root.__retuneTrustedHtmlReady) {
    const helpers = api.createRetuneTrustedHelpers(root);
    root.__retuneSetHtml = helpers.setHtml;
    root.__retuneTrustedScriptUrl = helpers.toScriptUrl;
    root.__retuneTrustedHtmlReady = true;
  }
}(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';

  const ALLOWED_SCRIPT_URL_RE = /^(?:blob:|data:(?:text|application)\/javascript\b|retune-asset:\/\/)/i;
  const SCRIPT_BLOCK_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
  const SCRIPT_TAG_RE = /<\/?script\b[^>]*>/gi;
  const OPEN_TAG_RE = /<[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/g;
  const INLINE_HANDLER_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
  const JS_URI_ATTR_RE = /(\s+(?:xlink:href|href|src)\s*=\s*)(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi;

  function sanitizeRetuneHtml(input) {
    let html = String(input == null ? '' : input);
    html = html.replace(SCRIPT_BLOCK_RE, '');
    html = html.replace(SCRIPT_TAG_RE, '');
    html = html.replace(OPEN_TAG_RE, (tag) => (
      tag
        .replace(INLINE_HANDLER_RE, '')
        .replace(JS_URI_ATTR_RE, '$1""')
    ));
    return html;
  }

  function validateRetuneScriptUrl(input) {
    const url = String(input == null ? '' : input).trim();
    if (!ALLOWED_SCRIPT_URL_RE.test(url)) {
      throw new TypeError(`Retune blocked untrusted script URL scheme: ${url.slice(0, 64)}`);
    }
    return url;
  }

  function createRetuneTrustedHelpers(win = globalThis) {
    let policy = null;
    let policyName = null;
    const tt = win && win.trustedTypes;
    if (tt && typeof tt.createPolicy === 'function') {
      try {
        policy = tt.createPolicy('retune-ui', {
          createHTML: sanitizeRetuneHtml,
          createScriptURL: validateRetuneScriptUrl
        });
        policyName = 'retune-ui';
      } catch {
        // Only fall back to an existing defaultPolicy if a restrictive host allowlist rejects 'retune-ui'
        if (tt.defaultPolicy) {
          policy = tt.defaultPolicy;
          policyName = 'default-existing';
        }
      }
    }

    function setHtml(el, html) {
      if (!el) return;
      if (html == null || html === '') {
        if (typeof el.replaceChildren === 'function') {
          el.replaceChildren();
        } else {
          el.textContent = '';
        }
        return;
      }
      const sanitized = sanitizeRetuneHtml(html);
      el.innerHTML = policy && typeof policy.createHTML === 'function'
        ? policy.createHTML(sanitized)
        : sanitized;
    }

    function toScriptUrl(url) {
      const safe = validateRetuneScriptUrl(url);
      return policy && typeof policy.createScriptURL === 'function'
        ? policy.createScriptURL(safe)
        : safe;
    }

    return { setHtml, toScriptUrl, policyName };
  }

  return {
    sanitizeRetuneHtml,
    validateRetuneScriptUrl,
    createRetuneTrustedHelpers
  };
}));
