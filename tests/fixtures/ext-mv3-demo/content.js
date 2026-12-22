document.documentElement.setAttribute('data-retune-mv3-injected', 'true');
chrome.storage.local.set({ mv3ContentUrl: location.href });
chrome.runtime.sendMessage({ type: 'ping-mv3' }, (reply) => {
  document.documentElement.setAttribute('data-retune-mv3-reply', JSON.stringify(reply || {}));
});
