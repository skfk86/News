'use strict';
/* جسر Capacitor: إعلانات AdMob + إشعارات Firebase. لا يفعل شيئًا في المتصفح. */
(() => {
  const C = window.Capacitor;
  if (!C?.isNativePlatform?.()) return;
  const P = C.Plugins || {};
  // ضع معرّفاتك الحقيقية هنا قبل النشر (هذه معرّفات Google التجريبية)
  const ADS = { banner: 'ca-app-pub-3940256099942544/6300978111', interstitial: 'ca-app-pub-3940256099942544/1033173712' };
  const premium = () => localStorage.getItem('premium') === '1';
  let opens = 0, failed = false;
  const setAd = h => { document.documentElement.style.setProperty('--ad-h', `${Math.ceil(h)}px`); document.body.classList.toggle('has-banner', h > 0); };
  async function ads() {
    if (premium() || !P.AdMob) return;
    try {
      await P.AdMob.initialize({});
      // نرفع شريط التنقل فوق الإعلان بمقدار ارتفاعه الفعلي
      P.AdMob.addListener('bannerAdSizeChanged', s => setAd(s?.height || 0));
      P.AdMob.addListener('bannerAdFailedToLoad', () => { failed = true; setAd(0); });
      await P.AdMob.showBanner({ adId: ADS.banner, adSize: 'ADAPTIVE_BANNER', position: 'BOTTOM_CENTER', margin: 0 });
      // احتياط: إن لم يصل حدث الحجم نفترض ارتفاع الإعلان التكيّفي المعتاد
      setTimeout(() => { if (!failed && !document.body.classList.contains('has-banner')) setAd(Math.min(90, Math.max(50, Math.round(innerWidth / 6.4)))); }, 2500);
      await P.AdMob.prepareInterstitial({ adId: ADS.interstitial });
    } catch (e) { console.warn('AdMob', e); }
  }
  async function push() {
    const M = P.FirebaseMessaging; if (!M) return;
    try {
      const { receive } = await M.requestPermissions(); if (receive !== 'granted') return;
      const country = JSON.parse(localStorage.getItem('country') || '"sd"');
      for (const c of ['sd', 'eg', 'sa']) await (c === country ? M.subscribeToTopic({ topic: `breaking-${c}` }) : M.unsubscribeFromTopic({ topic: `breaking-${c}` }).catch(() => {}));
      M.addListener('notificationActionPerformed', ev => { const u = ev.notification?.data?.url; if (u) location.href = u; });
    } catch (e) { console.warn('FCM', e); }
  }
  window.MirsadNative = {
    // كل خامس قراءة لخبر: إعلان بيني (بحد أدنى للإزعاج)
    onRead: async () => { if (premium() || !P.AdMob) return; if (++opens % 5 === 0) { try { await P.AdMob.showInterstitial(); await P.AdMob.prepareInterstitial({ adId: ADS.interstitial }); } catch {} } },
    setPremium: async on => { localStorage.setItem('premium', on ? '1' : '0'); if (on) { try { await P.AdMob?.removeBanner(); } catch {} setAd(0); } },
    resubscribe: push,
  };
  addEventListener('load', () => { ads(); push(); });
  P.App?.addListener('backButton', () => { const d = document.querySelector('dialog[open]'); if (d) d.close(); else P.App.minimizeApp(); });
})();
