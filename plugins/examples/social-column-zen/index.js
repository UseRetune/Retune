(function (retune) {
  const removeStyle = retune.addStyle(`
    main[role="main"], main {
      max-width: 720px !important;
      margin-left: auto !important;
      margin-right: auto !important;
    }
  `);
  return function dispose() {
    removeStyle();
  };
})
