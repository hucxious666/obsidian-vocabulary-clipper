importScripts("lib.js");

const HOST_NAME = "com.local.obsidian_vocabulary_clipper";
const MENU_SECTION = "add-to-section";
const MENU_APPEND = "append-to-note";
const nativeClient = ClipperUi.createNativeClient(() => chrome.runtime.connectNative(HOST_NAME));
let pendingCounts = Promise.resolve();
let menuRevision = 0;
let listWrites = Promise.resolve();

// 多个标签页同时操作时，基于最近一次成功保存的列表更新。
async function updateList(message) {
  if (message.kind === "save_sentence") {
    const { sourceText, translatedText, saved } = message;
    if (typeof sourceText !== "string" || !sourceText.trim() || sourceText.length > 500) return false;
    if (saved && (typeof translatedText !== "string" || !translatedText.trim())) return false;
    const { savedSentences } = await chrome.storage.local.get({ savedSentences: [] });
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

// 只保留当天的成功次数，不保存选区或网页内容。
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

async function loadMeaningStyle() {
  const settings = await chrome.storage.local.get({ meaningStyle: "covered" });
  return ClipperUi.normalizeMeaningStyle(settings.meaningStyle);
}

const badgeController = ClipperUi.createMeaningBadgeController({
  readStyle: loadMeaningStyle,
  setBackground: (color) => chrome.action.setBadgeBackgroundColor({ color }),
  setText: (text) => chrome.action.setBadgeText({ text }),
});

async function sendNative(payload) {
  try {
    const request = ClipperUi.withMeaningStyle(payload, await loadMeaningStyle());
    const response = await nativeClient.send(request);
    if (response?.ok) countSuccess(payload.action, response);
    return response;
  } catch (error) {
    return { ok: false, status: "write_failed", message: "无法连接本地服务，请重新运行安装脚本" };
  }
}

async function loadSettings(saved) {
  const response = saved?.dictionaries ? saved : await sendNative({ action: "get_settings" });
  if (!response?.ok && response?.status !== "invalid") {
    return chrome.storage.local.get(["sectionFile", "appendFile", "selectedSection", "activeDictionary", "dictionaries"]);
  }
  const settings = ClipperUi.normalizeSettings(response);
  settings.translationProvider = response.translationProvider || "off";
  settings.aiService = ClipperUi.findAiPreset(response.aiProtocol, response.aiEndpoint)?.name || "自定义 AI";
  settings.aiModel = response.aiModel || "";
  await chrome.storage.local.set(settings);
  return settings;
}

async function syncMenus(saved) {
  const revision = ++menuRevision;
  const [settings, meaningStyle] = await Promise.all([loadSettings(saved), loadMeaningStyle()]);
  if (revision !== menuRevision) return;
  const titles = ClipperUi.menuTitles(settings, meaningStyle);
  await chrome.contextMenus.removeAll();
  if (revision !== menuRevision || !ClipperUi.activePack(settings)) return;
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
  const optionsUrl = chrome.runtime.getURL("options.html");
  if (!ClipperUi.canForwardNativeAction(message.payload.action, sender.url || "", optionsUrl)) {
    sendResponse({ ok: false, status: "invalid", message: "此操作只能从扩展设置页执行" });
    return false;
  }
  sendNative(message.payload).then((response) => {
    sendResponse(response);
    const settingsActions = new Set([
      "get_settings", "save_settings", "select_dictionary", "select_section",
      "create_section", "create_section_and_add_entry",
    ]);
    if (response?.ok && settingsActions.has(message.payload.action)) void syncMenus(response);
    if (["add_entry", "create_section_and_add_entry"].includes(message.payload.action)) {
      void showResult(response);
    }
  });
  return true;
});

async function initializeUi() {
  await Promise.all([syncMenus(), syncModeBadge()]);
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local" && changes.meaningStyle) void initializeUi();
});
chrome.runtime.onInstalled.addListener(({ reason }) => {
  if (reason === "install") void chrome.runtime.openOptionsPage();
});

// v1.7 会在启动时缓存词典状态。首次写入这份缓存前，先区分新装和原有用户。
async function initializeReading() {
  const previous = await chrome.storage.local.get(["triggerMode", "activeDictionary", "doubleClickLookupEnabled"]);
  if (!previous.triggerMode) {
    const upgrade = "activeDictionary" in previous || "doubleClickLookupEnabled" in previous;
    await chrome.storage.local.set({ triggerMode: upgrade ? "auto" : "icon" });
  }
  await initializeUi();
}

chrome.runtime.onStartup.addListener(initializeReading);
void initializeReading();
