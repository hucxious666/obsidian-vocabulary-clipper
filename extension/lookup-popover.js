(function (root) {
  "use strict";

  class LookupPopover {
    constructor(sendNative) {
      this.sendNative = sendNative;
      this.sequence = 0;
      this.anchor = null;
      this.dismissOnScroll = false;
      this.multilingualEnabled = false;
      this.translationProvider = "off";
      this.dictionaryEnabled = true;
      chrome.storage.local.get({ multilingualEnabled: false, translationProvider: "off", activeDictionary: "" }).then((settings) => {
        this.translationProvider = settings.translationProvider;
        this.dictionaryEnabled = settings.activeDictionary !== "none";
        this.multilingualEnabled = settings.multilingualEnabled;
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== "local") return;
        if (changes.activeDictionary) this.dictionaryEnabled = changes.activeDictionary.newValue !== "none";
        if (changes.translationProvider) this.translationProvider = changes.translationProvider.newValue || "off";
        if (changes.multilingualEnabled) this.multilingualEnabled = changes.multilingualEnabled.newValue === true;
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

    bindDismissal() {
      document.addEventListener("mousedown", (event) => {
        if (
          this.host.style.display !== "none"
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
          this.dismissOnScroll && this.isOpen()
          && ClipperUi.shouldDismissPopover(event, this.host, this.shadow.activeElement)
        ) this.close();
      }, true);
      window.addEventListener("resize", () => this.close());
    }

    async lookup(word, anchor) {
      if (!this.dictionaryEnabled && this.translationProvider !== "ai") return;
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
          this.renderError(word, response && response.message);
          return;
        }
        if (response.translation) {
          return this.translate(word, anchor, response);
        }
        await this.renderDefinition(response.definition, request);
      } catch (_error) {
        if (request === this.sequence) this.renderError(word, "无法连接本地服务，请重新运行安装脚本");
      }
    }

    async translate(text, anchor, lookupResponse = null) {
      if (this.translationProvider === "off" && !lookupResponse) return;
      const request = ++this.sequence;
      const multilingual = Boolean(lookupResponse) || this.multilingual;
      this.anchor = anchor;
      this.dismissOnScroll = false;
      const header = this.element("header", "lookup-header lookup-topbar");
      const title = this.element("strong", "lookup-title", "划词翻译");
      header.append(title, this.closeButton());
      const original = this.element("div", "lookup-original", text);
      original.dir = "auto";
      const translated = this.element("div", "lookup-loading", multilingual ? "正在识别语言并翻译…" : "正在翻译…");
      this.card.replaceChildren(header, original, translated);
      if (!multilingual) this.card.append(this.grammarPanel(text, request));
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
          translated.after(this.element("div", "lookup-source", `来源：${source}`));
        }
      } catch (_error) {
        if (request !== this.sequence) return;
        translated.className = "lookup-error";
        translated.textContent = "无法连接本地翻译服务";
      }
      if (multilingual && (!language || language === "en")
          && ClipperUi.classifySelection(text)?.mode === "translation") {
        this.card.append(this.grammarPanel(text, request));
      }
      this.open();
    }

    renderLoading(word) {
      const header = this.element("header", "lookup-header");
      header.append(this.element("strong", "lookup-word", word), this.closeButton());
      const loading = this.element("div", "lookup-loading", "正在查询释义…");
      this.card.replaceChildren(header, loading);
      this.card.scrollTop = 0;
      this.open();
    }

    renderError(word, message) {
      this.card.replaceChildren();
      const header = this.element("header", "lookup-header");
      header.append(this.element("strong", "lookup-word", word), this.closeButton());
      const error = this.element("div", "lookup-error", message || "词典中没有该单词的释义");
      this.card.append(header, error);
      this.open();
    }

    async renderDefinition(definition, request) {
      this.card.replaceChildren();
      const header = this.element("header", "lookup-header");
      const heading = this.element("div", "lookup-heading");
      heading.append(
        this.element("strong", "lookup-word", definition.word || ""),
        this.element("span", "lookup-phonetic", definition.phonetic ? `/${definition.phonetic}/` : ""),
      );
      header.append(heading, this.closeButton());
      const groups = this.element("div", "lookup-groups");
      for (const group of definition.groups || []) groups.append(this.definitionGroup(group));
      const cached = await chrome.storage.local.get(["sectionFile", "appendFile", "selectedSection", "sections"]);
      if (request !== this.sequence) return;
      const settings = ClipperUi.normalizeSettings(cached);
      const details = LookupDetails.render(definition);
      const source = this.element(
        "div", "lookup-source", `来源：${ClipperUi.dictionarySourceLabel(definition)}`,
      );
      this.card.append(header, groups, ...details, source);
      if (settings.sectionFile || settings.appendFile) {
        const status = this.element("div", "lookup-status");
        status.setAttribute("role", "status");
        this.card.append(status, this.sectionPanel(definition.word, status, settings));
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

    grammarPanel(text, request) {
      const panel = this.element("section", "lookup-extra lookup-grammar");
      const button = this.element("button", "lookup-action lookup-grammar-button", "AI 语法分析");
      button.type = "button";
      const status = this.element("div", "lookup-grammar-status");
      status.setAttribute("role", "status");
      panel.append(button, status);
      button.addEventListener("click", async () => {
        button.disabled = true;
        status.textContent = "正在逐句分析…";
        this.open();
        try {
          const response = await this.sendNative({ action: "analyze_grammar", text });
          if (request !== this.sequence) return;
          if (!response?.ok) {
            status.textContent = response?.message === "不支持的操作"
              ? "请更新本地宿主并重新加载扩展后再分析"
              : response?.message || "语法分析失败，请重试";
          } else if (!response.sentences.length) {
            status.textContent = "未识别到完整句子，请选中完整的英文句子";
          } else {
            const sentences = response.sentences.map((sentence, index) => this.grammarSentence(sentence, index));
            button.remove();
            status.textContent = `逐句语法分析 · ${sentences.length} 句`;
            panel.append(...sentences);
          }
        } catch (_error) {
          if (request === this.sequence) status.textContent = "语法分析失败，请重试";
        } finally {
          if (request === this.sequence) {
            button.disabled = false;
            this.open();
          }
        }
      });
      return panel;
    }

    grammarSentence(sentence, index) {
      const section = this.element("section", "lookup-group");
      const title = this.element("h3", "lookup-grammar-sentence");
      title.append(this.element("span", "lookup-index", String(index + 1)), sentence.text);
      const list = this.element("dl", "lookup-grammar-parts");
      for (const part of sentence.parts) {
        const component = this.element("dt");
        component.append(this.element("strong", "", part.text), " ", this.element("span", "lookup-pos", part.role));
        const form = this.element("dd", "", part.note ? `${part.form} · ${part.note}` : part.form);
        list.append(component, form);
      }
      const core = this.element("p", "lookup-grammar-core");
      core.append(this.element("span", "lookup-pos", "最简主干"), " ", this.element("strong", "", sentence.core));
      section.append(title, list, core);
      return section;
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
        const buttons = this.card.querySelectorAll("button.lookup-action");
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
      requestAnimationFrame(() => this.position());
    }

    position() {
      if (!this.anchor || this.host.style.display === "none") return;
      const size = this.card.getBoundingClientRect();
      const result = ClipperUi.positionPopover(
        this.anchor,
        { width: size.width || 360, height: size.height || 260 },
        { width: window.innerWidth, height: window.innerHeight },
      );
      this.host.style.setProperty("left", `${result.left}px`, "important");
      this.host.style.setProperty("top", `${result.top}px`, "important");
      this.card.dataset.placement = result.placement;
    }

    close() {
      this.sequence += 1;
      this.host.style.setProperty("display", "none", "important");
      this.card.replaceChildren();
      this.anchor = null;
    }

    isOpen() {
      return this.host.style.display !== "none";
    }
  }

  root.LookupPopover = LookupPopover;
})(typeof globalThis !== "undefined" ? globalThis : this);
