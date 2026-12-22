chrome.storage.local.get(null, (items) => {
  document.getElementById('mv2-status').textContent = JSON.stringify(items);
});
