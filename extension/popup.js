"use strict";

const styleInputs = Array.from(document.querySelectorAll('input[name="meaning-style"]'));
const currentSection = document.querySelector("#current-section");
const modeHint = document.querySelector("#mode-hint");
const switches = document.querySelectorAll(".check-row input");
const pause = document.querySelector("#pause-site");
const trigger = document.querySelector("#trigger-mode");
const pdfMode = document.querySelector("#pdf-mode");
ClipperUi.populateReadingModes(trigger, pdfMode);
let site = "";
let inReader = false;

function applyState(settings) {
  const pack = ClipperUi.activePack(settings);
  const ai = settings.translationProvider === "ai";
  const provider = settings.needsSessionKey ? "请在设置中填写会话密钥"
    : ai ? [settings.aiService || "AI", settings.aiModel].filter(Boolean).join(" · ")
    : settings.translationProvider === "traditional" ? "百度翻译" : "已关闭";
  document.querySelector("#pack").textContent = pack?.name || "未启用";
  document.querySelector("#provider").textContent = provider;
  document.querySelector("#provider").title = provider;
  document.querySelector("#multi-row").hidden = !ai;
  for (const input of switches) input.checked = Boolean(settings[input.id]);
  trigger.value = settings.triggerMode;
  trigger.title = trigger.selectedOptions[0].title;
  pdfMode.value = ClipperUi.pdfMode(settings.autoOpenPdfEnabled);
  const counts = settings.dailyCounts?.day === new Date().toDateString() ? settings.dailyCounts : {};
  for (const key of ["lookedUp", "translated", "added"]) {
    document.getElementById(key).textContent = counts[key] || 0;
  }
  const notes = settings.obsidianEnabled && pack && (settings.sectionFile || settings.appendFile);
  document.querySelector("#note-settings").hidden = !notes;
  document.querySelector("#chapter-row").hidden = !notes || !settings.sectionFile || !settings.selectedSection;
  currentSection.textContent = settings.selectedSection || "";
  currentSection.title = currentSection.textContent;
  const style = ClipperUi.normalizeMeaningStyle(settings.meaningStyle);
  const selected = styleInputs.find((input) => input.value === style);
  if (selected) selected.checked = true;
  modeHint.textContent = style === "plain"
    ? "新词条显示释义，图标标注「明」。"
    : "仅遮蔽新词条的释义。";
  const paused = settings.pausedSites.includes(site);
  pause.hidden = !site || (!inReader && !settings.doubleClickLookupEnabled);
  pause.title = site;
  pause.querySelector("span").textContent = paused ? "恢复本站划词" : "暂停本站划词";
  pause.querySelector("path").setAttribute("d", paused ? "M7 4v16l12-8Z" : "M8 5v14m8-14v14");
}

async function load() {
  const settings = await chrome.storage.local.get({
    meaningStyle: "covered", selectedSection: "", sectionFile: "", appendFile: "",
    obsidianEnabled: ClipperUi.cardDefaults.obsidianEnabled,
    doubleClickLookupEnabled: true, autoOpenPdfEnabled: null, multilingualEnabled: false, triggerMode: "icon",
    translationProvider: "off", aiService: "", aiModel: "", activeDictionary: "", dictionaries: [],
    dailyCounts: {}, pausedSites: [], needsSessionKey: false,
  });
  applyState(settings);
}

function reportError() {
  const error = document.querySelector("#panel-error");
  error.hidden = false;
  error.textContent = "无法同步设置，请重新打开面板。";
}

for (const input of switches) {
  input.addEventListener("change", () => {
    chrome.storage.local.set({ [input.id]: input.checked }).catch(() => {
      input.checked = !input.checked;
      reportError();
    });
  });
}

pause.addEventListener("click", async () => {
  if (!site) return;
  try {
    const { pausedSites } = await chrome.storage.local.get({ pausedSites: [] });
    const response = await chrome.runtime.sendMessage({ kind: "pause_site", site, paused: !pausedSites.includes(site) });
    if (!response?.ok) reportError();
  } catch { reportError(); }
});

for (const input of styleInputs) {
  input.addEventListener("change", async () => {
    if (!input.checked) return;
    const meaningStyle = ClipperUi.normalizeMeaningStyle(input.value);
    await chrome.storage.local.set({ meaningStyle: meaningStyle }).catch(reportError);
  });
}

document.querySelector("#open-options").addEventListener("click", () => {
  void chrome.runtime.openOptionsPage();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local") void load().catch(reportError);
});

async function initialize() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  inReader = tab?.url?.startsWith(chrome.runtime.getURL("viewer.html?"));
  const url = inReader ? new URL(tab.url).searchParams.get("src") : tab?.url;
  if (/^https?:\/\//.test(url) && ClipperUi.isSafePdfSource(url)) site = new URL(url).hostname;
  await load();
}

void initialize().catch(reportError);
