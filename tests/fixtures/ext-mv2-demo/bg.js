chrome.browserAction.setBadgeText({ text: 'MV2' });
chrome.browserAction.setBadgeBackgroundColor({ color: '#00E5FF' });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'ping-mv2') {
    chrome.storage.local.get({ mv2BgHits: 0 }, (data) => {
      const next = (data.mv2BgHits || 0) + 1;
      chrome.storage.local.set({ mv2BgHits: next }, () => {
        sendResponse({ ok: true, from: 'mv2-background', manifestVersion: 2, hits: next });
      });
    });
    return true;
  }
  return false;
});
