const DEFAULTS = {
  credentialsConfigured: false,
  youdaoCredentialsConfigured: false,
  doubleClickLookupEnabled: true,
  autoOpenPdfEnabled: true,
  activeDictionary: "ecdict",
  dictionaries: [],
  translationProvider: "traditional",
  aiProtocol: "responses",
  aiEndpoint: "https://api.openai.com/v1",
  aiModel: "",
  aiCredentialsConfigured: false,
};
const NATIVE_PROTOCOL_VERSION = 4;
const PROTOCOL_RELOAD_COOLDOWN_MS = 15_000;
let canSuggestAi = true;
let savedSectionFile = "";

const elements = {
  sectionFile: document.querySelector("#section-file"),
  appendFile: document.querySelector("#append-file"),
  section: document.querySelector("#section-select"),
  newSection: document.querySelector("#new-section"),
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
  dictionary: document.querySelector("#dictionary-select"),
  dictionaryStatus: document.querySelector("#dictionary-status"),
  translationProvider: document.querySelector("#translation-provider"),
  multilingual: document.querySelector("#multilingual"),
  aiProtocol: document.querySelector("#ai-protocol"),
  aiEndpoint: document.querySelector("#ai-endpoint"),
  aiModel: document.querySelector("#ai-model"),
  aiApiKey: document.querySelector("#ai-api-key"),
  aiCredentialStatus: document.querySelector("#ai-credential-status"),
};

function callNative(payload) {
  return chrome.runtime.sendMessage({ kind: "native", payload });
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
  });
}

async function recoverNativeProtocol(response) {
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
  const canCreate = loaded && file === savedSectionFile;
  elements.newSection.disabled = !canCreate;
  elements.newSection.placeholder = canCreate ? "例如：Match Review" : "保存设置后可新增章节";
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
  elements.dictionary.replaceChildren();
  for (const dictionary of dictionaries || []) {
    const option = document.createElement("option");
    option.value = dictionary.id;
    option.textContent = dictionary.installed ? dictionary.name : `${dictionary.name}（未安装）`;
    option.disabled = !dictionary.installed;
    option.selected = dictionary.id === selected;
    elements.dictionary.append(option);
  }
  const active = (dictionaries || []).find((item) => item.id === selected);
  const ready = Boolean(active && active.installed);
  elements.dictionaryStatus.textContent = ready ? "已安装" : "未安装";
  elements.dictionaryStatus.classList.toggle("ready", ready);
}

function updateProviderFields() {
  const useAi = elements.translationProvider.value === "ai";
  document.querySelector("#multilingual-settings").hidden = !useAi;
  document.querySelector("#baidu-settings").hidden = useAi;
  document.querySelector("#youdao-settings").hidden = useAi;
}

function suggestAiProvider() {
  if (!canSuggestAi || elements.appId.value.trim() || elements.secretKey.value.trim()) return;
  if (!elements.aiApiKey.value.trim() || !elements.aiModel.value.trim()) return;
  elements.translationProvider.value = "ai";
  updateProviderFields();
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
  canSuggestAi = !value.credentialsConfigured;
  updateProviderFields();
  elements.aiProtocol.value = value.aiProtocol;
  elements.aiEndpoint.value = value.aiEndpoint;
  elements.aiModel.value = value.aiModel;
  elements.aiCredentialStatus.textContent = value.aiCredentialsConfigured ? "已安全配置" : "未配置";
  elements.aiCredentialStatus.classList.toggle("ready", value.aiCredentialsConfigured);
  updateAiEndpointHint();
  resetAiModels("填好地址和 Key 即可获取模型，也可直接填写模型 ID。");
}

async function load() {
  const [response, preferences] = await Promise.all([
    callNative({ action: "get_settings" }),
    chrome.storage.local.get({
      doubleClickLookupEnabled: true,
      autoOpenPdfEnabled: true,
      multilingualEnabled: false,
    }),
  ]);
  if (await recoverNativeProtocol(response)) return;
  await chrome.storage.local.remove("nativeProtocolReloadAt");
  applySettings(response && response.ok ? response : DEFAULTS);
  elements.doubleClickLookup.checked = preferences.doubleClickLookupEnabled;
  elements.autoOpenPdf.checked = preferences.autoOpenPdfEnabled;
  elements.multilingual.checked = preferences.multilingualEnabled;
  if (!response || !response.ok) showMessage("请保存设置并配置所选翻译服务的凭据。", true);
  if (response?.ok && response.aiCredentialsConfigured) void fetchAiModels();
}

async function saveBrowserPreferences() {
  await chrome.storage.local.set({
    doubleClickLookupEnabled: elements.doubleClickLookup.checked,
    autoOpenPdfEnabled: elements.autoOpenPdf.checked,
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
  suggestAiProvider();
  const traditional = elements.translationProvider.value === "traditional";
  const multilingualEnabled = !traditional && elements.multilingual.checked;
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
    aiProtocol: elements.aiProtocol.value,
    aiEndpoint: elements.aiEndpoint.value,
    aiModel: elements.aiModel.value,
    aiApiKey: elements.aiApiKey.value,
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
  showMessage(response.message ? `设置已保存。${response.message}` : "设置已保存，右键菜单已更新。");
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
  showMessage("正在测试词典、翻译服务和已配置的笔记…");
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
  showMessage(`当前词典已切换为 ${active ? active.name : response.activeDictionary}。`);
}

async function manageDictionaries() {
  const response = await callNative({ action: "open_dictionary_manager" });
  if (await recoverNativeProtocol(response)) return;
  showMessage((response && response.message) || "无法打开词典下载器", !response || !response.ok);
}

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
elements.translationProvider.addEventListener("change", () => {
  canSuggestAi = false;
  updateProviderFields();
});
document.querySelector("#ai-model-select").addEventListener("change", () => {
  selectAiModel();
  suggestAiProvider();
});
elements.aiModel.addEventListener("input", () => { syncAiModelSelection(); suggestAiProvider(); });
elements.aiProtocol.addEventListener("change", () => { updateAiEndpointHint(); resetAiModels(); });
elements.aiEndpoint.addEventListener("input", () => resetAiModels());
elements.aiApiKey.addEventListener("input", () => { resetAiModels(); suggestAiProvider(); });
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
elements.autoOpenPdf.addEventListener("change", saveBrowserPreferences);
load();
