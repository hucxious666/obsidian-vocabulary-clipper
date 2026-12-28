(function () {
  "use strict";

  const ancestors = location.ancestorOrigins;
  const topOrigin = ancestors?.length ? ancestors[ancestors.length - 1] : location.origin;
  const site = /^https?:/.test(topOrigin) ? new URL(topOrigin).hostname : location.hostname;
  const sendNative = (payload) => chrome.runtime.sendMessage({ kind: "native", payload });
  const popover = new LookupPopover(sendNative);
  bindReading(popover, { site });

  function isTopLevelPdf() {
    if (window.top !== window) return false;
    if (document.contentType === "application/pdf") return true;
    const pdf = document.querySelector('embed[type="application/pdf"], object[type="application/pdf"]');
    if (!pdf || !document.body) return false;
    return document.body.children.length === 1 || pdf.getBoundingClientRect().height >= innerHeight * 0.8;
  }

  function openViewer() {
    return chrome.runtime.sendMessage({ kind: "open_pdf_viewer", sourceUrl: location.href });
  }

  async function handlePdf() {
    if (!ClipperUi.isSafePdfSource(location.href) || ClipperUi.hasPdfBypass(location.href)) return;
    const prefs = await chrome.storage.local.get({ autoOpenPdfEnabled: null, pausedSites: [] });
    if (prefs.pausedSites.includes(site)) return;
    const mode = ClipperUi.pdfMode(prefs.autoOpenPdfEnabled);
    if (mode === "browser") return;
    if (mode === "ask") {
      const useReader = await popover.askPdfReader();
      if (useReader === null) return;
      await chrome.storage.local.set({ autoOpenPdfEnabled: useReader });
      if (!useReader) return;
    }
    await openViewer();
  }

  if (isTopLevelPdf()) {
    void handlePdf();
  } else if (window === window.top) {
    const observer = new MutationObserver(() => {
      if (!isTopLevelPdf()) return;
      observer.disconnect();
      void handlePdf();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 5000);
  }
})();
