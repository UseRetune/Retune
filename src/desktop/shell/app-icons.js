(() => {
  'use strict';

  const SERVICE_ICON_SVGS = {
    'youtube-music': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <circle cx="18" cy="18" r="15.5" fill="#18080D" stroke="#FF2A55" stroke-width="1.6"/>
        <circle cx="18" cy="18" r="10.2" stroke="rgba(255,255,255,0.22)" stroke-width="1.4"/>
        <path d="M15.2 13.2L23.2 18L15.2 22.8V13.2Z" fill="#FF2A55"/>
      </svg>
    `,
    youtube: `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3.5" y="7.5" width="29" height="21" rx="6.5" fill="#1A0709" stroke="#FF2438" stroke-width="1.6"/>
        <path d="M15 13.3L23.2 18L15 22.7V13.3Z" fill="#EEF3FA"/>
      </svg>
    `,
    'spotify-web': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <circle cx="18" cy="18" r="15.5" fill="#071910" stroke="#1ED760" stroke-width="1.6"/>
        <path d="M10.5 13.8C15.5 12.2 21.4 12.6 25.8 15" stroke="#1ED760" stroke-width="2.3" stroke-linecap="round"/>
        <path d="M11.8 18.2C16 17 20.6 17.3 24.1 19.3" stroke="#1ED760" stroke-width="2" stroke-linecap="round"/>
        <path d="M13.2 22.4C16.5 21.5 19.8 21.8 22.3 23.2" stroke="#1ED760" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
    `,
    'apple-music': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3" y="3" width="30" height="30" rx="8.5" fill="#1B0812" stroke="#FF3B6B" stroke-width="1.6"/>
        <path d="M22.5 11.2V21.5A2.8 2.8 0 1 1 20.5 18.8V14.2L15.2 15.6V23A2.8 2.8 0 1 1 13.2 20.3V13.4L22.5 11.2Z" fill="#FF3B6B"/>
      </svg>
    `,
    soundcloud: `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3" y="3" width="30" height="30" rx="8.5" fill="#190E05" stroke="#FF6B1A" stroke-width="1.6"/>
        <path d="M8.5 22.5V18.2M11.5 22.5V15.5M14.5 22.5V16.8M17.5 22.5V13.4C20 12.7 22.5 13.8 23.4 16C25.5 16.1 27 17.7 27 19.6C27 21.3 25.7 22.5 24 22.5H17.5Z" stroke="#FF6B1A" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
    `,
    twitch: `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3" y="3" width="30" height="30" rx="8.5" fill="#160C24" stroke="#9146FF" stroke-width="1.6"/>
        <path d="M11.5 9.5H26V20.5L21.5 25H17.8L14.8 28H12.5V25H9.5V13L11.5 9.5Z" stroke="#EEF3FA" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M17.5 14V18.5M22 14V18.5" stroke="#9146FF" stroke-width="2" stroke-linecap="round"/>
      </svg>
    `,
    'x-social': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3" y="3" width="30" height="30" rx="8.5" fill="#0A0D14" stroke="rgba(238,243,250,0.4)" stroke-width="1.5"/>
        <path d="M11 10.5L16.8 18.2L10.8 25.5H13.3L18 19.7L22.3 25.5H26L19.8 17.3L25.4 10.5H22.9L18.6 15.7L14.7 10.5H11Z" fill="#EEF3FA"/>
      </svg>
    `,
    'instagram-social': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3.5" y="3.5" width="29" height="29" rx="8.5" fill="#16091A" stroke="#E040FB" stroke-width="1.6"/>
        <rect x="10.5" y="10.5" width="15" height="15" rx="4.5" stroke="#EEF3FA" stroke-width="1.7"/>
        <circle cx="18" cy="18" r="3.4" stroke="#D8B66A" stroke-width="1.7"/>
        <circle cx="22.8" cy="13.2" r="1.1" fill="#E040FB"/>
      </svg>
    `,
    'generic-web': `
      <svg viewBox="0 0 36 36" width="100%" height="100%" fill="none">
        <rect x="3.5" y="3.5" width="29" height="29" rx="8.5" fill="#101014" stroke="#D8B66A" stroke-width="1.5"/>
        <circle cx="18" cy="18" r="8.2" stroke="#F5F5F5" stroke-width="1.5"/>
        <ellipse cx="18" cy="18" rx="3.8" ry="8.2" stroke="#D8B66A" stroke-width="1.4"/>
        <line x1="10" y1="18" x2="26" y2="18" stroke="rgba(238,243,250,0.65)" stroke-width="1.3"/>
      </svg>
    `
  };

  function resolveOriginFavicon(app) {
    if (app.iconUrl) return app.iconUrl;
    try {
      const u = new URL(app.url);
      if (u.protocol === 'https:' || u.protocol === 'http:') {
        return `${u.origin}/favicon.ico`;
      }
    } catch {
      // ignore
    }
    return '';
  }

  function renderAppIcon(container, app, sizePx = 36) {
    container.innerHTML = '';
    container.style.width = `${sizePx}px`;
    container.style.height = `${sizePx}px`;

    const adapterKey = SERVICE_ICON_SVGS[app.adapterId]
      ? app.adapterId
      : SERVICE_ICON_SVGS[app.id]
      ? app.id
      : null;

    if (adapterKey && !app.iconUrl) {
      container.innerHTML = SERVICE_ICON_SVGS[adapterKey];
      return;
    }

    const faviconUrl = resolveOriginFavicon(app);
    if (faviconUrl && (!adapterKey || app.iconUrl)) {
      const img = document.createElement('img');
      img.src = faviconUrl;
      img.alt = '';
      img.width = sizePx;
      img.height = sizePx;
      img.className = 'retune-app-favicon';
      img.addEventListener('error', () => {
        container.innerHTML = SERVICE_ICON_SVGS[adapterKey || 'generic-web'];
      });
      container.appendChild(img);
      return;
    }

    container.innerHTML = SERVICE_ICON_SVGS[adapterKey || 'generic-web'];
  }

  window.RetuneAppIcons = {
    renderAppIcon
  };
})();
