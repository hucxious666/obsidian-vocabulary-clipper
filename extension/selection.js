(function (root) {
  "use strict";

  function fallbackSelection(point) {
    const caret = document.caretPositionFromPoint
      ? document.caretPositionFromPoint(point.x, point.y)
      : document.caretRangeFromPoint?.(point.x, point.y);
    const node = caret && (caret.offsetNode || caret.startContainer);
    if (node?.nodeType !== Node.TEXT_NODE || isEditable(node)) return null;
    const offset = caret.offset ?? caret.startOffset;
    const word = ClipperUi.wordAtOffset(node.nodeValue, offset);
    if (!word) return null;
    const startOffset = node.nodeValue.lastIndexOf(word, Math.min(offset, node.length - 1));
    return { rangeCount: 0, startContainer: node, startOffset, toString: () => word };
  }

  function isEditable(node) {
    const element = node?.nodeType === Node.TEXT_NODE ? node.parentElement : node;
    return element?.isContentEditable || element?.closest?.("input, textarea, select, [role=textbox]");
  }

  // 从实际选区向两侧读取有限的可见行内文字，不取整页，也不改变浏览器选区。
  function nearbyText(node, before, layer) {
    const sibling = before ? "previousSibling" : "nextSibling";
    const child = before ? "lastChild" : "firstChild";
    const inline = (element) => layer
      ? element !== layer && layer.contains(element)
      : ["inline", "contents"].includes(getComputedStyle(element).display);
    let text = "";
    while (text.length <= 500) {
      while (!node[sibling]) {
        node = node.parentElement;
        if (!node || !inline(node)) return text;
      }
      node = node[sibling];
      let piece = "";
      while (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === "BR") {
          if (!layer) return text;
          piece = " ";
          break;
        }
        if (!inline(node) || isEditable(node) || node.matches("script,style,[hidden],[aria-hidden=true]")
            || getComputedStyle(node).visibility !== "visible") return text;
        if (!node[child]) break;
        node = node[child];
      }
      if (node.nodeType === Node.TEXT_NODE) piece = node.data;
      text = before ? piece.slice(-501) + text : text + piece.slice(0, 501);
    }
    return text;
  }

  function wordContext(selection, word, viewer) {
    const range = selection.rangeCount ? selection.getRangeAt(0) : selection;
    const node = range.startContainer;
    if (node?.nodeType !== Node.TEXT_NODE || !node.parentElement) return null;
    const layer = viewer && node.parentElement.closest(".textLayer");
    if (viewer && (!layer || !viewer.contains(layer))) return null;
    const at = range.startOffset;
    const prefix = node.data.slice(Math.max(0, at - 501), at);
    const suffix = node.data.slice(at, at + 501);
    const left = prefix.length > 500 ? prefix : (nearbyText(node, true, layer) + prefix).slice(-501);
    const right = suffix.length > 500 ? suffix : (suffix + nearbyText(node, false, layer)).slice(0, 501);
    const skip = selection.toString().indexOf(word);
    if (skip < 0 || !right.startsWith(word, skip)) return null;
    const position = left.length + skip;
    const collapseLines = ["normal", "nowrap"].includes(getComputedStyle(node.parentElement).whiteSpace);
    const windowText = collapseLines ? (left + right).replace(/[\r\n]/g, " ") : left + right;
    const segment = new Intl.Segmenter("en", { granularity: "sentence" })
      .segment(windowText).containing(position);
    if (!segment) return null;
    const sentence = segment.segment;
    const offset = position - segment.index;
    if (!Array.from(sentence.matchAll(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g))
      .some((match) => match.index === offset && match[0] === word)) return null;
    const text = ClipperUi.classifySelection(sentence, true)?.text;
    if (!text || text === word || sentence.trim().length > 500) return null;
    const start = sentence.slice(0, offset).normalize("NFC").trimStart().replace(/\s+/g, " ").length;
    return text.startsWith(word, start) ? { text, start } : null;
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
  function bindReading(popover, { site, viewer = null, sourceUrl = location.href }) {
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
      return fallbackSelection(point);
    }

    function run(action, rect, context) {
      if (!enabled() || !popover.supports(action)) return;
      const key = [action.mode, action.text, rect.left, rect.top].join(":");
      const now = performance.now();
      if (lastKey === key && now - lastAt < 800) return;
      lastAt = now;
      lastKey = key;
      if (action.mode === "translation") void popover.translate(action.text, rect);
      else void popover.lookup(action.text, rect, context);
    }

    function contextFor(action, selection) {
      if (action.mode !== "definition") return null;
      const { wordSaveEnabled, contextEnabled } = popover.features;
      if (!wordSaveEnabled && (!contextEnabled || popover.translationProvider === "off")) return null;
      const context = { sentence: wordContext(selection, action.text, viewer) };
      if (!wordSaveEnabled) return context;
      if (viewer) {
        const start = selection.rangeCount ? selection.getRangeAt(0).startContainer : selection.startContainer;
        context.page = Number(start?.parentElement?.closest("[data-page-number]")?.dataset.pageNumber);
      }
      // 不保留网址参数、账号信息或本机文件的目录。
      const address = viewer ? sourceUrl : location.href;
      if (ClipperUi.isSafePdfSource(address)) {
        const url = new URL(address);
        context.source = url.protocol === "file:" ? url.pathname.split("/").pop() : url.origin + url.pathname;
      }
      return context;
    }

    const dispatcher = ClipperUi.createSelectionDispatcher((action, selection, reason) => {
      if (!enabled() || !popover.supports(action)) return;
      if (prefs.triggerMode === "double" && reason === "double" && action.mode !== "definition") return;
      const rect = selectionRect(selection, point);
      const context = contextFor(action, selection);
      if (prefs.triggerMode === "icon") {
        popover.offer(action, rect, () => {
          dispatcher.cancel();
          run(action, rect, context);
        });
      } else {
        run(action, rect, context);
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
      run(action, selectionRect(selection, point), contextFor(action, selection));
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
