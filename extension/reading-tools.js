(function (root) {
  "use strict";

  function button(label, onClick, className = "lookup-tool reading-link") {
    const node = document.createElement("button");
    node.type = "button";
    node.className = className;
    node.textContent = label;
    node.onclick = (event) => {
      if (event.isTrusted && !node.disabled) onClick(node);
    };
    return node;
  }

  function focused(scope, text, focus, offset) {
    // DOM 的偏移量按 UTF-16 计算，宿主按 Unicode 字符校验。
    return { scope, text, focus, start: Array.from(text.slice(0, offset)).length };
  }

  function tone(part) {
    if (/定语|状语|同位语/.test(part.role)) return "modifier";
    if (/主语/.test(part.role)) return "subject";
    if (/谓语|系动词|助动词/.test(part.role)) return "verb";
    if (/宾语|表语|补语/.test(part.role)) return "object";
    return "other";
  }

  class ReadingTools {
    constructor(popover) {
      this.popover = popover;
      this.element = popover.element;
      this.request = popover.sequence;
      this.questions = new Map();
    }

    reveal(node) {
      if (!node.isConnected || node.closest("[hidden], .feature-off")) return;
      this.popover.position();
      const card = this.popover.card;
      const bounds = card.getBoundingClientRect();
      const rect = node.getBoundingClientRect();
      const top = bounds.top + card.querySelector(".lookup-header").offsetHeight + 8;
      if (rect.top < top) card.scrollTop += rect.top - top;
      else if (rect.bottom > bounds.bottom) {
        card.scrollTop += Math.min(rect.top - top, rect.bottom - bounds.bottom + 12);
      }
    }

    async send(trigger, status, payload, progress, done) {
      if (trigger.disabled || this.request !== this.popover.sequence) return;
      this.popover.dismissOnScroll = false;
      trigger.disabled = true;
      status.textContent = progress;
      this.reveal(status);
      try {
        const response = await this.popover.sendNative(payload);
        if (this.request !== this.popover.sequence || !status.isConnected) return;
        if (!response?.ok) {
          status.textContent = response?.message === "不支持的操作"
            ? "请更新本地服务并重新加载扩展" : response?.message || "AI 请求失败，请重试";
        } else {
          status.textContent = "";
          done(response);
        }
      } catch {
        status.textContent = "AI 请求失败，请检查本地服务后重试";
      } finally {
        trigger.disabled = false;
        if (status.isConnected && status.textContent) this.reveal(status);
      }
    }

    question(label, target, material, range, previous) {
      const key = range + ":" + (material.start ?? "");
      const required = ClipperUi.followUpFeatures(material.scope);
      const ask = button(label, () => {
        let composer = this.questions.get(key);
        if (!composer) {
          composer = this.popover.feature(this.composer(material, range, previous), ...required);
          this.questions.set(key, composer);
          composer.hidden = true;
          target.append(composer);
        }
        for (const panel of target.children) {
          panel.hidden = panel === composer ? !panel.hidden : true;
        }
        if (composer.hidden) return this.popover.position();
        this.popover.dismissOnScroll = false;
        const input = composer.querySelector("textarea");
        input.focus({ preventScroll: true });
        this.reveal(input.nextElementSibling);
      });
      return this.popover.feature(ask, ...required);
    }

    composer(material, range, previous) {
      const panel = this.element("div", "reading-question");
      const history = this.element("div", "reading-history");
      const scope = this.element("div", "reading-scope");
      const describe = () => {
        scope.textContent = "发送给 AI：" + range + (previous ? " + 上一轮问答" : "") + " + 问题";
      };
      describe();
      const input = this.element("textarea", "reading-input");
      input.placeholder = "想进一步了解什么？";
      input.setAttribute("aria-label", "向 AI 追问");
      input.rows = 2;
      input.maxLength = 500;
      const row = this.element("div", "reading-row");
      const status = this.element("span", "reading-status");
      status.setAttribute("role", "status");
      const submit = button("发送", async () => {
        const question = input.value.trim();
        if (!question) return;
        input.readOnly = true;
        await this.send(submit, status, {
          action: "ask_reading", ...material, question, previous,
        }, "正在回答…", ({ answer }) => {
          history.append(this.element("div", "reading-prompt", question),
            this.element("div", "reading-answer", answer));
          previous = answer.length <= 4000 ? { question, answer } : undefined;
          describe();
          input.value = "";
          input.placeholder = "继续追问…";
          this.reveal(history.lastChild);
        });
        input.readOnly = false;
        submit.disabled = !input.value.trim();
      }, "lookup-action reading-submit");
      submit.disabled = true;
      input.oninput = () => { submit.disabled = !input.value.trim(); };
      row.append(status, submit);
      panel.append(history, scope, input, row);
      return panel;
    }

    wordPanel(word, context) {
      const panel = this.element("section", "lookup-extra reading-panel");
      const row = this.element("div", "reading-row");
      const target = this.element("div");
      const result = this.element("div", "reading-answer");
      result.setAttribute("role", "status");
      if (context) {
        const { text, start } = context;
        const original = this.element("div", "reading-context");
        original.append(text.slice(0, start), this.element("mark", "", word), text.slice(start + word.length));
        const material = focused("context", text, word, start);
        const explain = button("结合上下文解释", () => {
          this.send(explain, result, { action: "explain_context", ...material }, "正在结合原句解释…", ({ answer }) => {
            result.textContent = answer;
            explain.replaceWith(this.question("追问此处词义", target, material, "单词和所在句",
              answer.length <= 4000 ? { question: "结合上下文解释", answer } : undefined));
            this.reveal(result);
          });
        }, "lookup-action reading-primary");
        explain.title = "将单词和上方原句发送给 AI";
        panel.append(this.popover.feature(original, "contextEnabled"));
        row.append(this.popover.feature(explain, "contextEnabled"));
      }
      row.append(this.question("追问单词", target, { scope: "word", text: word }, "单词「" + word + "」"));
      panel.append(row, this.popover.feature(result, "contextEnabled"), target);
      return panel;
    }

    selectionPanel(text, allowGrammar) {
      const panel = this.element("section", "lookup-extra reading-panel");
      const row = this.element("div", "reading-row");
      const target = this.element("div");
      const status = this.element("div", "reading-status");
      status.setAttribute("role", "status");
      if (allowGrammar) {
        const analyze = button("AI 语法分析", () => {
          this.send(analyze, status, { action: "analyze_grammar", text }, "正在逐句分析…", ({ sentences }) => {
            if (!sentences.length) {
              status.textContent = "未识别到完整句子，请选中完整的英文句子";
              return;
            }
            const views = sentences.map((sentence, index) => this.sentence(sentence, index));
            const title = this.element("strong", "reading-title", "逐句分析 · " + views.length + " 句");
            analyze.replaceWith(this.popover.feature(title, "grammarEnabled"));
            panel.append(...views);
            this.reveal(views[0]);
          });
        }, "lookup-action reading-primary");
        row.append(this.popover.feature(analyze, "grammarEnabled"));
      }
      row.append(this.question("追问选区", target, { scope: "selection", text }, "所选原文"));
      panel.append(row, target, this.popover.feature(status, "grammarEnabled"));
      return panel;
    }

    sentence(sentence, index) {
      const section = this.element("section", "lookup-group reading-sentence");
      const row = this.element("div", "reading-row");
      const number = "第 " + (index + 1) + " 句";
      const target = this.element("div");
      const view = this.layer(sentence.text, sentence.parts, sentence.text, 0, number, target);
      const core = this.element("div", "reading-core");
      core.append(this.element("span", "reading-title", "最简主干"), this.element("strong", "", sentence.core));
      core.hidden = true;
      const toggle = button("折叠修饰语", () => {
        core.hidden = !core.hidden;
        view.hidden = !core.hidden;
        toggle.textContent = core.hidden ? "折叠修饰语" : "展开原句";
        toggle.setAttribute("aria-expanded", String(core.hidden));
        this.reveal(row);
      });
      toggle.setAttribute("aria-expanded", "true");
      row.append(this.element("span", "lookup-index", number), toggle,
        this.question("追问本句", target, { scope: "sentence", text: sentence.text }, number + "原文"));
      section.append(row, view, core, target);
      return this.popover.feature(section, "grammarEnabled");
    }

    layer(source, parts, sentence, base, number, target) {
      const layer = this.element("div", "reading-layer");
      const line = this.element("div", "reading-line");
      const detail = this.element("div", "reading-detail");
      const children = this.element("div");
      const initial = parts.find((item) => item.children?.length) || parts[0];
      let offset = 0;
      let current;
      for (const part of parts) {
        const start = source.indexOf(part.text, offset);
        line.append(source.slice(offset, start));
        offset = start + part.text.length;
        const fragment = this.element("span", "reading-part", part.text);
        fragment.dataset.tone = tone(part);
        fragment.dataset.label = part.role;
        fragment.tabIndex = 0;
        fragment.setAttribute("role", "button");
        const description = [part.role, part.form, part.note].filter(Boolean).join(" · ");
        fragment.setAttribute("aria-label", part.text + "，" + description);
        fragment.title = description;
        const select = () => {
          if (current === fragment) return;
          current?.setAttribute("aria-pressed", "false");
          current = fragment;
          fragment.setAttribute("aria-pressed", "true");
          children.replaceChildren();
          const heading = this.element("div", "reading-row");
          heading.append(this.element("strong", "", part.role + " · " + part.form));
          if (part.children?.length) {
            const expand = button("展开下层", () => {
              const open = !children.childElementCount;
              if (open) {
                children.append(this.layer(part.text, part.children, sentence, base + start, number, target));
              } else {
                children.replaceChildren();
              }
              expand.textContent = open ? "收起下层" : "展开下层";
              expand.setAttribute("aria-expanded", String(open));
              this.reveal(open ? children : detail);
            });
            expand.setAttribute("aria-expanded", "false");
            heading.append(expand);
          }
          heading.append(this.question("追问成分", target, focused("part", sentence, part.text, base + start),
            number + "原文和「" + part.text + "」"));
          detail.replaceChildren(heading, part.note || "");
          if (layer.isConnected) this.popover.position();
        };
        fragment.onfocus = fragment.onclick = select;
        fragment.onkeydown = (event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            select();
            detail.querySelector("button:not(.feature-off)")?.focus();
          }
        };
        line.append(fragment);
        if (part === initial) select();
      }
      line.append(source.slice(offset));
      layer.append(line, detail, children);
      return layer;
    }
  }

  root.ReadingTools = ReadingTools;
})(typeof globalThis !== "undefined" ? globalThis : this);
