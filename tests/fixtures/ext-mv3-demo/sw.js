chrome.action.setBadgeText({ text: 'MV3' });
chrome.storage.local.set({ mv3SwReady: true });

chrome.alarms.onAlarm.addListener((alarm) => {
  chrome.storage.local.set({ mv3LastAlarm: alarm.name });
});
chrome.alarms.create('mv3-tick', { delayInMinutes: 0.001 });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg && msg.type === 'ping-mv3') {
    chrome.storage.local.get({ mv3Hits: 0 }, (data) => {
      const next = (data.mv3Hits || 0) + 1;
      chrome.storage.local.set({ mv3Hits: next }, () => {
        sendResponse({ ok: true, from: 'mv3-service-worker', manifestVersion: 3, hits: next });
      });
    });
    return true;
  }
  return false;
});
