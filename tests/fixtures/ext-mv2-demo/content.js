document.documentElement.setAttribute('data-retune-mv2-injected', 'true');
chrome.storage.local.set({ mv2ContentUrl: location.href });
chrome.runtime.sendMessage({ type: 'ping-mv2' }, (reply) => {
  document.documentElement.setAttribute('data-retune-mv2-reply', JSON.stringify(reply || {}));
});
