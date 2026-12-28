(function (root) {
  "use strict";

  function fallbackWord(point) {
    const caret = document.caretPositionFromPoint
      ? document.caretPositionFromPoint(point.x, point.y)
      : document.caretRangeFromPoint?.(point.x, point.y);
    const node = caret && (caret.offsetNode || caret.startContainer);
    if (node?.nodeType !== Node.TEXT_NODE) return "";
    return ClipperUi.wordAtOffset(node.nodeValue, caret.offset ?? caret.startOffset);
  }

  function isEditable(node) {
    const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    return element?.isContentEditable || element?.closest?.("input, textarea, select, [role=textbox]");
  }

  function selectionRect(selection, point) {
    if (selection?.rangeCount) {
      const range = selection.getRangeAt(0);
      const rects = range.getClientRects();
      const rect = rects[rects.length - 1] || range.getBoundingClientRect();
      if (rect.width || rect.height) return rect;
    }
    return { left: point.x, right: point.x, top: point.y, bottom: point.y };
  }

  // 网页和 PDF 只在选区来源上有区别。所有触发方式共享一次调度和去重。
  function bindReading(popover, { site, viewer = null }) {
    let prefs;
    let down = false;
    let point = { x: 0, y: 0 };
    let lastKey = "";
    let lastAt = 0;
    const enabled = () => prefs && (viewer || prefs.doubleClickLookupEnabled)
      && !prefs.pausedSites.includes(site) && !popover.pinned;

    function readSelection(doubleClick = false) {
      const selection = window.getSelection();
      if (!selection || isEditable(document.activeElement)
          || isEditable(selection.anchorNode) || isEditable(selection.focusNode)) return null;
      if (viewer && !viewer.contains(selection.anchorNode)) return null;
      if (!selection.isCollapsed) return selection;
      if (!doubleClick) return null;
      const word = fallbackWord(point);
      return word ? { rangeCount: 0, toString: () => word } : null;
    }

    function run(action, rect) {
      if (!enabled() || !popover.supports(action)) return;
      const key = action.mode + ":" + action.text;
      const now = performance.now();
      if (lastKey === key && now - lastAt < 800) return;
      lastAt = now;
      lastKey = key;
      if (action.mode === "translation") void popover.translate(action.text, rect);
      else void popover.lookup(action.text, rect);
    }

    const dispatcher = ClipperUi.createSelectionDispatcher((action, selection, reason) => {
      if (!enabled() || !popover.supports(action)) return;
      if (prefs.triggerMode === "double" && reason === "double" && action.mode !== "definition") return;
      const rect = selectionRect(selection, point);
      if (prefs.triggerMode === "icon") {
        popover.offer(action, rect, () => {
          dispatcher.cancel();
          run(action, rect);
        });
      } else {
        run(action, rect);
      }
    });

    function schedule(reason, delay = 0) {
      dispatcher.schedule(() => readSelection(reason === "double"), reason, delay, popover.multilingual);
    }

    function outside(event) {
      return event.isTrusted && enabled() && !isEditable(event.target)
        && ClipperUi.shouldHandleSelectionEvent(event, popover.host, popover.isOpen());
    }

    window.addEventListener("mousedown", (event) => {
      if (event.button !== 0 || !outside(event)) return;
      dispatcher.cancel();
      down = true;
      point = { x: event.clientX, y: event.clientY };
    }, true);
    window.addEventListener("mouseup", (event) => {
      const started = down;
      down = false;
      if (!started || event.button !== 0 || !outside(event)) return;
      point = { x: event.clientX, y: event.clientY };
      const mode = prefs.triggerMode;
      if (mode === "auto" || mode === "icon" || (mode === "alt" && event.altKey)) schedule("select");
    }, true);
    document.addEventListener("dblclick", (event) => {
      if (event.button !== 0 || !outside(event)) return;
      if (prefs.triggerMode === "double" || prefs.triggerMode === "auto") schedule("double");
    }, true);
    document.addEventListener("selectionchange", (event) => {
      if (down || !enabled() || popover.shadow.activeElement) return;
      if (popover.isOffer()) {
        const current = ClipperUi.classifySelection(readSelection()?.toString(), popover.multilingual);
        if (current?.text === popover.offeredText) return;
        popover.close();
      }
      if (!outside(event) || !["auto", "icon"].includes(prefs.triggerMode)) return;
      schedule("select", 200);
    });
    window.addEventListener("keydown", (event) => {
      if (event.key === "Escape") dispatcher.cancel();
      if (!event.altKey || event.ctrlKey || event.shiftKey || event.metaKey || event.code !== "KeyQ"
          || event.isComposing || event.repeat || !outside(event)) return;
      const selection = readSelection();
      const action = ClipperUi.classifySelection(selection?.toString(), popover.multilingual);
      if (!action || !popover.supports(action)) return;
      event.preventDefault();
      dispatcher.cancel();
      run(action, selectionRect(selection, point));
    }, true);
    window.addEventListener("blur", () => {
      down = false;
      dispatcher.cancel();
      if (popover.isOffer()) popover.close();
    });

    const defaults = { triggerMode: "icon", doubleClickLookupEnabled: true, pausedSites: [] };
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !prefs) return;
      for (const key of Object.keys(defaults)) {
        if (changes[key]) prefs[key] = changes[key].newValue ?? defaults[key];
      }
      if (changes.triggerMode || changes.pausedSites || changes.doubleClickLookupEnabled) {
        dispatcher.cancel();
        down = false;
        if ((!viewer && !prefs.doubleClickLookupEnabled) || prefs.pausedSites.includes(site) || popover.isOffer()) {
          popover.close();
        }
      }
    });
    chrome.storage.local.get(defaults).then((values) => { prefs = values; });
  }

  root.bindReading = bindReading;
})(typeof globalThis !== "undefined" ? globalThis : this);
