/**
 * Retune Content Visibility Engine (src/runtime/retune-content-visibility.js)
 *
 * Reversible, local-first, opt-in visual filtering of clutter & onboarding
 * sections inside transformed media applications.
 *
 * Safety Boundary:
 *  - NEVER hides ads, sponsored slots, DRM notices, consent dialogs, security
 *    warnings, video/audio playback cores, or header Sign-In access.
 *  - Zero mutation overhead when all visibility filters are disabled.
 */
(function initRetuneContentVisibility(globalScope) {
  'use strict';

  const DEFAULT_CATEGORIES = {
    artistOnboarding: false,
    signinPromo: false,
    moodChips: false,
    podcasts: false,
    musicVideos: false,
    recommendations: false,
    related: false,
    comments: false,
    promos: false
  };

  function isProtectedDescriptor(meta = {}) {
    const tag = String(meta.tagName || '').toLowerCase();
    const id = String(meta.id || '').toLowerCase();
    const cls = String(meta.className || '').toLowerCase();
    const role = String(meta.role || '').toLowerCase();
    const text = String(meta.text || '').toLowerCase();
    const inNavBar = Boolean(meta.inNavBar);
    const hasAdDescendant = Boolean(meta.hasAdDescendant);
    const isMediaCore = tag === 'video' || tag === 'audio' || tag === 'ytmusic-player' || tag === 'ytmusic-player-bar';
    const isRetuneOwned =
      id.startsWith('retune-') ||
      tag.startsWith('retune-') ||
      cls.includes('retune-studio') ||
      cls.includes('rt-deck') ||
      cls.includes('rt-panel') ||
      cls.includes('rt-rail');

    if (isMediaCore || isRetuneOwned) return true;

    // Never hide advertisements or sponsored slots
    if (
      tag.includes('ad-slot') ||
      tag.includes('ad-renderer') ||
      tag.includes('promoted-sparkles') ||
      tag.includes('ytmusic-ad') ||
      cls.includes('ad-showing') ||
      cls.includes('ad-interrupting') ||
      cls.includes('ytp-ad') ||
      hasAdDescendant
    ) {
      return true;
    }

    // Never hide consent, legal, security, or auth dialogs
    if (
      tag.includes('consent') ||
      tag.includes('cookie') ||
      id.includes('consent') ||
      (role === 'dialog' && (text.includes('cookie') || text.includes('privacy') || text.includes('consent') || text.includes('terms') || text.includes('sign in')))
    ) {
      return true;
    }

    // Never hide legitimate header account Sign-In link/button
    if (inNavBar && (cls.includes('sign-in') || text.includes('sign in') || Boolean(meta.hasServiceLoginLink))) {
      return true;
    }

    return false;
  }

  function classifySectionMeta(meta = {}) {
    if (isProtectedDescriptor(meta)) {
      return { protected: true, category: null };
    }
    const tag = String(meta.tagName || '').toLowerCase();
    const id = String(meta.id || '').toLowerCase();
    const cls = String(meta.className || '').toLowerCase();
    const heading = String(meta.heading || '').trim().toLowerCase();
    const text = String(meta.text || '').trim().toLowerCase();
    const combined = `${heading} ${text}`.slice(0, 600);
    const kindAttr = String(meta.shelfKind || '').toLowerCase();
    const inBrowse = Boolean(meta.inBrowse);
    const inSearch = Boolean(meta.inSearch);
    const inPlayerPage = Boolean(meta.inPlayerPage);

    if (
      tag === 'ytmusic-tastebuilder-shelf-renderer' ||
      kindAttr === 'artist-onboarding' ||
      Boolean(meta.hasTasteBuilderChild) ||
      /tell us which artists you like|choose (?:your )?(?:favorite )?artists|pick (?:some )?artists|artists you like|personalize your music/i.test(combined)
    ) {
      return { protected: false, category: 'artistOnboarding' };
    }

    if (
      (inBrowse || !meta.inNavBar) &&
      (
        tag === 'ytmusic-mealbar-promo-renderer' ||
        tag === 'ytmusic-background-promo-renderer' ||
        kindAttr === 'signin-promo' ||
        ((tag.includes('promo') || cls.includes('promo')) && /sign in|save playlists|get library|listen to your favorites/i.test(combined))
      )
    ) {
      return { protected: false, category: 'signinPromo' };
    }

    if (
      (tag === 'ytmusic-chip-cloud-renderer' || id === 'chips-wrapper' || kindAttr === 'mood-chips') &&
      !inSearch
    ) {
      return { protected: false, category: 'moodChips' };
    }

    if (
      tag === 'ytmusic-statement-banner-renderer' ||
      kindAttr === 'promo-banner' ||
      /music premium|upgrade now|try it free|no ads with premium/i.test(combined)
    ) {
      return { protected: false, category: 'promos' };
    }

    if (
      kindAttr === 'podcasts' ||
      tag.includes('podcast') ||
      /\bpodcasts?\b|\bepisodes?\b|popular shows|podcast shows/i.test(heading)
    ) {
      return { protected: false, category: 'podcasts' };
    }

    if (
      kindAttr === 'music-videos' ||
      /\bmusic videos?\b|\brecommended videos?\b/i.test(heading)
    ) {
      return { protected: false, category: 'musicVideos' };
    }

    if (
      inPlayerPage &&
      (kindAttr === 'related' || /\brelated\b|\byou might also like\b/i.test(heading || text))
    ) {
      return { protected: false, category: 'related' };
    }

    if (
      kindAttr === 'comments' ||
      tag === 'ytd-comments' ||
      /\bcomments?\b/i.test(heading)
    ) {
      return { protected: false, category: 'comments' };
    }

    if (
      inBrowse &&
      (kindAttr === 'recommendations' ||
        /quick picks|listen again|recommended|mixed for you|forgotten favorites|long listens|start radio|from your library|trending songs/i.test(heading))
    ) {
      return { protected: false, category: 'recommendations' };
    }

    return { protected: false, category: null };
  }

  function computeShelfId(meta = {}) {
    const route = String(meta.route || '/').split('?')[0].toLowerCase() || '/';
    const tag = String(meta.tagName || 'section').toLowerCase();
    const basis = String(meta.heading || meta.ariaLabel || meta.shelfKind || meta.id || '').trim().toLowerCase().slice(0, 80);
    const norm = basis.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'untitled';
    return `${route}|${tag}|${norm}`;
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      DEFAULT_CATEGORIES,
      isProtectedDescriptor,
      classifySectionMeta,
      computeShelfId
    };
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  if (window.__retuneContentVisibility && window.__retuneContentVisibility.version >= 1) {
    return;
  }

  const SHELF_SELECTORS = [
    'ytmusic-tastebuilder-shelf-renderer',
    'ytmusic-carousel-shelf-renderer',
    'ytmusic-shelf-renderer',
    'ytmusic-grid-renderer',
    'ytmusic-item-section-renderer',
    'ytmusic-mealbar-promo-renderer',
    'ytmusic-background-promo-renderer',
    'ytmusic-statement-banner-renderer',
    '#browse-page ytmusic-chip-cloud-renderer',
    'ytmusic-player-page #tabsContainer tp-yt-paper-tab',
    'ytmusic-player-page [data-retune-shelf-kind]'
  ].join(', ');

  let state = {
    safeMode: false,
    categories: { ...DEFAULT_CATEGORIES },
    hiddenShelves: []
  };
  let observer = null;
  let scanScheduled = false;

  function extractElementMeta(el) {
    if (!el || el.nodeType !== 1) return null;
    const tagName = (el.tagName || '').toLowerCase();
    const headingEl = el.querySelector(
      'h1, h2, .title.ytmusic-carousel-shelf-basic-header-renderer, .header .title, ytmusic-carousel-shelf-basic-header-renderer .title, .headline, [slot="header"]'
    );
    const heading = (headingEl?.textContent || el.getAttribute('aria-label') || '').trim();
    const rawText = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 420);
    return {
      tagName,
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : '',
      role: el.getAttribute('role') || '',
      ariaLabel: el.getAttribute('aria-label') || '',
      shelfKind: el.getAttribute('data-retune-shelf-kind') || '',
      heading,
      text: rawText,
      route: location.pathname || '/',
      inNavBar: Boolean(el.closest?.('ytmusic-nav-bar')),
      inBrowse: Boolean(el.closest?.('#browse-page, ytmusic-browse-response')),
      inSearch: Boolean(el.closest?.('ytmusic-search-page')),
      inPlayerPage: Boolean(el.closest?.('ytmusic-player-page')),
      hasTasteBuilderChild: Boolean(el.querySelector?.('ytmusic-tastebuilder-shelf-renderer, [data-retune-shelf-kind="artist-onboarding"]')),
      hasAdDescendant: Boolean(el.querySelector?.('ytd-ad-slot-renderer, ytmusic-ad-slot-renderer, .ytp-ad-player-overlay')),
      hasServiceLoginLink: Boolean(el.querySelector?.('a[href*="ServiceLogin"], a[href*="accounts.google.com"]'))
    };
  }

  function resolveHideContainer(el, category) {
    if (!el) return null;
    if (category === 'artistOnboarding') {
      const parentItem = el.closest?.('ytmusic-item-section-renderer');
      if (parentItem && parentItem.children.length <= 2) return parentItem;
    }
    return el;
  }

  function clearAllHiddenMarks() {
    document.querySelectorAll('[data-retune-cv-hidden]').forEach((node) => {
      node.removeAttribute('data-retune-cv-hidden');
      node.removeAttribute('data-retune-cv-label');
      node.removeAttribute('data-retune-cv-shelf-id');
    });
  }

  function hasAnyActiveFilter() {
    if (state.safeMode) return false;
    const cats = state.categories || {};
    for (const k of Object.keys(DEFAULT_CATEGORIES)) {
      if (cats[k] === true) return true;
    }
    return Array.isArray(state.hiddenShelves) && state.hiddenShelves.length > 0;
  }

  function scanNow() {
    clearAllHiddenMarks();
    if (!hasAnyActiveFilter()) {
      return { hiddenCount: 0, visibleCategories: state.categories };
    }

    const hiddenShelfIds = new Set((state.hiddenShelves || []).map((s) => s.id));
    const candidates = document.querySelectorAll(SHELF_SELECTORS);
    let hiddenCount = 0;

    candidates.forEach((el) => {
      const meta = extractElementMeta(el);
      if (!meta) return;
      const cls = classifySectionMeta(meta);
      if (cls.protected) return;

      const shelfId = computeShelfId(meta);
      let reason = null;
      if (cls.category && state.categories[cls.category] === true) {
        reason = cls.category;
      } else if (hiddenShelfIds.has(shelfId)) {
        reason = `shelf:${shelfId}`;
      }

      if (reason) {
        const target = resolveHideContainer(el, cls.category) || el;
        if (!isProtectedDescriptor(extractElementMeta(target))) {
          target.setAttribute('data-retune-cv-hidden', reason);
          target.setAttribute('data-retune-cv-shelf-id', shelfId);
          target.setAttribute('data-retune-cv-label', meta.heading || cls.category || tagLabel(meta.tagName));
          hiddenCount += 1;
        }
      }
    });

    return { hiddenCount, categories: { ...state.categories } };
  }

  function tagLabel(tag) {
    return String(tag || 'section').replace(/^ytmusic-|-renderer$/g, '').replace(/-/g, ' ');
  }

  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    const run = () => {
      scanScheduled = false;
      scanNow();
    };
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(run);
    } else {
      setTimeout(run, 32);
    }
  }

  function ensureObserver() {
    const needed = hasAnyActiveFilter();
    if (!needed) {
      if (observer) {
        observer.disconnect();
        observer = null;
      }
      return;
    }
    if (observer) return;
    const root = document.querySelector('ytmusic-app-layout') || document.body || document.documentElement;
    if (!root) return;
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.addedNodes && m.addedNodes.length > 0) {
          scheduleScan();
          return;
        }
      }
    });
    observer.observe(root, { childList: true, subtree: true });
  }

  function applyConfig(next = {}) {
    if (typeof next.safeMode === 'boolean') {
      state.safeMode = next.safeMode;
    }
    if (next.categories && typeof next.categories === 'object') {
      const merged = { ...DEFAULT_CATEGORIES };
      for (const k of Object.keys(DEFAULT_CATEGORIES)) {
        if (typeof next.categories[k] === 'boolean') merged[k] = next.categories[k];
      }
      state.categories = merged;
    }
    if (Array.isArray(next.hiddenShelves)) {
      state.hiddenShelves = next.hiddenShelves.map((s) => ({ ...s }));
    }
    ensureObserver();
    return scanNow();
  }

  function inspectCandidateElement(targetEl) {
    const shelfEl = targetEl?.closest?.(SHELF_SELECTORS) || targetEl;
    if (!shelfEl || shelfEl.nodeType !== 1) return null;
    const meta = extractElementMeta(shelfEl);
    if (!meta) return null;
    const cls = classifySectionMeta(meta);
    return {
      element: shelfEl,
      protected: Boolean(cls.protected),
      category: cls.category,
      shelfId: computeShelfId(meta),
      label: meta.heading || tagLabel(meta.tagName),
      route: meta.route,
      tagName: meta.tagName
    };
  }

  function listDetectedShelves() {
    const out = [];
    const seen = new Set();
    document.querySelectorAll(SHELF_SELECTORS).forEach((el) => {
      const info = inspectCandidateElement(el);
      if (!info || info.protected || seen.has(info.shelfId)) return;
      seen.add(info.shelfId);
      out.push({
        id: info.shelfId,
        label: info.label,
        category: info.category,
        route: info.route,
        tagName: info.tagName,
        hidden: el.hasAttribute('data-retune-cv-hidden')
      });
    });
    return out;
  }

  function teardown() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    clearAllHiddenMarks();
  }

  globalScope.__retuneContentVisibility = {
    version: 1,
    applyConfig,
    scanNow,
    inspectCandidateElement,
    listDetectedShelves,
    classifySectionMeta,
    isProtectedDescriptor,
    computeShelfId,
    teardown
  };
})(typeof window !== 'undefined' ? window : globalThis);
