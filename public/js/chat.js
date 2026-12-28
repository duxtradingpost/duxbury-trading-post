// tawk.to live chat bubble, bottom right of every public page.
// Craig answers from the tawk.to phone app; greeting, colors, hours and the
// offline form are all set at dashboard.tawk.to, not here.
var Tawk_API = window.Tawk_API || {};
var Tawk_LoadStart = new Date();

(function () {
  // Under the photo lightbox (z-index 200), over the sticky header (100).
  Tawk_API.customStyle = {
    zIndex: 150,
    visibility: {
      desktop: { position: 'br', xOffset: 16, yOffset: 16 },
      mobile: { position: 'br', xOffset: 12, yOffset: 12 }
    }
  };

  // for-sale.html shows a bar along the bottom once cards are picked, with its
  // own notes form. Hide the bubble then so it never covers the Send button.
  const tray = document.getElementById('tray');
  if (tray) {
    Tawk_API.onLoad = function () {
      const sync = () => {
        if (tray.offsetHeight === 0) Tawk_API.showWidget();
        else if (!Tawk_API.isChatOngoing()) {
          Tawk_API.minimize();   // hideWidget alone leaves an open window up
          Tawk_API.hideWidget();
        }
      };
      new ResizeObserver(sync).observe(tray);
      sync();
    };
  }

  const load = () => {
    const s = document.createElement('script');
    s.async = true;
    s.src = 'https://embed.tawk.to/6b324d46dee09e4202a98411/default';
    s.charset = 'UTF-8';
    s.setAttribute('crossorigin', '*');
    document.body.appendChild(s);
  };
  // After the page itself, so chat never slows the card photos down.
  if (document.readyState === 'complete') load();
  else window.addEventListener('load', load);
})();
