// Reload once when a new service worker takes control of a page that an older
// one was already serving. Without this, the first visit after a deploy can run
// the new HTML against the previous version's cached scripts until the next
// reload. Loaded as a plain script, before app.js, so it works even if the
// module graph fails to load. First-ever installs don't reload: there is
// nothing stale on screen.
(function () {
  if (!("serviceWorker" in navigator)) return;
  var hadController = !!navigator.serviceWorker.controller;
  // The app tidies the address bar (drops ?b=...&p=...) once it has read a
  // shared link, so reload to the URL the visitor actually opened. Checking the
  // same product again the same day is free.
  var openedHref = location.href;
  navigator.serviceWorker.addEventListener("controllerchange", function () {
    if (!hadController) return;
    try {
      if (sessionStorage.getItem("jaini_sw_reloaded")) return;
      sessionStorage.setItem("jaini_sw_reloaded", "1");
    } catch (e) { return; }
    location.replace(openedHref);
  });
})();
