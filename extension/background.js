importScripts("lib.js", "wordbook-db.js", "lite-ai.js", "lite-service.js");

const HOST_NAME = "com.local.obsidian_vocabulary_clipper";
const MENU_SECTION = "add-to-section";
const MENU_APPEND = "append-to-note";
const supportsNative = chrome.runtime.getManifest().permissions.includes("nativeMessaging");
const nativeClient = ClipperUi.createNativeClient(() => chrome.runtime.connectNative(HOST_NAME));
let pendingCounts = Promise.resolve();
let menuRevision = 0;
let listWrites = Promise.resolve();
let edition;
const optionsUrl = chrome.runtime.getURL("options.html");
const wordbookUrl = chrome.runtime.getURL("wordbook.html");

// 多个标签页同时操作时，基于最近一次成功保存的列表更新。
async function updateList(message) {
  if (message.kind === "save_sentence") {
    const { sourceText, translatedText, saved } = message;
    if (typeof sourceText !== "string" || !sourceText.trim() || sourceText.length > 500) return false;
    if (saved && (typeof translatedText !== "string" || !translatedText.trim())) return false;
    const { savedSentences, sentenceSaveEnabled } = await chrome.storage.local.get({
      savedSentences: [], sentenceSaveEnabled: ClipperUi.cardDefaults.sentenceSaveEnabled,
    });
    if (saved && !sentenceSaveEnabled) return false;
    const next = savedSentences.filter((item) => item.sourceText !== sourceText);
    if (saved) next.unshift({ sourceText, translatedText });
    await chrome.storage.local.set({ savedSentences: next });
  } else {
    const { site, paused } = message;
    if (!site || typeof site !== "string" || typeof paused !== "boolean") return false;
    const { pausedSites } = await chrome.storage.local.get({ pausedSites: [] });
    const next = pausedSites.filter((name) => name !== site);
    if (paused) next.unshift(site);
    await chrome.storage.local.set({ pausedSites: next });
  }
  return true;
}

// 今日次数与可选的单词历史分开统计。
function countSuccess(action, response) {
  const key = response.status === "added" ? "added"
    : action === "translate_selection" || (action === "lookup_definition" && response.translation) ? "translated"
      : action === "lookup_definition" ? "lookedUp" : "";
  if (!key) return;
  pendingCounts = pendingCounts.then(async () => {
    const { dailyCounts } = await chrome.storage.local.get("dailyCounts");
    const day = new Date().toDateString();
    const counts = dailyCounts?.day === day ? dailyCounts : { day };
    counts[key] = (counts[key] || 0) + 1;
    await chrome.storage.local.set({ dailyCounts: counts });
  }).catch(() => console.warn("无法更新今日统计"));
}

function loadNotePreferences() {
  return chrome.storage.local.get({ meaningStyle: "covered", obsidianEnabled: ClipperUi.cardDefaults.obsidianEnabled });
}

const badgeController = ClipperUi.createMeaningBadgeController({
  readStyle: async () => {
    const { obsidianEnabled, meaningStyle } = await loadNotePreferences();
    return edition === "full" && obsidianEnabled ? meaningStyle : "covered";
  },
  setBackground: (color) => chrome.action.setBadgeBackgroundColor({ color }),
  setText: (text) => chrome.action.setBadgeText({ text }),
});

async function requestService(payload, mode) {
  if (mode === "lite") {
    try {
      return await LiteService.handle(payload);
    } catch (error) {
      return { ok: false, status: "invalid", message: error.constructor === Error
        ? error.message : "轻量版操作失败，请检查本地存储和服务配置" };
    }
  }
  try {
    return await nativeClient.send(payload);
  } catch (error) {
    return { ok: false, status: "unavailable", message: "无法连接本地服务，请检查安装或在通用设置切换至轻量版" };
  }
}

function requiredFeatures({ action, scope }) {
  switch (action) {
    case "add_entry":
    case "create_section_and_add_entry":
    case "create_section":
    case "select_section": return ["obsidianEnabled"];
    case "explain_context": return ["contextEnabled"];
    case "analyze_grammar": return ["grammarEnabled"];
    case "ask_reading": return ClipperUi.followUpFeatures(scope);
    default: return [];
  }
}

async function sendNative(payload, privateWindow = false, expectedEdition) {
  await ready;
  const mode = edition;
  if (!mode || (expectedEdition && expectedEdition !== mode)) {
    return { ok: false, message: "服务设置已变化，请刷新页面后重试" };
  }
  // 已打开的卡片和右键菜单可能尚未收到设置变化，发送前再检查一次。
  const required = requiredFeatures(payload);
  if (required.length) {
    const preferences = await chrome.storage.local.get([...required, "meaningStyle"]);
    if (required.some((key) => preferences[key] === false)) {
      return { ok: false, status: "disabled", message: "此功能已在「通用设置 → 划词卡片」中关闭", edition: mode };
    }
    payload = ClipperUi.withMeaningStyle(payload, preferences.meaningStyle);
  }
  const response = await requestService(payload, mode);
  if (response?.ok) {
    countSuccess(payload.action, response);
    if (payload.action === "lookup_definition" && (response.definition || response.translation)) {
      try {
        response.inWordbook = await Wordbook.lookedUp(payload.text, privateWindow);
      } catch {
        console.warn("生词本暂时不可用，本次查词未计入学习记录");
      }
    }
  }
  return { ...response, edition: mode };
}

async function loadSettings(response, mode) {
  if (!response?.ok) {
    return chrome.storage.local.get(["sectionFile", "appendFile", "selectedSection", "activeDictionary", "dictionaries"]);
  }
  const settings = ClipperUi.normalizeSettings(response);
  settings.edition = mode;
  settings.translationProvider = response.translationProvider || "off";
  settings.needsSessionKey = mode === "lite" && settings.translationProvider === "ai" && !response.aiCredentialsConfigured;
  settings.aiService = ClipperUi.findAiPreset(response.aiProtocol, response.aiEndpoint)?.name || "自定义 AI";
  settings.aiModel = response.aiModel || "";
  await chrome.storage.local.set(settings);
  return settings;
}

async function syncMenus(saved, mode = edition) {
  const revision = ++menuRevision;
  const [settings, { meaningStyle, obsidianEnabled }] = await Promise.all([loadSettings(saved, mode), loadNotePreferences()]);
  if (revision !== menuRevision) return;
  const titles = ClipperUi.menuTitles(settings, meaningStyle);
  await chrome.contextMenus.removeAll();
  if (revision !== menuRevision || !obsidianEnabled || mode === "lite" || !ClipperUi.activePack(settings)) return;
  if (settings.sectionFile && settings.selectedSection) {
    chrome.contextMenus.create({ id: MENU_SECTION, title: titles.section, contexts: ["selection"] });
  }
  if (settings.appendFile) {
    chrome.contextMenus.create({ id: MENU_APPEND, title: titles.append, contexts: ["selection"] });
  }
}

async function syncModeBadge() {
  await badgeController.sync();
}

async function showSuccess() {
  await badgeController.showSuccess();
}

async function showResult(response) {
  const notification = ClipperUi.notificationFor(response);
  if (!notification) {
    await showSuccess();
    return;
  }
  await chrome.notifications.create({
    type: "basic",
    iconUrl: chrome.runtime.getURL("icon.png"),
    title: notification.title,
    message: notification.message,
  });
}

chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId !== MENU_SECTION && info.menuItemId !== MENU_APPEND) return;
  const target = info.menuItemId === MENU_SECTION ? "section" : "append";
  const response = await sendNative({ action: "add_entry", target, text: info.selectionText || "" });
  await showResult(response);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.kind === "open_wordbook") {
    chrome.tabs.create({ url: wordbookUrl }).then(() => sendResponse({ ok: true }), () => sendResponse({ ok: false }));
    return true;
  }
  if (message?.kind === "save_word") {
    chrome.storage.local.get("wordSaveEnabled").then(async ({ wordSaveEnabled }) => {
      if (wordSaveEnabled === false) return sendResponse({ ok: false });
      const added = await Wordbook.add({ ...message.card, fromLookup: true });
      sendResponse({ ok: true, added });
    }).catch(() => sendResponse({ ok: false }));
    return true;
  }
  if (message?.kind === "switch_edition" && sender.url === optionsUrl) {
    switchEdition(message.edition).then(sendResponse, () => sendResponse({ ok: false, message: "切换失败，请重试" }));
    return true;
  }
  if (message?.kind === "save_sentence" || message?.kind === "pause_site") {
    listWrites = listWrites.then(() => updateList(message)).catch(() => false);
    listWrites.then((ok) => sendResponse({ ok }));
    return true;
  }
  if (message && message.kind === "open_pdf_viewer") {
    if (!ClipperUi.isSafePdfSource(message.sourceUrl) || !sender.tab || !sender.tab.id) {
      sendResponse({ ok: false, status: "invalid", message: "PDF 地址无效" });
      return false;
    }
    const viewer = chrome.runtime.getURL("viewer.html");
    chrome.tabs.update(sender.tab.id, {
      url: `${viewer}?src=${encodeURIComponent(message.sourceUrl)}`,
    }).then(
      () => sendResponse({ ok: true, status: "ok" }),
      () => sendResponse({ ok: false, status: "write_failed", message: "无法打开 PDF 阅读器" }),
    );
    return true;
  }
  if (!message || message.kind !== "native" || typeof message.payload !== "object") return false;
  if (!ClipperUi.canForwardNativeAction(message.payload.action, sender.url || "", optionsUrl)) {
    sendResponse({ ok: false, status: "invalid", message: "此操作只能从扩展设置页执行" });
    return false;
  }
  sendNative(message.payload, sender.tab?.incognito, message.edition).then(async (response) => {
    const settingsActions = new Set([
      "get_settings", "save_settings", "select_dictionary", "select_section",
      "create_section", "create_section_and_add_entry",
    ]);
    if (response?.ok && response.edition === edition && settingsActions.has(message.payload.action)) {
      const mode = response.edition;
      const settings = response.dictionaries ? response : await requestService({ action: "get_settings" }, mode);
      if (mode === edition) {
        await syncMenus(settings).catch(() => console.warn("未能刷新右键菜单，请重新打开设置页"));
      }
    }
    sendResponse(response);
    if (["add_entry", "create_section_and_add_entry"].includes(message.payload.action)) {
      void showResult(response);
    }
  }).catch(() => sendResponse({ ok: false, message: "无法同步浏览器设置，请重新打开扩展" }));
  return true;
});

async function switchEdition(mode) {
  await ready;
  if (!["lite", "full"].includes(mode)) return { ok: false, message: "无效的版本" };
  if (mode === "full" && !supportsNative) {
    return { ok: false, message: "请先安装完整版，再重新加载扩展并切换版本。" };
  }
  const settings = await requestService({ action: "get_settings" }, mode);
  if (!settings.ok) return settings;
  await syncMenus(settings, mode);
  edition = mode;
  void syncModeBadge();
  return { ...settings, edition };
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && (changes.meaningStyle || changes.obsidianEnabled)) {
    void ready.then(() => syncMenus());
    void syncModeBadge();
  }
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.runtime.openOptionsPage();
});

// v1.7 会在启动时缓存词典状态。首次写入这份缓存前，先区分新装和原有用户。
async function initializeReading() {
  const previous = await chrome.storage.local.get(["triggerMode", "activeDictionary", "doubleClickLookupEnabled", "edition"]);
  if (!previous.triggerMode) {
    const upgrade = "activeDictionary" in previous || "doubleClickLookupEnabled" in previous;
    await chrome.storage.local.set({ triggerMode: upgrade ? "auto" : "icon" });
  }
  // 独立轻量版不探测宿主，旧版词典缓存也不能让它进入完整版。
  edition = supportsNative ? previous.edition || "full" : "lite";
  let settings = await requestService({ action: "get_settings" }, edition);
  if (edition === "full" && !previous.edition && !previous.activeDictionary && settings.status === "unavailable") {
    edition = "lite";
    settings = await requestService({ action: "get_settings" }, edition);
  }
  await syncMenus(settings);
}

const ready = initializeReading().catch(() => console.warn("浏览设置尚未同步，请在设置页刷新"));
chrome.runtime.onStartup.addListener(() => ready.then(syncModeBadge));
void ready.then(syncModeBadge);
