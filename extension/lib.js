(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.ClipperUi = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const aiPresets = [
    { name: "OpenAI", protocol: "responses", endpoint: "https://api.openai.com/v1/responses" },
    { name: "Gemini", protocol: "openai", endpoint: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions" },
    { name: "DeepSeek", protocol: "openai", endpoint: "https://api.deepseek.com/chat/completions" },
    { name: "Claude", protocol: "anthropic", endpoint: "https://api.anthropic.com/v1/messages" },
  ];

  function findAiPreset(protocol, endpoint) {
    const address = String(endpoint || "").trim().replace(/\/+$/, "");
    return aiPresets.find((item) => item.protocol === protocol
      && (item.endpoint === address || item.endpoint === address + "/responses"
        || item.endpoint === address + "/chat/completions" || item.endpoint === address + "/messages"));
  }

  function activePack(settings) {
    return settings.dictionaries?.find((pack) => pack.installed && pack.id === settings.activeDictionary);
  }

  function normalizeSettings(settings) {
    const value = settings || {};
    const selectedSection = value.selectedSection
      || (Number(value.selectedChapter) ? `Chapter ${Number(value.selectedChapter)}` : "");
    const sections = Array.isArray(value.sections)
      ? value.sections.map(String)
      : (value.chapters || []).map((chapter) => `Chapter ${chapter}`);
    const dictionaries = Array.isArray(value.dictionaries)
      ? value.dictionaries.map((dictionary) => ({
        id: String(dictionary.id || ""),
        name: String(dictionary.name || dictionary.id || "离线词典"),
        installed: Boolean(dictionary.installed),
      }))
      : [];
    return {
      sectionFile: String(value.sectionFile ?? value.chapterFile ?? "").trim(),
      appendFile: String(value.appendFile ?? value.newsFile ?? "").trim(),
      selectedSection,
      sections,
      activeDictionary: String(value.activeDictionary || value.dictionaryId || "ecdict"),
      dictionaries,
    };
  }

  function dictionarySourceLabel(definition) {
    const value = definition || {};
    if (value.sourceName) return String(value.sourceName);
    const source = value.sourceId || value.source;
    if (source === "baidu") return "百度翻译";
    if (source === "kaikki-en") return "Kaikki English";
    if (source === "ecdict") return "ECDICT";
    return "离线词典";
  }

  function normalizeMeaningStyle(value) {
    return value === "plain" ? "plain" : "covered";
  }

  function meaningStyleBadge(value) {
    return normalizeMeaningStyle(value) === "plain" ? "明" : "";
  }

  function createMeaningBadgeController(options) {
    const setTimer = options.setTimer || ((callback, delay) => setTimeout(callback, delay));
    async function sync() {
      await options.setBackground("#c05a16");
      await options.setText(meaningStyleBadge(await options.readStyle()));
    }
    async function showSuccess() {
      await options.setBackground("#16803a");
      await options.setText("✓");
      setTimer(() => sync(), 1600);
    }
    return { showSuccess, sync };
  }

  function withMeaningStyle(payload, value) {
    const writeActions = new Set(["add_entry", "create_section_and_add_entry"]);
    return writeActions.has(payload && payload.action)
      ? { ...payload, meaningStyle: normalizeMeaningStyle(value) }
      : payload;
  }

  function canForwardNativeAction(action, senderUrl, optionsUrl) {
    const settingsOnly = new Set(["open_dictionary_manager", "save_settings", "test_ai_translation", "list_ai_models"]);
    return !settingsOnly.has(action) || senderUrl === optionsUrl;
  }

  function nativeProtocolMismatch(response, expectedVersion) {
    if (!response) return false;
    if (response.ok) return Number(response.protocolVersion) !== expectedVersion;
    return response.status === "invalid" && response.message === "不支持的操作";
  }

  function menuTitles(settings, meaningStyle = "covered") {
    const value = normalizeSettings(settings);
    const suffix = normalizeMeaningStyle(meaningStyle) === "plain" ? "（明文）" : "";
    return {
      section: `加入 ${value.selectedSection}${suffix}`,
      append: `添加到笔记末尾${suffix}`,
    };
  }

  function safeMessage(response) {
    const value = response && typeof response.message === "string" ? response.message : "操作失败";
    return value.slice(0, 200);
  }

  function eventOccursWithin(event, host) {
    const path = event && typeof event.composedPath === "function" ? event.composedPath() : [];
    return path.includes(host) || host.contains(event && event.target);
  }

  function shouldDismissPopover(event, host, activeElement) {
    if (event && event.type === "scroll" && activeElement && activeElement.tagName === "SELECT") {
      return false;
    }
    return !eventOccursWithin(event, host);
  }

  function shouldHandleSelectionEvent(event, host, popoverOpen) {
    if (event && event.type === "selectionchange") return !popoverOpen;
    return !eventOccursWithin(event, host);
  }

  function notificationFor(response) {
    if (response && response.ok && response.status === "added") return null;
    const status = response && response.status;
    const titles = {
      duplicate: "未写入：词汇已存在",
      invalid: "选词或设置无效",
      lookup_failed: "词汇添加失败",
      conflict: "文件正在变化",
      write_failed: "Markdown 写入失败",
    };
    return { title: titles[status] || "词汇添加失败", message: safeMessage(response) };
  }

  function formatTranslationPreview(preview) {
    if (!preview || typeof preview.sourceText !== "string") return "";
    const source = translationSourceLabel(preview);
    const direction = translationDirection(preview);
    return (direction ? direction + "\n" : "")
      + `${preview.sourceText}\n→ ${preview.translatedText || ""}\n来源：${source}`;
  }

  function translationDirection(translation) {
    const code = translation.sourceLanguage;
    if (!code) return "";
    const name = code === "mul" ? "混合语言" : new Intl.DisplayNames(["zh-CN"], { type: "language" }).of(code);
    return name + " → 简体中文";
  }

  function translationSourceLabel(translation) {
    if (translation.source === "ai") return translation.sourceName || "AI 翻译";
    return translation.source === "youdao" ? "有道翻译" : "百度翻译";
  }

  function normalizeLookupText(value) {
    const edge = /^[\s"“”‘’()[\]{}<>.,;:!?，。；：！？、]+|[\s"“”‘’()[\]{}<>.,;:!?，。；：！？、]+$/g;
    const text = String(value || "").normalize("NFC").replace(edge, "").replace(/\s+/g, " ");
    return /^[A-Za-z]+(?:['’-][A-Za-z]+)*$/.test(text) && text.length <= 120 ? text : "";
  }

  function normalizeTranslationText(value, multilingual) {
    const text = String(value || "").normalize("NFC").trim().replace(/\s+/g, " ");
    if (!text || text.length > 500) return "";
    const chars = Array.from(text);
    if (chars.some((char) => /\p{L}/u.test(char) && !/[A-Za-z]/.test(char))) {
      return multilingual && chars.some((char) => /\p{L}/u.test(char) && !/\p{Script=Han}/u.test(char))
        ? text : "";
    }
    const words = text.match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g) || [];
    return words.length >= 2 ? text : "";
  }

  function classifySelection(value, multilingual = false) {
    const definition = normalizeLookupText(value);
    if (definition) return { mode: "definition", text: definition };
    const translation = normalizeTranslationText(value, multilingual);
    return translation ? { mode: "translation", text: translation } : null;
  }

  function wordAtOffset(value, offset) {
    const text = String(value || "");
    const isWordCharacter = (character) => /[A-Za-z'’-]/.test(character || "");
    let cursor = Math.min(Math.max(Number(offset) || 0, 0), text.length);
    if (!isWordCharacter(text[cursor]) && isWordCharacter(text[cursor - 1])) cursor -= 1;
    if (!isWordCharacter(text[cursor])) return "";
    let start = cursor;
    let end = cursor + 1;
    while (start > 0 && isWordCharacter(text[start - 1])) start -= 1;
    while (end < text.length && isWordCharacter(text[end])) end += 1;
    return normalizeLookupText(text.slice(start, end));
  }

  // 划词卡片的开关独立于词典、翻译提供商和笔记路径，旧安装默认全部显示。
  const cardDefaults = Object.freeze({
    wordSaveEnabled: true,
    obsidianEnabled: true,
    contextEnabled: true,
    followUpEnabled: true,
    grammarEnabled: true,
    sentenceSaveEnabled: true,
    speechEnabled: true,
    englishEnabled: true,
    examplesEnabled: true,
    metadataEnabled: true,
  });

  function followUpFeatures(scope) {
    const required = ["followUpEnabled"];
    if (scope === "context") required.push("contextEnabled");
    if (scope === "sentence" || scope === "part") required.push("grammarEnabled");
    return required;
  }

  const triggerModes = {
    icon: ["点击图标", "选中文字后显示图标，点击才查询。复制文字不会触发翻译。"],
    auto: ["自动查询", "选中后直接查询，在线翻译可能产生费用。"],
    double: ["双击查词", "双击英文单词查词。翻译句子时，先选中再按 Alt + Q。"],
    alt: ["按住 Alt 划词", "按住 Alt 选中文字，松开鼠标后查询。"],
    shortcut: ["仅快捷键", "选中文字后按 Alt + Q 查询。"],
  };

  const pdfModes = { ask: "首次询问", reader: "词汇阅读器", browser: "Chrome 阅读器" };

  function pdfMode(value) {
    if (value === true) return "reader";
    if (value === false) return "browser";
    return "ask";
  }

  function populateReadingModes(trigger, pdf) {
    for (const [key, [name, hint]] of Object.entries(triggerModes)) {
      const option = new Option(name, key);
      option.title = hint.includes("Alt + Q") ? hint : hint + " 快捷键：Alt + Q";
      trigger.add(option);
    }
    for (const [key, name] of Object.entries(pdfModes)) pdf.add(new Option(name, key));
    trigger.addEventListener("change", () => chrome.storage.local.set({ triggerMode: trigger.value }));
    pdf.addEventListener("change", () => chrome.storage.local.set({
      autoOpenPdfEnabled: pdf.value === "ask" ? null : pdf.value === "reader",
    }));
  }

  function createSelectionDispatcher(onAction, timers = {}) {
    const setTimer = timers.set || ((callback, delay) => setTimeout(callback, delay));
    const clearTimer = timers.clear || ((timer) => clearTimeout(timer));
    let pendingTimer = null;
    function cancel() {
      if (pendingTimer !== null) clearTimer(pendingTimer);
      pendingTimer = null;
    }
    return {
      cancel,
      schedule(readSelection, context, delay = 0, multilingual = false) {
        cancel();
        pendingTimer = setTimer(() => {
          pendingTimer = null;
          const selection = readSelection();
          const action = classifySelection(selection ? selection.toString() : "", multilingual);
          if (action) onAction(action, selection, context);
        }, delay);
      },
    };
  }

  function positionPopover(rect, popover, viewport) {
    const gap = 8;
    const margin = 12;
    const left = Math.min(
      Math.max(margin, viewport.width - popover.width - margin),
      Math.max(margin, rect.left + (rect.right - rect.left - popover.width) / 2),
    );
    const below = viewport.height - rect.bottom;
    const useBelow = below >= popover.height + gap || below >= rect.top;
    const rawTop = useBelow ? rect.bottom + gap : rect.top - popover.height - gap;
    const top = Math.min(
      Math.max(margin, viewport.height - popover.height - margin),
      Math.max(margin, rawTop),
    );
    return { left: Math.round(left), top: Math.round(top), placement: useBelow ? "below" : "above" };
  }

  function isSafePdfSource(value) {
    try {
      return ["http:", "https:", "file:"].includes(new URL(value).protocol);
    } catch (_error) {
      return false;
    }
  }

  function addPdfBypass(value) {
    const url = new URL(value);
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.set("ovcNative", "1");
    url.hash = fragment.toString();
    return url.toString();
  }

  function hasPdfBypass(value) {
    try {
      return new URLSearchParams(new URL(value).hash.slice(1)).get("ovcNative") === "1";
    } catch (_error) {
      return false;
    }
  }

  function shouldRedirectPdf(state) {
    return Boolean(state && state.autoOpen && state.topLevel && state.hasPdfEmbed && !state.bypass);
  }

  function createNativeClient(connect, idFactory) {
    const pending = new Map();
    const makeId = idFactory || (() => crypto.randomUUID());
    let port = null;
    function ensurePort() {
      if (port) return port;
      port = connect();
      port.onMessage.addListener((response) => {
        const request = pending.get(response && response.requestId);
        if (!request) return;
        pending.delete(response.requestId);
        request.resolve(response);
      });
      port.onDisconnect.addListener(() => {
        // 轻量版首次探测未安装的宿主时，断开原因由调用方处理。
        void globalThis.chrome?.runtime?.lastError;
        port = null;
        for (const request of pending.values()) request.reject(new Error("本地服务连接已断开"));
        pending.clear();
      });
      return port;
    }
    return {
      send(payload) {
        const requestId = makeId();
        return new Promise((resolve, reject) => {
          pending.set(requestId, { resolve, reject });
          try {
            ensurePort().postMessage({ ...payload, requestId });
          } catch (error) {
            pending.delete(requestId);
            port = null;
            reject(error);
          }
        });
      },
    };
  }

  return {
    aiPresets,
    findAiPreset,
    activePack,
    cardDefaults,
    followUpFeatures,
    triggerModes,
    pdfMode,
    populateReadingModes,
    addPdfBypass,
    canForwardNativeAction,
    classifySelection,
    createMeaningBadgeController,
    createSelectionDispatcher,
    createNativeClient,
    dictionarySourceLabel,
    formatTranslationPreview,
    translationDirection,
    translationSourceLabel,
    hasPdfBypass,
    isSafePdfSource,
    meaningStyleBadge,
    menuTitles,
    nativeProtocolMismatch,
    normalizeMeaningStyle,
    normalizeSettings,
    normalizeLookupText,
    notificationFor,
    positionPopover,
    safeMessage,
    shouldDismissPopover,
    shouldHandleSelectionEvent,
    shouldRedirectPdf,
    withMeaningStyle,
    wordAtOffset,
  };
});
