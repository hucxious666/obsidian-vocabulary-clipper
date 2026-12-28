const DEFAULTS = {
  credentialsConfigured: false,
  youdaoCredentialsConfigured: false,
  doubleClickLookupEnabled: true,
  autoOpenPdfEnabled: null,
  activeDictionary: "ecdict",
  dictionaries: [],
  translationProvider: "off",
  aiProtocol: "responses",
  aiEndpoint: "https://api.openai.com/v1",
  aiModel: "",
  aiCredentialsConfigured: false,
};
const NATIVE_PROTOCOL_VERSION = 4;
const PROTOCOL_RELOAD_COOLDOWN_MS = 15_000;
let savedAi = DEFAULTS;
let savedSectionFile = "";
let edition;

const elements = {
  sectionFile: document.querySelector("#section-file"),
  appendFile: document.querySelector("#append-file"),
  section: document.querySelector("#section-select"),
  newSection: document.querySelector("#new-section"),
  obsidianEnabled: document.querySelector('[name="obsidianEnabled"]'),
  sentenceSaveEnabled: document.querySelector('[name="sentenceSaveEnabled"]'),
  appId: document.querySelector("#app-id"),
  secretKey: document.querySelector("#secret-key"),
  credentialStatus: document.querySelector("#credential-status"),
  youdaoAppKey: document.querySelector("#youdao-app-key"),
  youdaoSecretKey: document.querySelector("#youdao-secret-key"),
  youdaoCredentialStatus: document.querySelector("#youdao-credential-status"),
  youdaoTestText: document.querySelector("#youdao-test-text"),
  youdaoPreview: document.querySelector("#youdao-preview"),
  message: document.querySelector("#message"),
  doubleClickLookup: document.querySelector("#double-click-lookup"),
  autoOpenPdf: document.querySelector("#auto-open-pdf"),
  trigger: document.querySelector("#trigger-mode"),
  dictionary: document.querySelector("#dictionary-select"),
  dictionaryStatus: document.querySelector("#dictionary-status"),
  translationProvider: document.querySelector("#translation-provider"),
  multilingual: document.querySelector("#multilingual"),
  aiPreset: document.querySelector("#ai-preset"),
  aiProtocol: document.querySelector("#ai-protocol"),
  aiEndpoint: document.querySelector("#ai-endpoint"),
  aiModel: document.querySelector("#ai-model"),
  aiApiKey: document.querySelector("#ai-api-key"),
  aiCredentialStatus: document.querySelector("#ai-credential-status"),
};

const cardSwitches = document.querySelectorAll(".card-switches input");

function applyCardSwitch(input, enabled) {
  input.checked = enabled;
  if (input === elements.obsidianEnabled) updateSectionControls();
  if (input === elements.sentenceSaveEnabled && !sentences.length) renderFavorites(sentences);
}

for (const input of cardSwitches) {
  input.addEventListener("change", async () => {
    const enabled = input.checked;
    input.disabled = true;
    try {
      await chrome.storage.local.set({ [input.name]: enabled });
      showMessage("");
    } catch {
      applyCardSwitch(input, !enabled);
      showMessage("未能保存划词卡片设置，请重试。", true);
    } finally {
      input.disabled = false;
    }
  });
}

function callNative(payload) {
  return chrome.runtime.sendMessage({ kind: "native", payload, edition });
}

function showMessage(text, error = false) {
  elements.message.textContent = text;
  elements.message.classList.toggle("error", error);
}

const categories = document.querySelectorAll("nav button[aria-controls]");
for (const button of categories) {
  button.addEventListener("click", () => {
    if (button.hasAttribute("aria-current")) return;
    for (const item of categories) {
      const page = document.getElementById(item.getAttribute("aria-controls"));
      page.hidden = item !== button;
      if (item === button) item.setAttribute("aria-current", "page");
      else item.removeAttribute("aria-current");
    }
    document.querySelector(".pages").scrollTop = 0;
    showMessage("");
  });
}

const guide = document.querySelector("#guide");
document.querySelector("#open-wordbook").onclick = () => window.open("wordbook.html", "_blank", "noopener");
const switchEdition = document.querySelector("#switch-edition");
switchEdition.onclick = async () => {
  const next = edition === "lite" ? "full" : "lite";
  if (!confirm("切换后将重新加载设置，未保存的输入会丢失。两版共用生词本，翻译配置和密钥各自独立。继续吗？")) return;
  switchEdition.disabled = true;
  try {
    const response = await chrome.runtime.sendMessage({ kind: "switch_edition", edition: next });
    if (!response?.ok) return showMessage(response?.message || "切换失败", true);
    location.reload();
  } catch {
    showMessage("无法切换，请重新打开扩展设置。", true);
  } finally { switchEdition.disabled = false; }
};
document.querySelector("#open-guide").addEventListener("click", () => guide.showModal());
document.querySelector("#skip-guide").addEventListener("click", () => guide.close());
guide.addEventListener("close", () => {
  if (chrome.storage?.local) void chrome.storage.local.set({ guideDismissed: true });
});
for (const button of guide.querySelectorAll("[data-start]")) {
  button.addEventListener("click", () => {
    const start = button.dataset.start;
    guide.close();
    const ai = start === "ai" || start === "multi";
    const page = ai ? "translation" : start === "notes" ? "notes" : "general";
    document.querySelector(`nav [aria-controls="${page}"]`).click();
    if (ai) {
      elements.translationProvider.value = "ai";
      if (start === "multi") elements.multilingual.checked = true;
      updateProviderFields();
      elements.aiPreset.focus();
      showMessage("选择服务商，填写密钥并选择模型，保存后生效。");
    } else if (start === "dictionary") {
      document.querySelector(edition === "lite" ? "#import-dictionary" : "#manage-dictionaries").focus();
      showMessage(edition === "lite" ? "导入本地词表后即可查词。" : "打开词典管理器下载词典，完成后刷新并选择。");
    } else if (start === "pdf") {
      elements.autoOpenPdf.focus();
      showMessage("选择打开方式后，重新打开 PDF 即可。");
    } else {
      elements.sectionFile.focus();
      showMessage("选择要收集到的 Markdown 文件并保存。");
    }
  });
}

async function recoverNativeProtocol(response) {
  if (response?.edition === "lite") return false;
  if (!ClipperUi.nativeProtocolMismatch(response, NATIVE_PROTOCOL_VERSION)) return false;
  const state = await chrome.storage.local.get({ nativeProtocolReloadAt: 0 });
  const now = Date.now();
  if (now - Number(state.nativeProtocolReloadAt) < PROTOCOL_RELOAD_COOLDOWN_MS) {
    showMessage("扩展与本地服务版本仍不一致，请重新运行安装脚本。", true);
    return true;
  }
  await chrome.storage.local.set({ nativeProtocolReloadAt: now });
  showMessage("检测到本地服务已更新，正在重新加载扩展…");
  setTimeout(() => chrome.runtime.reload(), 100);
  return true;
}

function updateSectionControls() {
  const file = elements.sectionFile.value.trim();
  const loaded = file && file === elements.section.dataset.file;
  document.querySelector("#section-settings").hidden = !loaded;
  elements.section.disabled = !loaded;
  const canWrite = elements.obsidianEnabled.checked;
  document.querySelector("#notes-off").hidden = canWrite;
  const canCreate = canWrite && loaded && file === savedSectionFile;
  elements.newSection.disabled = !canCreate;
  elements.newSection.placeholder = !canWrite ? "已关闭写入 Obsidian"
    : canCreate ? "例如：Match Review" : "保存设置后可新增章节";
  document.querySelector("#create-section").disabled = !canCreate;
}

function populateSections(sections, selected) {
  elements.section.dataset.file = elements.sectionFile.value.trim();
  elements.section.replaceChildren();
  for (const value of sections || []) {
    const option = document.createElement("option");
    option.value = String(value);
    option.textContent = String(value);
    option.selected = String(value).toLocaleLowerCase() === String(selected).toLocaleLowerCase();
    elements.section.append(option);
  }
  updateSectionControls();
}

function populateDictionaries(dictionaries, selected) {
  const ready = Boolean(ClipperUi.activePack({ dictionaries, activeDictionary: selected }));
  elements.dictionary.replaceChildren(new Option("不使用离线词典", "none", false, !ready));
  for (const dictionary of dictionaries || []) {
    const option = document.createElement("option");
    option.value = dictionary.id;
    option.textContent = dictionary.installed ? dictionary.name : `${dictionary.name}（未安装）`;
    option.disabled = !dictionary.installed;
    option.selected = dictionary.installed && dictionary.id === selected;
    elements.dictionary.append(option);
  }
  const installed = dictionaries.some((item) => item.installed);
  elements.dictionaryStatus.textContent = ready ? "已启用" : installed ? "未启用" : "未安装";
  elements.dictionaryStatus.classList.toggle("ready", ready);
  document.querySelector("#note-dictionary-hint").hidden = ready;
}

function updateProviderFields() {
  const useAi = elements.translationProvider.value === "ai";
  const traditional = elements.translationProvider.value === "traditional";
  document.querySelector("#ai-settings").hidden = !useAi && !traditional;
  document.querySelector("#ai-title").textContent = useAi ? "AI 服务" : "AI 阅读辅助（选填）";
  document.querySelector("#provider-hint").textContent = useAi
    ? "短语和句子由 AI 翻译。未启用离线词典时，选中的单词也会发送给 AI。"
    : traditional ? "百度翻译英文短语和句子，有道作为后备。可单独配置 AI 解释词义、分析语法和回答追问。"
      : "关闭后，查词只使用本地词典。需要翻译或语法分析时可选择 AI 翻译。";
  document.querySelector("#multilingual-settings").hidden = !useAi;
  document.querySelector("#baidu-settings").hidden = !traditional;
  document.querySelector("#youdao-settings").hidden = !traditional;
}

for (const preset of ClipperUi.aiPresets) {
  elements.aiPreset.add(new Option(preset.name, preset.name));
}
elements.aiPreset.add(new Option("自定义兼容接口", "custom"));

function updatePresetFields() {
  const custom = elements.aiPreset.value === "custom";
  document.querySelector("#custom-api").hidden = !custom;
  const address = document.querySelector("#preset-address");
  address.textContent = custom ? "" : elements.aiEndpoint.value;
  const configured = savedAi.aiCredentialsConfigured
    && savedAi.aiProtocol === elements.aiProtocol.value && savedAi.aiEndpoint === elements.aiEndpoint.value;
  elements.aiCredentialStatus.textContent = configured ? (edition === "lite" ? "本次会话已配置" : "已安全配置") : "未配置";
  elements.aiCredentialStatus.classList.toggle("ready", configured);
  elements.aiApiKey.placeholder = configured ? "已配置时留空保持不变" : "填写该服务商的 API Key";
  updateAiEndpointHint();
}

function changeAiDestination(resetModel = false) {
  elements.aiApiKey.value = "";
  const saved = elements.aiProtocol.value === savedAi.aiProtocol && elements.aiEndpoint.value === savedAi.aiEndpoint;
  if (resetModel) elements.aiModel.value = saved ? savedAi.aiModel : "";
  document.querySelector("#ai-preview").hidden = true;
  updatePresetFields();
  resetAiModels(saved ? "可获取模型列表或保留原模型。" : "请填写当前服务的密钥，再获取模型列表。");
}

function applySettings(settings) {
  const raw = { ...DEFAULTS, ...(settings || {}) };
  const value = { ...raw, ...ClipperUi.normalizeSettings(raw) };
  elements.sectionFile.value = value.sectionFile;
  savedSectionFile = value.sectionFile;
  elements.appendFile.value = value.appendFile;
  const warning = document.querySelector("#note-warning");
  warning.textContent = value.status === "created" ? "" : value.message || "";
  warning.hidden = !warning.textContent;
  populateSections(value.sections, value.selectedSection);
  populateDictionaries(value.dictionaries, value.activeDictionary);
  elements.credentialStatus.textContent = value.credentialsConfigured ? "已安全配置" : "未配置";
  elements.credentialStatus.classList.toggle("ready", value.credentialsConfigured);
  elements.youdaoCredentialStatus.textContent = value.youdaoCredentialsConfigured
    ? "已安全配置"
    : "未配置";
  elements.youdaoCredentialStatus.classList.toggle("ready", value.youdaoCredentialsConfigured);
  elements.translationProvider.value = value.translationProvider;
  updateProviderFields();
  savedAi = value;
  elements.aiProtocol.value = value.aiProtocol;
  elements.aiEndpoint.value = value.aiEndpoint;
  elements.aiModel.value = value.aiModel;
  elements.aiPreset.value = ClipperUi.findAiPreset(value.aiProtocol, value.aiEndpoint)?.name || "custom";
  updatePresetFields();
  resetAiModels("填写密钥后可获取模型，也可直接填写模型 ID。");
}

function showTrigger(mode) {
  elements.trigger.value = mode;
  document.querySelector("#trigger-hint").textContent = ClipperUi.triggerModes[mode][1];
}

ClipperUi.populateReadingModes(elements.trigger, elements.autoOpenPdf);
elements.trigger.addEventListener("change", () => showTrigger(elements.trigger.value));

async function load() {
  const [response, preferences] = await Promise.all([
    callNative({ action: "get_settings" }),
    chrome.storage.local.get({
      ...ClipperUi.cardDefaults,
      doubleClickLookupEnabled: true,
      autoOpenPdfEnabled: null,
      triggerMode: "icon",
      pausedSites: [],
      savedSentences: [],
      multilingualEnabled: false,
      guideDismissed: false,
    }).then((settings) => {
      // 卡片开关不等本地服务启动，避免迟到的初始值覆盖刚切换的状态。
      for (const input of cardSwitches) applyCardSwitch(input, settings[input.name]);
      return settings;
    }),
  ]);
  if (await recoverNativeProtocol(response)) return;
  edition = response?.edition || "full";
  document.documentElement.dataset.edition = edition;
  document.querySelector("#edition").textContent = edition === "lite" ? "轻量版" : "完整版";
  switchEdition.textContent = edition === "lite" ? "切换到完整版" : "切换到轻量版";
  elements.translationProvider.querySelector("[data-full]").disabled = edition === "lite";
  await chrome.storage.local.remove("nativeProtocolReloadAt");
  applySettings(response && response.ok ? response : DEFAULTS);
  elements.doubleClickLookup.checked = preferences.doubleClickLookupEnabled;
  elements.autoOpenPdf.value = ClipperUi.pdfMode(preferences.autoOpenPdfEnabled);
  showTrigger(preferences.triggerMode);
  renderSites(preferences.pausedSites);
  renderFavorites(preferences.savedSentences);
  elements.multilingual.checked = preferences.multilingualEnabled;
  if (!response?.ok) return showMessage(response?.message || "无法连接本地服务，请检查安装。", true);
  if (response.firstRun && !preferences.guideDismissed && !guide.open) guide.showModal();
  if (edition === "lite" && response.translationProvider === "ai" && !response.aiCredentialsConfigured) {
    showMessage("请在「翻译与语法」中重新填写本次会话的 AI 密钥。");
  }
  if (response.aiCredentialsConfigured && response.translationProvider !== "off") void fetchAiModels();
}

async function saveBrowserPreferences() {
  await chrome.storage.local.set({
    doubleClickLookupEnabled: elements.doubleClickLookup.checked,
  });
  showMessage("浏览体验设置已保存。");
}

async function browse(target) {
  const input = target === "section" ? elements.sectionFile : elements.appendFile;
  const response = await callNative({ action: "browse_file", target, initialPath: input.value });
  if (!response || response.status === "cancelled") return;
  if (!response.ok) return showMessage(response.message || "选择文件失败", true);
  input.value = response.path;
  if (target === "section") {
    const current = elements.section.value;
    populateSections(response.sections, response.sections.includes(current) ? current : response.sections.at(-1));
  }
  showMessage("文件已选择，保存后生效。");
}

async function save() {
  showMessage("正在保存…");
  const traditional = elements.translationProvider.value === "traditional";
  const multilingualEnabled = elements.translationProvider.value === "ai" && elements.multilingual.checked;
  const response = await callNative({
    action: "save_settings",
    sectionFile: elements.sectionFile.value.trim(),
    appendFile: elements.appendFile.value.trim(),
    selectedSection: elements.section.disabled ? "" : elements.section.value,
    appId: traditional ? elements.appId.value : "",
    secretKey: traditional ? elements.secretKey.value : "",
    youdaoAppKey: traditional ? elements.youdaoAppKey.value : "",
    youdaoSecretKey: traditional ? elements.youdaoSecretKey.value : "",
    activeDictionary: elements.dictionary.value,
    translationProvider: elements.translationProvider.value,
    ...(elements.translationProvider.value !== "off" && {
      aiProtocol: elements.aiProtocol.value,
      aiEndpoint: elements.aiEndpoint.value,
      aiModel: elements.aiModel.value,
      aiApiKey: elements.aiApiKey.value,
    }),
  });
  if (!response || !response.ok) return showMessage((response && response.message) || "保存失败", true);
  await chrome.storage.local.set({ multilingualEnabled });
  elements.multilingual.checked = multilingualEnabled;
  elements.appId.value = "";
  elements.secretKey.value = "";
  elements.youdaoAppKey.value = "";
  elements.youdaoSecretKey.value = "";
  elements.aiApiKey.value = "";
  applySettings(response);
  showMessage(response.message ? `设置已保存。${response.message}` : "设置已保存。");
}

async function createSection() {
  showMessage("正在新增章节…");
  const response = await callNative({
    action: "create_section",
    sectionName: elements.newSection.value,
  });
  if (!response || !response.ok) {
    return showMessage((response && response.message) || "新增章节失败", true);
  }
  elements.newSection.value = "";
  populateSections(response.sections, response.selectedSection);
  showMessage(`已新增并选择章节：${response.selectedSection}`);
}

async function testYoudaoTranslation() {
  elements.youdaoPreview.hidden = true;
  elements.youdaoPreview.textContent = "";
  showMessage("正在调用有道文本翻译…");
  const response = await callNative({
    action: "test_youdao_translation",
    text: elements.youdaoTestText.value,
  });
  if (!response || !response.ok) {
    return showMessage((response && response.message) || "有道文本翻译测试失败", true);
  }
  elements.youdaoPreview.textContent = ClipperUi.formatTranslationPreview(response.preview);
  elements.youdaoPreview.hidden = false;
  showMessage(response.message || "有道文本翻译成功。");
}

async function testConnection() {
  showMessage("正在检查已启用的服务和笔记…");
  const response = await callNative({ action: "test_connection" });
  showMessage((response && response.message) || "测试失败", !response || !response.ok);
}

async function refreshDictionaries() {
  const response = await callNative({ action: "get_settings" });
  if (!response || !response.ok) return showMessage((response && response.message) || "刷新失败", true);
  populateDictionaries(response.dictionaries, response.activeDictionary);
  showMessage("词典安装状态已刷新。");
}

async function selectDictionary() {
  const selected = elements.dictionary.value;
  elements.dictionary.disabled = true;
  showMessage("正在切换词典…");
  const response = await callNative({
    action: "select_dictionary",
    dictionaryId: selected,
  });
  elements.dictionary.disabled = false;
  if (await recoverNativeProtocol(response)) return;
  if (!response || !response.ok) {
    const latest = await callNative({ action: "get_settings" });
    if (latest && latest.ok) populateDictionaries(latest.dictionaries, latest.activeDictionary);
    return showMessage((response && response.message) || "切换词典失败", true);
  }
  populateDictionaries(response.dictionaries, response.activeDictionary);
  const active = response.dictionaries.find((item) => item.id === response.activeDictionary);
  showMessage(active ? `当前词典已切换为 ${active.name}。` : "已关闭离线词典。");
}

async function manageDictionaries() {
  const response = await callNative({ action: "open_dictionary_manager" });
  if (await recoverNativeProtocol(response)) return;
  showMessage((response && response.message) || "无法打开词典下载器", !response || !response.ok);
}

const inputFile = document.querySelector("#dictionary-file");
const importButton = document.querySelector("#import-dictionary");
importButton.onclick = () => inputFile.click();
inputFile.onchange = async () => {
  const file = inputFile.files[0];
  inputFile.value = "";
  if (!file || edition !== "lite") return;
  importButton.disabled = true;
  try {
    if (await Wordbook.dictionary() && !confirm("替换当前轻量版词表？生词本和复习进度不会改变。")) return;
    showMessage("正在导入…");
    const count = await Wordbook.importDictionary(file);
    const response = await callNative({ action: "select_dictionary", dictionaryId: "imported" });
    if (!response?.ok) return showMessage("已导入，请刷新列表并手动选择本地词表。", true);
    populateDictionaries(response.dictionaries, response.activeDictionary);
    showMessage("已启用本地词表，共 " + count + " 词。");
  } catch (error) {
    showMessage(error.constructor === Error ? error.message : "导入失败，请检查文件和可用空间。", true);
  } finally { importButton.disabled = false; }
};

function updateAiEndpointHint() {
  const paths = { responses: "/responses", openai: "/chat/completions", anthropic: "/messages" };
  const protocol = elements.aiProtocol.value;
  const suffix = paths[protocol];
  document.querySelector("#ai-endpoint-hint").textContent =
    (protocol === "openai" ? "兼容 Gemini、DeepSeek 等。" : "")
    + `可填基础地址，或以 ${suffix} 结尾的完整地址。`;
}

async function testAiTranslation() {
  const button = document.querySelector("#test-ai");
  const preview = document.querySelector("#ai-preview");
  button.disabled = true;
  preview.hidden = true;
  preview.textContent = "";
  showMessage("正在测试已保存的 AI 配置…");
  try {
    const { multilingualEnabled } = await chrome.storage.local.get({ multilingualEnabled: false });
    const response = await callNative({
      action: "test_ai_translation", text: document.querySelector("#ai-test-text").value,
      multilingual: multilingualEnabled,
    });
    if (!response || !response.ok) return showMessage(response?.message || "AI 翻译测试失败", true);
    preview.textContent = ClipperUi.formatTranslationPreview(response.preview);
    preview.hidden = false;
    showMessage(response.message);
  } catch (_error) {
    showMessage("无法连接本地服务", true);
  } finally {
    button.disabled = false;
  }
}

document.querySelector("#test-ai").addEventListener("click", testAiTranslation);
document.querySelector("#fetch-ai-models").addEventListener("click", fetchAiModels);
elements.translationProvider.addEventListener("change", updateProviderFields);
elements.aiPreset.addEventListener("change", () => {
  const preset = ClipperUi.aiPresets.find((item) => item.name === elements.aiPreset.value);
  if (preset) {
    elements.aiProtocol.value = preset.protocol;
    elements.aiEndpoint.value = preset.endpoint;
  } else if (!ClipperUi.findAiPreset(savedAi.aiProtocol, savedAi.aiEndpoint)) {
    elements.aiProtocol.value = savedAi.aiProtocol;
    elements.aiEndpoint.value = savedAi.aiEndpoint;
  }
  changeAiDestination(true);
});
document.querySelector("#ai-model-select").addEventListener("change", selectAiModel);
elements.aiModel.addEventListener("input", syncAiModelSelection);
elements.aiProtocol.addEventListener("change", () => changeAiDestination());
elements.aiEndpoint.addEventListener("input", () => changeAiDestination());
elements.aiApiKey.addEventListener("input", () => resetAiModels());
document.querySelectorAll("[data-browse]").forEach((button) => {
  button.addEventListener("click", () => browse(button.dataset.browse));
});
elements.sectionFile.addEventListener("input", updateSectionControls);
document.querySelector("#save").addEventListener("click", save);
document.querySelector("#create-section").addEventListener("click", createSection);
document.querySelector("#test").addEventListener("click", testConnection);
document.querySelector("#test-youdao").addEventListener("click", testYoudaoTranslation);
document.querySelector("#refresh-dictionaries").addEventListener("click", refreshDictionaries);
document.querySelector("#manage-dictionaries").addEventListener("click", manageDictionaries);
elements.dictionary.addEventListener("change", selectDictionary);
elements.doubleClickLookup.addEventListener("change", saveBrowserPreferences);
const siteInput = document.querySelector("#site-input");
const search = document.querySelector("#favorite-search");
let sentences = [];

async function updateList(message, success) {
  try {
    const result = await chrome.runtime.sendMessage(message);
    if (!result?.ok) throw new Error();
    showMessage(success);
    return true;
  } catch {
    showMessage("未能更新本地列表，请重试。", true);
    return false;
  }
}

document.querySelector("#site-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const value = siteInput.value.trim();
  let url;
  try {
    url = new URL(value.includes("://") ? value : "https://" + value);
    if (!/^https?:$/.test(url.protocol) || !url.hostname || url.username || url.password) throw new Error();
  } catch {
    siteInput.focus();
    return showMessage("请输入有效的网站域名或 HTTP(S) 网址。", true);
  }
  const site = url.hostname;
  if (await updateList({ kind: "pause_site", site, paused: true }, "已暂停 " + site)) siteInput.value = "";
});

function rowButton(label, click) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.addEventListener("click", click);
  return button;
}

function renderSites(sites) {
  document.querySelector("#site-count").textContent = sites.length;
  document.querySelector("#empty-sites").hidden = sites.length > 0;
  document.querySelector("#site-list").replaceChildren(...sites.map((site) => {
    const row = document.createElement("div");
    const domain = document.createElement("span");
    domain.textContent = site;
    row.append(domain, rowButton("恢复划词", () =>
      updateList({ kind: "pause_site", site, paused: false }, "已恢复 " + site)));
    return row;
  }));
}

function renderFavorites(items) {
  sentences = items;
  search.hidden = !items.length;
  if (!items.length) search.value = "";
  const keyword = search.value.trim().toLowerCase();
  const visible = items.filter(({ sourceText, translatedText }) =>
    sourceText.toLowerCase().includes(keyword) || translatedText.toLowerCase().includes(keyword));
  document.querySelector("#favorite-count").textContent = items.length;
  const empty = document.querySelector("#empty-favorites");
  empty.hidden = visible.length > 0;
  empty.textContent = keyword ? "没有匹配的收藏。"
    : !elements.sentenceSaveEnabled.checked ? "可在「通用设置 → 划词卡片」开启「句子收藏」。"
    : "在网页或 PDF 的翻译浮层中点击「收藏」，就能在这里回看句子。";
  document.querySelector("#favorite-list").replaceChildren(...visible.map(({ sourceText, translatedText }) => {
    const row = document.createElement("div");
    const original = document.createElement("p");
    original.dir = "auto";
    original.textContent = sourceText;
    const translation = document.createElement("p");
    translation.textContent = translatedText;
    row.append(original, translation, rowButton("取消收藏", () =>
      updateList({ kind: "save_sentence", sourceText, saved: false }, "已取消收藏。")));
    return row;
  }));
}
search.addEventListener("input", () => renderFavorites(sentences));

chrome.storage?.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  for (const input of cardSwitches) {
    if (changes[input.name]) applyCardSwitch(input, changes[input.name].newValue ?? ClipperUi.cardDefaults[input.name]);
  }
  if (changes.doubleClickLookupEnabled) elements.doubleClickLookup.checked = changes.doubleClickLookupEnabled.newValue;
  if (changes.triggerMode) showTrigger(changes.triggerMode.newValue || "icon");
  if (changes.autoOpenPdfEnabled) elements.autoOpenPdf.value = ClipperUi.pdfMode(changes.autoOpenPdfEnabled.newValue);
  if (changes.pausedSites) renderSites(changes.pausedSites.newValue || []);
  if (changes.savedSentences) renderFavorites(changes.savedSentences.newValue || []);
  if (changes.multilingualEnabled) elements.multilingual.checked = changes.multilingualEnabled.newValue;
});
load();
