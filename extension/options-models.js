let modelListRevision = 0;

function resetAiModels(hint = "配置已变化，请重新获取模型列表；当前模型 ID 保留。") {
  modelListRevision += 1;
  const select = document.querySelector("#ai-model-select");
  select.replaceChildren();
  const option = document.createElement("option");
  option.value = "";
  option.textContent = "请获取当前服务的模型列表";
  select.append(option);
  select.disabled = true;
  document.querySelector("#fetch-ai-models").disabled = false;
  document.querySelector("#ai-model-status").textContent = hint;
}

function populateAiModels(models) {
  const select = document.querySelector("#ai-model-select");
  select.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = "请选择模型（或在下方手动填写）";
  select.append(placeholder);
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model.id;
    option.textContent = model.name && model.name !== model.id ? `${model.name} (${model.id})` : model.id;
    select.append(option);
  }
  select.value = models.some((model) => model.id === elements.aiModel.value) ? elements.aiModel.value : "";
  select.disabled = models.length === 0;
}

async function fetchAiModels() {
  resetAiModels();
  const revision = modelListRevision;
  const button = document.querySelector("#fetch-ai-models");
  const status = document.querySelector("#ai-model-status");
  button.disabled = true;
  status.textContent = "正在获取模型列表…";
  try {
    const response = await callNative({
      action: "list_ai_models", aiProtocol: elements.aiProtocol.value,
      aiEndpoint: elements.aiEndpoint.value, aiApiKey: elements.aiApiKey.value,
    });
    if (revision !== modelListRevision) return;
    if (!response?.ok || !Array.isArray(response.models)) {
      status.textContent = `${response?.message || "模型列表获取失败"}；可手动填写模型 ID。`;
      return;
    }
    populateAiModels(response.models);
    status.textContent = response.models.length
      ? `已获取 ${response.models.length} 个模型，选择后点击“保存设置”生效。`
      : "服务未返回可用模型，可手动填写模型 ID。";
  } catch (_error) {
    if (revision === modelListRevision) status.textContent = "无法连接本地服务，可手动填写模型 ID。";
  } finally {
    if (revision === modelListRevision) button.disabled = false;
  }
}

function selectAiModel() {
  const value = document.querySelector("#ai-model-select").value;
  if (value) elements.aiModel.value = value;
}

function syncAiModelSelection() {
  const select = document.querySelector("#ai-model-select");
  select.value = Array.from(select.options).some((option) => option.value === elements.aiModel.value)
    ? elements.aiModel.value : "";
}
