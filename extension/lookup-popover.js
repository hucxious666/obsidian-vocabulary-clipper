(function (root) {
  "use strict";

  const icons = {
    lookup: "M3 5q4-2 9 1 5-3 9-1v14q-4-2-9 1-5-3-9-1ZM12 6v14",
    translate: "M3 6h12M9 3v3m3 0c-.6 5-3.6 9-9 12m2-9c1.3 3.4 3.4 5.6 6 7m1 5 5-12 5 12m-8-4h6",
    pin: "m14 3 7 7-3 1-4 4-.4 4L5 10.4 9 10l4-4ZM9 15l-6 6",
    copy: "M9 8h10a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2ZM3 15V5a2 2 0 0 1 2-2h10",
    speak: "M3 9h4l5-4v14l-5-4H3Zm13-1q4 4 0 8m3-11q7 7 0 14",
    retry: "M20 10a8 8 0 1 0-.8 6M20 4v6h-6",
    save: "M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z",
  };

  class LookupPopover {
    constructor(sendNative) {
      this.sendNative = sendNative;
      this.sequence = 0;
      this.anchor = null;
      this.pinned = false;
      this.fixedPoint = null;
      this.speech = null;
      this.dismissOnScroll = false;
      this.multilingualEnabled = false;
      this.translationProvider = "off";
      this.dictionaryEnabled = true;
      this.features = { ...ClipperUi.cardDefaults };
      chrome.storage.local.get({
        ...ClipperUi.cardDefaults, multilingualEnabled: false, translationProvider: "off", activeDictionary: "",
      }).then((settings) => {
        this.translationProvider = settings.translationProvider;
        this.dictionaryEnabled = settings.activeDictionary !== "none";
        this.multilingualEnabled = settings.multilingualEnabled;
        for (const name of Object.keys(this.features)) this.features[name] = settings[name];
        this.syncFeatures();
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (changes.activeDictionary) this.dictionaryEnabled = changes.activeDictionary.newValue !== "none";
        if (changes.translationProvider) this.translationProvider = changes.translationProvider.newValue || "off";
        if (changes.multilingualEnabled) this.multilingualEnabled = changes.multilingualEnabled.newValue === true;
        if (changes.edition && changes.edition.oldValue) this.close();
        const changed = Object.keys(this.features).filter((key) => changes[key]);
        for (const key of changed) this.features[key] = changes[key].newValue ?? ClipperUi.cardDefaults[key];
        if (changed.length) this.syncFeatures();
      });
      this.host = document.createElement("div");
      this.host.id = "obsidian-vocabulary-lookup";
      this.host.dataset.ovcVersion = chrome.runtime.getManifest().version;
      this.host.style.setProperty("all", "initial", "important");
      this.host.style.setProperty("position", "fixed", "important");
      this.host.style.setProperty("z-index", "2147483647", "important");
      this.host.style.setProperty("visibility", "visible", "important");
      this.host.style.setProperty("opacity", "1", "important");
      this.host.style.setProperty("pointer-events", "auto", "important");
      this.host.style.setProperty("display", "none", "important");
      this.shadow = this.host.attachShadow({ mode: "closed" });
      this.card = document.createElement("section");
      this.card.className = "lookup-card";
      this.card.setAttribute("role", "dialog");
      this.card.setAttribute("aria-label", "词汇释义、翻译或语法分析");
      const stylesheet = document.createElement("link");
      stylesheet.rel = "stylesheet";
      stylesheet.href = chrome.runtime.getURL("lookup-popover.css");
      stylesheet.addEventListener("load", () => this.position());
      this.shadow.append(stylesheet, this.card);
      document.documentElement.append(this.host);
      this.bindDismissal();
    }

    get multilingual() {
      return this.translationProvider === "ai" && this.multilingualEnabled;
    }

    // 只切换显示，不重新查询或重建已固定的词卡、分析结果和输入框。
    feature(node, ...keys) {
      node.dataset.requires = keys.join(" ");
      node.classList.toggle("feature-off", keys.some((key) => !this.features[key]));
      return node;
    }

    syncFeatures() {
      if (!this.features.speechEnabled) this.stopSpeech();
      for (const node of this.card.querySelectorAll("[data-requires]")) {
        this.feature(node, ...node.dataset.requires.split(" "));
      }
      this.position();
    }

    supports(action) {
      return action.mode === "definition" ? this.dictionaryEnabled || this.translationProvider === "ai"
        : this.translationProvider !== "off";
    }

    isOffer() {
      return this.card.classList.contains("lookup-offer");
    }

    offer(action, rect, run) {
      if (this.pinned || (this.isOpen() && !this.isOffer())) return;
      this.offeredText = action.text;
      this.anchor = { left: rect.right, right: rect.right, top: rect.top, bottom: rect.bottom };
      this.dismissOnScroll = true;
      this.card.classList.add("lookup-offer");
      const word = action.mode === "definition" && this.dictionaryEnabled;
      const button = this.tool(word ? "lookup" : "translate", word ? "查询单词" : "翻译选区", () => {
        this.close();
        run();
      });
      button.addEventListener("mousedown", (event) => event.preventDefault());
      this.card.replaceChildren(button);
      this.open();
    }

    askPdfReader() {
      const dialog = this.element("dialog", "lookup-card lookup-pdf-choice");
      dialog.setAttribute("aria-label", "选择 PDF 阅读器");
      const actions = this.element("div", "lookup-actions");
      const reader = this.element("button", "lookup-action", "使用词汇阅读器");
      const browser = this.element("button", "lookup-action", "使用 Chrome");
      actions.append(reader, browser);
      dialog.append(
        this.element("strong", "lookup-title", "用哪个阅读器打开 PDF？"),
        this.element("p", "", "词汇阅读器支持划词查词和翻译。将记住本次选择，可在扩展设置中更改。"),
        actions,
      );
      this.shadow.append(dialog);
      this.card.hidden = true;
      this.host.style.setProperty("display", "block", "important");
      return new Promise((resolve) => {
        reader.onclick = () => dialog.close("reader");
        browser.onclick = () => dialog.close("browser");
        dialog.onclose = () => {
          dialog.remove();
          this.card.hidden = false;
          this.close();
          resolve(dialog.returnValue ? dialog.returnValue === "reader" : null);
        };
        dialog.showModal();
      });
    }

    bindDismissal() {
      document.addEventListener("mousedown", (event) => {
        if (
          !this.pinned && this.isOpen()
          && ClipperUi.shouldDismissPopover(event, this.host, this.shadow.activeElement)
        ) this.close();
      }, true);
      document.addEventListener("keydown", (event) => {
        if (event.key !== "Escape" || !this.isOpen()) return;
        if (CSS.supports("selector(select:open)") && this.card.querySelector("select:open")) return;
        this.close();
      }, true);
      window.addEventListener("scroll", (event) => {
        if (
          !this.pinned && this.dismissOnScroll && this.isOpen()
          && ClipperUi.shouldDismissPopover(event, this.host, this.shadow.activeElement)
        ) this.close();
      }, true);
      window.addEventListener("resize", () => {
        if (this.isOpen()) this.pinned ? this.position() : this.close();
      });
      this.card.addEventListener("pointerdown", (event) => this.startDrag(event));
    }

    startDrag(event) {
      if (event.button !== 0 || !event.target.closest(".lookup-header")
          || event.target.closest("button, input, select")) return;
      const { left, top } = this.card.getBoundingClientRect();
      const move = (next) => {
        if (next.pointerId !== event.pointerId) return;
        const dx = next.clientX - event.clientX;
        const dy = next.clientY - event.clientY;
        if (Math.abs(dx) + Math.abs(dy) < 4 && !this.pinned) return;
        if (!this.pinned) this.setPinned(true);
        this.fixedPoint = { left: left + dx, top: top + dy };
        this.position();
      };
      this.card.setPointerCapture(event.pointerId);
      this.card.addEventListener("pointermove", move);
      this.card.addEventListener("lostpointercapture", () => {
        this.card.removeEventListener("pointermove", move);
      }, { once: true });
    }

    setPinned(pinned) {
      this.pinned = pinned;
      const { left, top } = this.card.getBoundingClientRect();
      this.fixedPoint = pinned ? { left, top } : null;
      this.updatePin();
    }

    updatePin() {
      const button = this.card.querySelector(".lookup-pin");
      if (!button) return;
      button.setAttribute("aria-pressed", String(this.pinned));
      button.title = this.pinned ? "取消固定" : "固定浮层";
      button.setAttribute("aria-label", button.title);
    }

    async lookup(word, anchor, context = null) {
      if (!this.dictionaryEnabled && this.translationProvider !== "ai") return;
      this.card.classList.remove("lookup-offer");
      this.stopSpeech();
      const request = ++this.sequence;
      this.anchor = anchor;
      this.dismissOnScroll = true;
      this.renderLoading(word);
      try {
        const response = await this.sendNative({
          action: "lookup_definition", text: word, multilingual: this.multilingual,
        });
        if (request !== this.sequence) return;
        if (!response || !response.ok) {
          this.renderError(word, response && response.message, context);
          return;
        }
        if (response.translation) {
          return this.translate(word, anchor, response, context);
        }
        await this.renderDefinition(response.definition, request, word, context, response.inWordbook);
      } catch (_error) {
        if (request === this.sequence) this.renderError(word, "无法连接本地服务，请重新运行安装脚本", context);
      }
    }

    async translate(text, anchor, lookupResponse = null, context = null) {
      if (this.translationProvider === "off" && !lookupResponse) return;
      this.card.classList.remove("lookup-offer");
      this.stopSpeech();
      const request = ++this.sequence;
      const multilingual = Boolean(lookupResponse) || this.multilingual;
      this.anchor = anchor;
      this.dismissOnScroll = false;
      const header = this.element("header", "lookup-header lookup-topbar");
      const title = this.element("strong", "lookup-title", "划词翻译");
      header.append(title, this.headerTools());
      const original = this.element("div", "lookup-original", text);
      original.dir = "auto";
      const translated = this.element("div", "lookup-loading", multilingual ? "正在识别语言并翻译…" : "正在翻译…");
      const expand = this.element("button", "lookup-expand", "展开原文");
      expand.hidden = true;
      expand.setAttribute("aria-expanded", "false");
      expand.onclick = () => {
        const expanded = original.classList.toggle("expanded");
        expand.textContent = expanded ? "收起原文" : "展开原文";
        expand.setAttribute("aria-expanded", String(expanded));
        this.position();
      };
      this.card.replaceChildren(header, original, expand, translated);
      const retry = () => lookupResponse ? this.lookup(text, anchor, context) : this.translate(text, anchor);
      const reading = new ReadingTools(this);
      if (!multilingual) this.card.append(reading.selectionPanel(text, true));
      this.card.scrollTop = 0;
      this.open();
      let language;
      try {
        const response = lookupResponse || await this.sendNative({ action: "translate_selection", text, multilingual });
        if (request !== this.sequence) return;
        if (!response || !response.ok) {
          translated.className = "lookup-error";
          translated.textContent = response?.message || "翻译失败";
        } else {
          const translation = response.translation;
          language = translation.sourceLanguage;
          title.textContent = ClipperUi.translationDirection(translation) || "划词翻译";
          original.textContent = translation.sourceText || text;
          translated.className = "lookup-translation";
          translated.textContent = translation.translatedText || "";
          const source = ClipperUi.translationSourceLabel(translation);
          translated.after(this.translationTools(translation, retry),
            this.element("div", "lookup-source", `来源：${source}`));
        }
      } catch (_error) {
        if (request !== this.sequence) return;
        translated.className = "lookup-error";
        translated.textContent = "无法连接本地翻译服务";
      }
      if (translated.classList.contains("lookup-error")) {
        translated.append(this.tool("retry", "重新翻译", retry, true));
      }
      if (lookupResponse) {
        this.card.append(this.wordSavePanel(text, lookupResponse.translation.translatedText, "", context, lookupResponse.inWordbook),
          reading.wordPanel(text, context?.sentence));
      } else if (multilingual) {
        const english = (!language || language === "en") && ClipperUi.classifySelection(text)?.mode === "translation";
        this.card.append(reading.selectionPanel(text, english));
      }
      this.open();
    }

    renderLoading(word) {
      const header = this.element("header", "lookup-header");
      header.append(this.element("strong", "lookup-word", word), this.headerTools());
      const loading = this.element("div", "lookup-loading", "正在查询释义…");
      this.card.replaceChildren(header, loading);
      this.card.scrollTop = 0;
      this.open();
    }

    renderError(word, message, context) {
      this.card.replaceChildren();
      const header = this.element("header", "lookup-header");
      header.append(this.element("strong", "lookup-word", word), this.headerTools());
      const error = this.element("div", "lookup-error", message || "词典中没有该单词的释义");
      if (this.translationProvider === "ai" && (!this.dictionaryEnabled || this.multilingual)) {
        error.append(this.tool("retry", "重试", () => this.lookup(word, this.anchor, context), true));
      }
      this.card.append(header, error);
      this.open();
    }

    wordSavePanel(word, meaning, phonetic, context, saved) {
      const panel = this.feature(this.element("div", "lookup-word-save"), "wordSaveEnabled");
      const choice = (label, title) => {
        const wrap = this.element("label");
        const box = this.element("input");
        box.type = "checkbox";
        wrap.title = title;
        wrap.append(box, label);
        panel.append(wrap);
        return box;
      };
      const sentence = context?.sentence && choice("附原句", context.sentence.text);
      const source = (context?.source || context?.page) && choice(
        context.page ? "PDF 第 " + context.page + " 页" : "附来源", context.source || "保留 PDF 页码",
      );
      const showSaved = () => {
        const open = this.tool("save", "已收藏 · 打开生词本", () => {
          void chrome.runtime.sendMessage({ kind: "open_wordbook" });
        }, true);
        open.setAttribute("aria-pressed", "true");
        panel.replaceChildren(open);
      };
      if (saved) {
        showSaved();
        return panel;
      }
      panel.prepend(this.tool("save", "加入生词本", async (button) => {
        button.disabled = true;
        try {
          const result = await chrome.runtime.sendMessage({
            kind: "save_word",
            card: {
              word, meaning, phonetic,
              ...(sentence?.checked && { sentence: context.sentence.text }),
              ...(source?.checked && { source: context.source, page: context.page }),
            },
          });
          if (!result?.ok) throw new Error();
          if (panel.isConnected) {
            showSaved();
            this.notice(result.added ? "已加入生词本" : "生词本中已有此词");
          }
        } catch {
          if (panel.isConnected) this.notice("收藏失败，请检查浏览器存储空间");
        } finally {
          button.disabled = false;
        }
      }, true));
      return panel;
    }

    async renderDefinition(definition, request, word, context, saved) {
      this.card.replaceChildren();
      const header = this.element("header", "lookup-header");
      const heading = this.element("div", "lookup-heading");
      heading.append(
        this.element("strong", "lookup-word", definition.word || ""),
        this.element("span", "lookup-phonetic", definition.phonetic ? `/${definition.phonetic}/` : ""),
      );
      const tools = this.headerTools(definition.word);
      const meaning = definition.groups.map((group) =>
        [group.partOfSpeech, group.definitions.join("；")].filter(Boolean).join(" ")
      ).join("\n");
      tools.prepend(this.tool("copy", "复制释义", (button) => this.copyText(meaning, button)));
      header.append(heading, tools);
      const groups = this.element("div", "lookup-groups");
      for (const group of definition.groups || []) groups.append(this.definitionGroup(group));
      const cached = await chrome.storage.local.get(["sectionFile", "appendFile", "selectedSection", "sections"]);
      if (request !== this.sequence) return;
      const settings = ClipperUi.normalizeSettings(cached);
      const details = LookupDetails.render(definition, (node, key) => this.feature(node, key));
      const source = this.element(
        "div", "lookup-source", `来源：${ClipperUi.dictionarySourceLabel(definition)}`,
      );
      this.card.append(header, this.wordSavePanel(word, meaning, definition.phonetic, context, saved), groups);
      if (this.translationProvider !== "off") this.card.append(new ReadingTools(this).wordPanel(word, context?.sentence));
      this.card.append(...details, source);
      if (settings.sectionFile || settings.appendFile) {
        const status = this.element("div", "lookup-status");
        status.setAttribute("role", "status");
        this.card.append(this.feature(status, "obsidianEnabled"),
          this.feature(this.sectionPanel(definition.word, status, settings), "obsidianEnabled"));
      }
      this.open();
    }

    sectionPanel(word, status, settings) {
      const panel = this.element("div", "lookup-section-panel");
      const actions = this.element("footer", "lookup-actions");
      if (settings.appendFile) {
        actions.append(this.actionButton("添加到笔记末尾", () => ({
          action: "add_entry", target: "append", text: word,
        }), status));
      }
      if (!settings.sectionFile) {
        panel.append(actions);
        return panel;
      }
      const select = document.createElement("select");
      select.className = "lookup-section-select";
      select.setAttribute("aria-label", "选择章节");
      this.populateSectionSelect(select, settings.sections, settings.selectedSection);
      select.addEventListener("change", async () => {
        status.textContent = "正在切换章节…";
        try {
          const response = await this.sendNative({
            action: "select_section",
            sectionName: select.value,
          });
          status.textContent = response && response.message
            ? response.message
            : (response && response.ok ? `已选择 ${select.value}` : "切换章节失败");
          if (response && response.ok) this.applySectionSettings(response, select);
        } catch (_error) {
          status.textContent = "无法连接本地服务";
        }
      });
      actions.prepend(this.actionButton("加入所选章节", () => ({
        action: "add_entry", target: "section", sectionName: select.value, text: word,
      }), status));
      const input = document.createElement("input");
      input.className = "lookup-section-input";
      input.maxLength = 80;
      input.placeholder = "新章节名称";
      input.setAttribute("aria-label", "新章节名称");
      const create = this.actionButton("新建并加入", () => ({
        action: "create_section_and_add_entry",
        sectionName: input.value,
        text: word,
      }), status, (response) => {
        input.value = "";
        this.applySectionSettings(response, select);
      });
      const createRow = this.element("div", "lookup-create-row");
      createRow.append(input, create);
      panel.append(select, actions, createRow);
      return panel;
    }

    populateSectionSelect(select, sections, selected) {
      select.replaceChildren();
      for (const name of sections || []) {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        option.selected = name.toLocaleLowerCase() === String(selected).toLocaleLowerCase();
        select.append(option);
      }
    }

    applySectionSettings(response, select) {
      const settings = ClipperUi.normalizeSettings(response);
      this.populateSectionSelect(select, settings.sections, settings.selectedSection);
    }

    definitionGroup(group) {
      const section = this.element("section", "lookup-group");
      section.append(this.element("div", "lookup-pos", group.partOfSpeech || "其他"));
      const list = document.createElement("ul");
      for (const definition of group.definitions || []) {
        const item = document.createElement("li");
        item.textContent = definition;
        list.append(item);
      }
      section.append(list);
      return section;
    }

    actionButton(label, payloadFactory, status, onSuccess) {
      const button = this.element("button", "lookup-action", label);
      button.type = "button";
      button.addEventListener("click", async () => {
        const buttons = this.card.querySelectorAll(".lookup-section-panel button.lookup-action");
        for (const item of buttons) item.disabled = true;
        status.textContent = "正在写入…";
        try {
          const response = await this.sendNative(payloadFactory());
          status.textContent = response && response.message ? response.message : "写入失败";
          if (response && response.ok && onSuccess) onSuccess(response);
        } catch (_error) {
          status.textContent = "无法连接本地服务";
        } finally {
          for (const item of buttons) item.disabled = false;
        }
      });
      return button;
    }

    tool(icon, label, onClick, showLabel = false) {
      const button = this.element("button", "lookup-tool lookup-" + icon);
      button.type = "button";
      button.title = label;
      button.setAttribute("aria-label", label);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const path = document.createElementNS(svg.namespaceURI, "path");
      svg.setAttribute("viewBox", "0 0 24 24");
      svg.setAttribute("aria-hidden", "true");
      path.setAttribute("d", icons[icon]);
      svg.append(path);
      button.append(svg);
      if (showLabel) button.append(this.element("span", "", label));
      button.onclick = (event) => {
        if (event.isTrusted) onClick(button);
      };
      return button;
    }

    headerTools(word) {
      const tools = this.element("div", "lookup-tools");
      if (word) tools.append(this.feature(this.tool("speak", "单词发音", (button) => this.speak(word, "en", button)), "speechEnabled"));
      tools.append(this.tool("pin", "固定浮层", () => this.setPinned(!this.pinned)), this.closeButton());
      return tools;
    }

    async copyText(text, button) {
      // 页面可能仍然选中了原文。只在本次点击的复制事件里提供译文，不改动选区。
      let supplied = false;
      const provideText = (event) => {
        if (!event.clipboardData) return;
        event.stopImmediatePropagation();
        event.preventDefault();
        event.clipboardData.setData("text/plain", text);
        supplied = true;
      };
      window.addEventListener("copy", provideText, true);
      try {
        supplied = document.execCommand("copy") && supplied;
      } catch {
        supplied = false;
      } finally {
        window.removeEventListener("copy", provideText, true);
      }
      try {
        if (!supplied) await navigator.clipboard.writeText(text);
        if (button.isConnected) this.notice("已复制");
      } catch {
        if (button.isConnected) this.notice("浏览器未允许复制，请手动选中文字复制。");
      }
    }

    notice(text) {
      let notice = this.card.querySelector(".lookup-notice");
      if (!notice) {
        notice = this.element("div", "lookup-notice");
        notice.setAttribute("role", "status");
        this.card.querySelector(".lookup-header").after(notice);
      }
      notice.textContent = text;
      clearTimeout(this.noticeTimer);
      this.noticeTimer = setTimeout(() => notice.remove(), 2300);
      this.position();
    }

    stopSpeech() {
      if (!this.speech) return;
      this.speech.button.setAttribute("aria-pressed", "false");
      this.speech = null;
      window.speechSynthesis.cancel();
    }

    speak(text, language, button) {
      const stop = this.speech?.button === button;
      this.stopSpeech();
      if (stop) return;
      const synth = window.speechSynthesis;
      const voice = synth?.getVoices().find((item) =>
        item.localService && item.lang.toLowerCase().split(/[-_]/)[0] === language);
      if (!voice) return this.notice("未找到匹配的本机语音，请检查系统语言包。");
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = voice.lang;
      utterance.voice = voice;
      this.speech = { utterance, button };
      button.setAttribute("aria-pressed", "true");
      utterance.onend = utterance.onerror = (event) => {
        if (this.speech?.utterance !== utterance) return;
        this.speech = null;
        button.setAttribute("aria-pressed", "false");
        if (event.type === "error") this.notice("无法朗读，请检查本机语音设置。");
      };
      synth.speak(utterance);
    }

    translationTools(translation, retry) {
      const { sourceText, translatedText, sourceLanguage } = translation;
      const tools = this.element("div", "lookup-tools lookup-translation-tools");
      tools.append(
        this.tool("copy", "复制译文", (button) => this.copyText(translatedText, button), true),
        this.feature(this.tool("speak", "朗读原文", (button) => this.speak(sourceText, sourceLanguage || "en", button), true), "speechEnabled"),
        this.tool("retry", "重新翻译", retry, true),
      );
      if (ClipperUi.classifySelection(sourceText, true)?.mode === "translation") {
        const update = (saved) => {
          favorite.setAttribute("aria-pressed", String(saved));
          favorite.title = saved ? "取消收藏" : "收藏句子";
          favorite.setAttribute("aria-label", favorite.title);
          favorite.querySelector("span").textContent = saved ? "已收藏" : "收藏";
        };
        const favorite = this.tool("save", "收藏", async (button) => {
          button.disabled = true;
          try {
            const saved = button.getAttribute("aria-pressed") !== "true";
            const result = await chrome.runtime.sendMessage({
              kind: "save_sentence", sourceText, translatedText, saved,
            });
            if (!result?.ok) throw new Error();
            update(saved);
            if (button.isConnected) this.notice(saved ? "已保存到「句子收藏」" : "已取消收藏");
          } catch {
            if (button.isConnected) this.notice("无法更新收藏，请检查扩展存储空间。");
          } finally {
            button.disabled = false;
          }
        }, true);
        favorite.disabled = true;
        chrome.storage.local.get({ savedSentences: [] }).then(({ savedSentences }) => {
          update(savedSentences.some((item) => item.sourceText === sourceText));
          favorite.disabled = false;
        });
        tools.append(this.feature(favorite, "sentenceSaveEnabled"));
      }
      return tools;
    }

    closeButton() {
      const button = this.element("button", "lookup-close", "×");
      button.type = "button";
      button.setAttribute("aria-label", "关闭浮层");
      button.addEventListener("click", () => this.close());
      return button;
    }

    element(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    }

    open() {
      this.host.style.setProperty("display", "block", "important");
      this.updatePin();
      if (!this.isOffer() && this.features.speechEnabled) window.speechSynthesis?.getVoices();
      requestAnimationFrame(() => this.position());
    }

    position() {
      if (!this.anchor || this.host.style.display === "none") return;
      const original = this.card.querySelector(".lookup-original");
      if (original && !original.classList.contains("expanded")) {
        this.card.querySelector(".lookup-expand").hidden = original.scrollHeight <= original.clientHeight + 1;
      }
      const size = this.card.getBoundingClientRect();
      const result = this.fixedPoint || ClipperUi.positionPopover(
        this.anchor,
        { width: size.width || 360, height: size.height || 260 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      const left = Math.max(12, Math.min(result.left, innerWidth - size.width - 12));
      const top = Math.max(12, Math.min(result.top, innerHeight - size.height - 12));
      this.host.style.setProperty("left", `${left}px`, "important");
      this.host.style.setProperty("top", `${top}px`, "important");
      this.card.dataset.placement = result.placement || "fixed";
    }

    close() {
      this.sequence += 1;
      this.offeredText = "";
      this.stopSpeech();
      this.pinned = false;
      this.fixedPoint = null;
      this.card.classList.remove("lookup-offer");
      this.host.style.setProperty("display", "none", "important");
      this.card.replaceChildren();
      this.anchor = null;
    }

    isOpen() {
      return !this.card.hidden && this.host.style.display !== "none";
    }
  }

  root.LookupPopover = LookupPopover;
})(typeof globalThis !== "undefined" ? globalThis : this);
