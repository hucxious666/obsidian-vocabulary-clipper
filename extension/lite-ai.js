// 轻量版仅由扩展后台调用。Key 不进入内容脚本、持久化配置或错误消息。
const LiteAi = (() => {
  "use strict";

  const suffixes = { responses: "/responses", openai: "/chat/completions", anthropic: "/messages" };
  function endpoint(protocol, address) {
    const suffix = suffixes[protocol];
    let url;
    try { url = new URL(address); } catch { throw new Error("AI 服务地址无效"); }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (!Object.hasOwn(suffixes, protocol) || (url.protocol !== "https:" && !(local && url.protocol === "http:"))
        || url.username || url.password || /[?#\\\s]/.test(address) || url.port === "0") {
      throw new Error("请使用 HTTPS 地址（本机可用 HTTP），不要包含账号、查询参数或片段");
    }
    const path = url.pathname.replace(/\/+$/, "");
    if (path.endsWith(suffix)) return url.origin + path;
    if (Object.values(suffixes).some((other) => path.endsWith(other))) {
      throw new Error("请检查接口协议与地址是否匹配");
    }
    return url.origin + (path || "/v1") + suffix;
  }

  async function request(config, url, body) {
    if (!config.key) throw new Error("请在「翻译与语法」填写本次浏览器会话的 AI 密钥");
    const headers = { "Content-Type": "application/json" };
    if (config.aiProtocol === "anthropic") {
      headers["x-api-key"] = config.key;
      headers["anthropic-version"] = "2023-06-01";
      headers["anthropic-dangerous-direct-browser-access"] = "true";
    } else {
      headers.Authorization = "Bearer " + config.key;
    }
    const response = await fetch(url, {
      method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined,
      cache: "no-store", credentials: "omit", redirect: "error", signal: AbortSignal.timeout(28000),
    }).catch(() => { throw new Error("AI 连接失败或超时，请检查网络、服务地址与浏览器访问权限"); });
    if (!response.ok) {
      const errors = {
        400: "请求参数无效，请检查接口协议和模型", 401: "请检查本次会话的 AI 密钥",
        402: "账户余额不足", 403: "请检查密钥和模型权限", 404: "接口或模型不存在",
        429: "频率或额度受限，请稍后重试",
      };
      throw new Error((errors[response.status] || "AI 请求失败") + "（HTTP " + response.status + "）");
    }
    try {
      const raw = await response.text();
      if (raw.length > 262144) throw new Error();
      const data = JSON.parse(raw);
      if (!data || data.error) throw new Error();
      return data;
    } catch {
      throw new Error("AI 返回的数据过大或格式有误，请检查服务地址或缩短选区");
    }
  }

  async function models(config) {
    const url = new URL(config.aiEndpoint.slice(0, -suffixes[config.aiProtocol].length) + "/models");
    const found = new Map();
    const anthropic = config.aiProtocol === "anthropic";
    if (anthropic) url.searchParams.set("limit", "100");
    for (let page = 0; page < 10; page++) {
      const result = await request(config, url.href);
      if (!Array.isArray(result.data)) throw new Error("模型列表格式无效，可手动填写模型 ID");
      for (const model of result.data) {
        const id = model?.id;
        if (typeof id !== "string" || !id.trim() || id.length > 200) continue;
        found.set(id, { id, name: typeof model.display_name === "string" ? model.display_name : id });
      }
      if (!anthropic || !result.has_more) return Array.from(found.values());
      if (!result.last_id || result.last_id === url.searchParams.get("after_id")) break;
      url.searchParams.set("after_id", result.last_id);
    }
    throw new Error("模型列表分页异常，可手动填写模型 ID");
  }

  async function complete(config, text, prompt) {
    if (!config.aiModel) throw new Error("请先保存 AI 模型");
    const body = { model: config.aiModel, stream: false };
    const protocol = config.aiProtocol;
    if (protocol === "responses") {
      Object.assign(body, { instructions: prompt, input: text, store: false });
    } else {
      body.messages = [{ role: "user", content: text }];
      if (protocol === "anthropic") {
        Object.assign(body, { system: prompt, max_tokens: 4096 });
      } else {
        body.messages.unshift({ role: "system", content: prompt });
        if (new URL(config.aiEndpoint).hostname === "generativelanguage.googleapis.com") {
          body.model = body.model.replace(/^models\//, "");
        } else {
          body.store = false;
        }
      }
    }
    const result = await request(config, config.aiEndpoint, body);
    let answer;
    if (protocol === "responses" && result.status === "completed" && Array.isArray(result.output)) {
      answer = result.output.filter((item) => item?.type === "message").flatMap((item) => item.content)
        .filter((block) => block?.type === "output_text" && typeof block.text === "string")
        .map((block) => block.text).join("\n");
    } else if (protocol === "anthropic" && ["end_turn", "stop_sequence"].includes(result.stop_reason)
        && Array.isArray(result.content)) {
      answer = result.content.filter((block) => block?.type === "text" && typeof block.text === "string")
        .map((block) => block.text).join("\n");
    } else if (protocol === "openai" && result.choices?.[0]?.finish_reason === "stop") {
      answer = result.choices[0].message?.content;
    }
    if (typeof answer !== "string" || !answer.trim()) throw new Error("AI 未返回完整结果，请缩短选区或更换模型");
    return answer.trim();
  }

  return { endpoint, models, complete };
})();
