// 只在扩展页与后台打开，网页脚本不直接访问词库。
const Wordbook = (() => {
  "use strict";

  let connection;
  function open() {
    if (!connection) {
      connection = new Promise((resolve, reject) => {
        const request = indexedDB.open("vocabulary-clipper", 1);
        request.onupgradeneeded = () => {
          for (const name of ["words", "history", "preferences", "dictionary"]) {
            request.result.createObjectStore(name, { keyPath: "id" });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => { connection = null; reject(request.error); };
      });
    }
    return connection;
  }

  function read(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  // 同一事务中读、改、写，避免多个标签页重复收藏或覆盖复习进度。
  async function run(names, mode, work) {
    const db = await open();
    const tx = db.transaction(names, mode);
    const done = new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error || new Error("词库更新中断"));
    });
    try {
      const result = await work(...names.map((name) => tx.objectStore(name)));
      await done;
      return result;
    } catch (error) {
      try { tx.abort(); } catch { /* 事务已结束 */ }
      await done.catch(() => {});
      throw error;
    }
  }

  const key = (word) => word.toLowerCase().replaceAll("’", "'");
  const day = 86400000;
  const intervals = [1, 3, 7, 14, 30, 60];

  function schedule(card, grade) {
    if (grade === "again") return { level: 0, delay: 600000, label: "10 分钟" };
    const level = grade === "hard" ? Math.max(0, card.level - 1) : Math.min(5, card.level + 1);
    // 本轮反复查过的词缩短间隔，下一次复习后重新统计。
    const days = grade === "hard" ? 1 : intervals[Math.max(0, level - Math.min(2, card.repeats))];
    return { level, delay: days * day, label: days + " 天" };
  }

  async function lookedUp(word, privateWindow) {
    const id = key(word);
    return run(["words", "history", "preferences"], privateWindow ? "readonly" : "readwrite",
      async (words, history, prefs) => {
        const card = await read(words.get(id));
        if (privateWindow) return Boolean(card);
        const now = Date.now();
        if (card) {
          card.lookups++;
          card.repeats++;
          card.due = Math.min(card.due, now + day / Math.min(4, card.repeats));
          words.put(card);
        }
        if ((await read(prefs.get("history")))?.enabled) {
          const last = await read(history.get(id));
          history.put({ id, word, count: (last?.count || 0) + 1, time: now });
        }
        return Boolean(card);
      });
  }

  function add({ word, meaning, phonetic, sentence, source, page, fromLookup = false }) {
    if (!word || ClipperUi.normalizeLookupText(word) !== word || typeof meaning !== "string" || !meaning.trim()) {
      throw new Error("请填写一个英文单词和释义");
    }
    return run(["words", "history"], "readwrite", async (words, history) => {
      const id = key(word);
      if (await read(words.get(id))) return false;
      const count = (await read(history.get(id)))?.count || 0;
      const now = Date.now();
      words.add({
        id, word, meaning: meaning.trim(), phonetic: phonetic || "", sentence: sentence || "",
        source: source || "", page: Number.isInteger(page) && page > 0 ? page : null,
        added: now, due: now, level: 0, reviews: 0,
        lookups: Math.max(count, Number(fromLookup)), repeats: Math.max(0, count - 1),
      });
      return true;
    });
  }

  function review(card, grade) {
    return run(["words"], "readwrite", async (words) => {
      const latest = await read(words.get(card.id));
      if (!latest || latest.added !== card.added || latest.reviews !== card.reviews) return false;
      const next = schedule(latest, grade);
      latest.level = next.level;
      latest.repeats = 0;
      latest.reviews++;
      latest.due = Date.now() + next.delay;
      words.put(latest);
      return true;
    });
  }

  function remove(card) {
    return run(["words"], "readwrite", async (words) => {
      const latest = await read(words.get(card.id));
      if (latest?.added === card.added) words.delete(card.id);
    });
  }

  function list() {
    return run(["words", "history", "preferences"], "readonly", async (words, history, prefs) => ({
      words: await read(words.getAll()),
      history: await read(history.getAll()),
      enabled: Boolean((await read(prefs.get("history")))?.enabled),
    }));
  }

  function enableHistory(enabled) {
    return run(["preferences"], "readwrite", (prefs) => prefs.put({ id: "history", enabled }));
  }

  function clearHistory() {
    return run(["history"], "readwrite", (history) => history.clear());
  }

  // 先完整解析，再原子替换。格式错误或空间不足时保留旧词典。
  async function importDictionary(file) {
    if (file.size > 10 * 1024 * 1024) throw new Error("请选择不超过 10 MB 的词表");
    const entries = new Map();
    const lines = (await file.text()).split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      if (!line.trim()) continue;
      const fields = line.split("\t").map((value) => value.trim());
      const [word, meaning, phonetic = ""] = fields;
      if (!word || word !== ClipperUi.normalizeLookupText(word) || !meaning || fields.length > 3) {
        throw new Error("第 " + (index + 1) + " 行格式错误，请使用制表符分隔单词、释义和可选音标");
      }
      entries.set(key(word), { id: key(word), word, meaning, phonetic });
    }
    if (!entries.size) throw new Error("词表为空");
    await run(["dictionary"], "readwrite", (store) => {
      store.clear();
      for (const entry of entries.values()) store.add(entry);
    });
    return entries.size;
  }

  function dictionary(word) {
    return run(["dictionary"], "readonly", (store) => read(word ? store.get(key(word)) : store.count()));
  }

  return { lookedUp, add, review, schedule, remove, list, enableHistory, clearHistory, importDictionary, dictionary };
})();
