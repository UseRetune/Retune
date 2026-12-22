chrome.storage.local.get(null, (items) => {
  document.getElementById('mv3-status').textContent = JSON.stringify(items);
});
