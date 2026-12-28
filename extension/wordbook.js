"use strict";

const $ = (id) => document.getElementById(id);
const tabs = document.querySelectorAll("nav button");
const batch = 50;
let library = [];
let queries = [];
let limit = batch;
let historyLimit = batch;
let active = "library";
let reviewing;
let revealed = false;
let noteSettings;
let revision = 0;
let dueTimer;

function element(tag, text, style) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (style) node.className = style;
  return node;
}

function button(text, click, style) {
  const control = element("button", text, style);
  control.type = "button";
  control.onclick = click;
  return control;
}

function notify(text = "") {
  $("status").hidden = !text;
  $("status").textContent = text;
}

function storageError() {
  notify("无法访问本地生词本，请检查浏览器的存储权限和可用空间。");
}

function when(time) {
  return new Date(time).toLocaleString("zh-CN", {
    month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
  });
}

function origin(card) {
  return [card.source, card.page && "PDF 第 " + card.page + " 页"].filter(Boolean).join(" · ");
}

function context(card, node) {
  if (card.sentence) node.append(element("blockquote", card.sentence));
  if (card.source || card.page) {
    const label = origin(card);
    if (/^https?:\/\//.test(card.source)) {
      const link = element("a", label);
      link.href = card.source;
      link.target = "_blank";
      link.rel = "noreferrer";
      node.append(link);
    } else {
      node.append(element("p", label, "hint"));
    }
  }
}

function dueCards(now) {
  return library.filter((card) => card.due <= now)
    .sort((a, b) => a.due - b.due || b.lookups - a.lookups);
}

async function refresh() {
  const version = ++revision;
  try {
    const data = await Wordbook.list();
    if (version !== revision) return;
    library = data.words;
    queries = data.history.sort((a, b) => b.time - a.time);
    $("record").checked = data.enabled;
    $("total").textContent = library.length;
    $("export").disabled = !library.length;
    $("clear").disabled = !queries.length;
    $("filters").hidden = !library.length;
    $("welcome").hidden = Boolean(library.length);
    updateDue();
    if (active === "history") renderHistory();
  } catch { storageError(); }
}

function updateDue() {
  const now = Date.now();
  const cards = dueCards(now);
  $("due").textContent = cards.length;
  clearTimeout(dueTimer);
  const next = library.reduce((earliest, card) => card.due > now ? Math.min(earliest, card.due) : earliest, Infinity);
  if (Number.isFinite(next)) dueTimer = setTimeout(updateDue, Math.min(2147483647, next - Date.now() + 50));
  if (active === "review") renderReview(cards, next);
  if (active === "library") renderWords();
}

function noteAction(card, target, text) {
  return button(text, async (event) => {
    const control = event.currentTarget;
    control.disabled = true;
    try {
      const payload = { action: "add_entry", text: card.word, target };
      if (target === "section") payload.sectionName = noteSettings.selectedSection;
      const result = await chrome.runtime.sendMessage({ kind: "native", payload, edition: "full" });
      notify(result?.message || (result?.ok ? "已写入笔记" : "写入失败"));
    } catch {
      notify("无法连接本地服务");
    } finally { control.disabled = false; }
  });
}

function wordRow(card) {
  const row = element("details");
  const summary = element("summary");
  const heading = element("div");
  heading.append(element("strong", card.word));
  if (card.phonetic) heading.append(element("span", "/" + card.phonetic + "/", "phonetic"));
  heading.append(element("p", card.meaning, "summary-meaning"));
  const due = card.due <= Date.now();
  const state = due ? "待复习" : "下次复习 " + when(card.due);
  summary.append(heading, element("span", state, due ? "pending" : "hint"));
  const body = element("div", "", "detail");
  context(card, body);
  body.append(element("p", "查询 " + card.lookups + " 次  ·  复习 " + card.reviews
    + " 次  ·  熟悉度 " + card.level + "/5", "hint"));
  const actions = element("div", "", "actions");
  if (noteSettings?.edition === "full" && noteSettings.obsidianEnabled !== false && ClipperUi.activePack(noteSettings)) {
    if (noteSettings.sectionFile && noteSettings.selectedSection) {
      actions.append(noteAction(card, "section", "写入 " + noteSettings.selectedSection));
    }
    if (noteSettings.appendFile) actions.append(noteAction(card, "append", "写入笔记末尾"));
    if (actions.childElementCount) {
      body.append(element("p", "写入时重新查离线词典，遵循当前笔记设置，不附原句或来源。", "hint"));
    }
  }
  actions.append(button("移出生词本", async () => {
    if (!confirm("移除「" + card.word + "」及其复习进度？已写入的笔记不受影响。")) return;
    try {
      await Wordbook.remove(card);
      notify("已移出「" + card.word + "」");
      await refresh();
    } catch { storageError(); }
  }, "remove"));
  body.append(actions);
  row.append(summary, body);
  return row;
}

function renderWords() {
  const query = $("search").value.trim().toLowerCase();
  const items = library.filter((card) => [card.word, card.meaning, card.sentence]
    .some((text) => text.toLowerCase().includes(query)));
  const sorts = {
    name: (a, b) => a.id.localeCompare(b.id),
    due: (a, b) => a.due - b.due,
    added: (a, b) => b.added - a.added,
    lookups: (a, b) => b.lookups - a.lookups,
  };
  items.sort(sorts[$("order").value]);
  const list = $("words");
  const opened = new Set(Array.from(list.querySelectorAll("details[open]"), (item) => item.dataset.word));
  list.replaceChildren(...items.slice(0, limit).map((card) => {
    const row = wordRow(card);
    row.dataset.word = card.id;
    row.open = opened.has(card.id);
    return row;
  }));
  $("more").hidden = items.length <= limit;
  if (library.length && !items.length) list.append(element("p", "没有匹配的单词", "empty"));
}

function renderReview(cards, next) {
  const panel = $("flashcard");
  panel.replaceChildren();
  const current = cards.find((item) => item.id === reviewing?.id && item.added === reviewing.added
    && item.reviews === reviewing.reviews);
  if (!current) revealed = false;
  reviewing = current || cards[0];
  const card = reviewing;
  if (!card) {
    panel.append(element("h2", library.length ? "本轮复习完成" : "还没有待复习的单词"),
      element("p", library.length ? "下次复习：" + when(next) : "收藏一个单词，就可以开始第一次复习。", "hint"),
      button("查看我的单词", () => show("library")));
    return;
  }

  panel.append(element("p", "本轮剩余 " + cards.length + " 词 · 已查询 " + card.lookups + " 次", "hint"),
    element("h2", card.word));
  if (card.phonetic) panel.append(element("p", "/" + card.phonetic + "/", "hint"));
  if (!revealed) {
    panel.append(button("查看释义", () => {
      revealed = true;
      updateDue();
      panel.querySelector("button")?.focus();
    }, "primary"));
    return;
  }
  panel.append(element("p", card.meaning, "answer"));
  context(card, panel);
  const ratings = element("div", "", "ratings");
  for (const [grade, name] of [["again", "没记住"], ["hard", "有印象"], ["known", "记住了"]]) {
    const control = button(name, async () => {
      for (const item of ratings.children) item.disabled = true;
      try {
        const changed = await Wordbook.review(card, grade);
        notify(changed ? "" : "其他页面已更新这张卡片，已跳过重复操作。");
        await refresh();
      } catch {
        for (const item of ratings.children) item.disabled = false;
        storageError();
      }
    }, grade === "known" ? "primary" : "");
    control.append(element("small", Wordbook.schedule(card, grade).label + "后"));
    ratings.append(control);
  }
  panel.append(ratings);
}

function renderHistory() {
  const list = $("queries");
  list.replaceChildren(...queries.slice(0, historyLimit).map((item) => {
    const row = element("div", "", "query");
    row.append(element("strong", item.word), element("span", item.count + " 次"), element("time", when(item.time)));
    return row;
  }));
  $("more-history").hidden = queries.length <= historyLimit;
  if (!queries.length) list.append(element("p", "暂无查词记录", "empty"));
}

function show(page) {
  active = page;
  notify();
  for (const tab of tabs) {
    const section = $(tab.getAttribute("aria-controls"));
    section.hidden = section.id !== page;
    if (section.hidden) tab.removeAttribute("aria-current");
    else tab.setAttribute("aria-current", "page");
  }
  if (page !== "review") revealed = false;
  void refresh();
}

function download(cards, format) {
  const quoted = (text) => '"' + String(text).replaceAll('"', '""') + '"';
  const csv = (text) => quoted(/^\s*[=+\-@]/.test(text) ? "'" + text : text);
  const plain = (text) => text.replace(/[\r\n\t]+/g, " ");
  const markdown = (text) => plain(text).replace(/[\\[\]*_<>#!~|]/g, "\\$&").replaceAll("\x60", "\\\x60");
  const pronunciation = (card) => card.phonetic ? "/" + card.phonetic + "/" : "";
  let data;
  let suffix = format;
  if (format === "csv") {
    const rows = cards.map((card) => [card.word, pronunciation(card), card.meaning, card.sentence,
      origin(card), card.lookups, card.reviews, card.level, new Date(card.due).toISOString()].map(csv).join(","));
    data = "\ufeff单词,音标,释义,原句,来源,查询次数,复习次数,熟悉度,下次复习时间\r\n" + rows.join("\r\n");
  } else if (format === "anki") {
    suffix = "txt";
    data = "#separator:Tab\n#html:false\n#columns:Front\tBack\n" + cards.map((card) => {
      const back = [pronunciation(card), card.meaning, card.sentence, origin(card)].filter(Boolean).join(" · ");
      return quoted(card.word) + "\t" + quoted(plain(back));
    }).join("\n");
  } else {
    data = "# 生词本\n\n" + cards.map((card) => [
      "## " + card.word, markdown(pronunciation(card)), markdown(card.meaning),
      card.sentence && "> " + markdown(card.sentence), origin(card) && "来源：" + markdown(origin(card)),
    ].filter(Boolean).join("\n\n")).join("\n\n");
  }
  const link = element("a");
  link.href = URL.createObjectURL(new Blob([data], { type: (format === "csv" ? "text/csv" : "text/plain") + ";charset=utf-8" }));
  link.download = "生词本-" + new Date().toISOString().slice(0, 10) + "." + suffix;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

for (const tab of tabs) tab.onclick = () => show(tab.getAttribute("aria-controls"));
for (const cancel of document.querySelectorAll("[data-cancel]")) cancel.onclick = () => cancel.closest("dialog").close();
$("search").oninput = $("order").onchange = () => { limit = batch; renderWords(); };
$("more").onclick = () => { limit += batch; renderWords(); };
$("more-history").onclick = () => { historyLimit += batch; renderHistory(); };
$("record").onchange = async (event) => {
  const enabled = event.target.checked;
  try {
    await Wordbook.enableHistory(enabled);
    notify(enabled ? "已开启查词记录" : "已停止记录，已有记录仍保留。");
  } catch {
    $("record").checked = !enabled;
    storageError();
  }
};
$("clear").onclick = async () => {
  if (!confirm("清空所有单词查询记录？已收藏的单词和复习进度会保留。")) return;
  try {
    await Wordbook.clearHistory();
    notify("已清空查词记录");
    await refresh();
  } catch { storageError(); }
};
$("new-word").onclick = () => {
  $("editor").querySelector(".hint").textContent = "";
  $("editor").showModal();
};
$("add-form").onsubmit = async (event) => {
  event.preventDefault();
  const word = $("word").value.trim();
  const meaning = $("meaning").value.trim();
  const hint = $("editor").querySelector(".hint");
  if (!word || ClipperUi.normalizeLookupText(word) !== word || !meaning) {
    hint.textContent = "请填写一个英文单词和释义";
    return;
  }
  try {
    const added = await Wordbook.add({ word, meaning, sentence: $("sentence").value.trim() });
    if (!added) {
      hint.textContent = "已有这个单词，原释义和复习进度已保留。";
      return;
    }
    $("editor").close();
    $("add-form").reset();
    $("search").value = "";
    $("order").value = "added";
    show("library");
    notify("已加入「" + word + "」");
  } catch { hint.textContent = "保存失败，请检查本地存储空间"; }
};
$("export").onclick = () => $("exporter").showModal();
$("export-form").onsubmit = (event) => {
  event.preventDefault();
  download(library, $("format").value);
  $("exporter").close();
};

async function loadBook() {
  if (globalThis.chrome?.storage?.local) {
    noteSettings = await chrome.storage.local.get([
      "edition", "obsidianEnabled", "sectionFile", "selectedSection", "appendFile", "activeDictionary", "dictionaries",
    ]).catch(() => undefined);
  }
  await refresh();
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void loadBook();
});
globalThis.chrome?.storage?.onChanged.addListener((changes, area) => {
  if (area === "local" && ["edition", "obsidianEnabled", "selectedSection", "sectionFile", "appendFile", "activeDictionary"]
    .some((key) => changes[key])) void loadBook();
});
void loadBook();
