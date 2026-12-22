(function (retune) {
  const cleanShortcut = retune.registerShortcut('Alt+Shift+B', async () => {
    const media = document.querySelector('video, audio');
    if (!media) {
      retune.toast('No active media element to bookmark');
      return;
    }
    const time = Math.round(media.currentTime || 0);
    const title = document.title || 'Track';
    const existing = (await retune.storage.get('bookmarks')) || [];
    const next = [{ title, time, savedAt: Date.now() }, ...existing].slice(0, 20);
    await retune.storage.set('bookmarks', next);
    retune.toast(`Bookmarked ${title} at ${time}s`);
  });

  return function dispose() {
    cleanShortcut();
  };
})
