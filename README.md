# Obsidian 词汇采集器

在网页和 PDF 中查词、翻译、拆解长句，把想记住的单词加入生词本。收藏、复习和导出都不需要 Obsidian。

[产品路线图](docs/ROADMAP.md) · 查看当前进度、下一版优先级和后续规划。

## 安装

### 轻量版：直接加载浏览器扩展

1. 在 Chrome 打开 `chrome://extensions`，开启“开发者模式”，点击“加载已解压的扩展程序”，选择本仓库的 `extension` 文件夹。请保留这个目录。无需运行脚本或安装 Python。
2. 初次使用且未检测到本地服务时，自动进入轻量版。可以直接打开「生词本」手动添加单词，也可按需启用以下功能：
   - **离线查词**：在「通用设置 → 导入词表」选择不超过 10 MB 的 UTF-8 TSV 或 TXT。每行用制表符分隔英文单词、释义和可选音标，不带表头，例如 `bank	银行；河岸	bæŋk`。重新导入会替换轻量版词表，同名词以最后一条为准。
   - **AI 翻译与语法**：在「翻译与语法」选 AI 翻译，填写服务商、密钥和模型，保存后生效。浏览器重启、扩展更新或重新加载后需重新填写密钥。翻译、分析和追问由扩展后台直接请求所选服务。
3. 打开本地 PDF 前，在扩展详情开启“允许访问文件网址”。

### 完整版：使用 Windows 词典管理器和 Obsidian

1. 在 PowerShell 中进入本目录，运行：

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1 -SkipDictionary
   ```

2. 安装程序优先复用已有 Python 3.11 或更高版本。缺少运行环境时，输入 `y` 可通过 [WinGet](https://learn.microsoft.com/en-us/windows/package-manager/winget/install) 为当前用户安装 Python 3.13；拒绝则退出。找不到 WinGet 时，请先在 Microsoft Store 更新“应用安装程序”。去掉 `-SkipDictionary` 可在安装后直接打开词典下载器。

3. 安装器会打开 `chrome://extensions`。开启“开发者模式”，点击“加载已解压的扩展程序”，选择安装器输出的扩展目录：

   ```text
   %LOCALAPPDATA%\ObsidianVocabularyClipper\app\extension
   ```

   如需读取本地 PDF，请在扩展的“详情”页开启“允许访问文件网址”。

4. 首次安装后，按使用引导选择要做的事，也可以跳过。以后可从设置页的“使用引导”重新打开。
   - **只查英文单词**：在“通用设置 → 管理离线词典”下载词典，刷新后选中即可。不需要 API Key，在线翻译可保持关闭。
   - **只用 AI**：在“翻译与语法”选择“AI 翻译”，设置服务商、密钥和模型后保存。无需安装词典，英文单词也会发送给 AI 翻译。
   - **两者都用**：启用词典后，英文单词优先在本地查询，短语和句子由所选服务翻译。切换词典立即生效。
5. “测试连接”检查已启用的服务和已配置的笔记。使用在线翻译时会向当前服务发送测试短句，可能产生费用。

**升级与切换**：已有完整版按原路径覆盖安装，重新加载扩展，再刷新网页和 PDF。已有轻量版安装本地服务后，保留正在加载的扩展，在「通用设置」切换到完整版即可。不要先移除扩展。两版共用本浏览器中的生词本、句子收藏和划词偏好，词典、服务商和密钥分别配置。已有完整版连接失败时不会自动改用轻量版。

> 百度凭据只由本地 Native Messaging 宿主接收，并使用 Windows DPAPI 加密；扩展存储、源码和日志中不保存明文。由于此前凭据曾出现在聊天内容中，正式使用前建议先在百度控制台轮换。

## 使用

### 生词本与复习

1. 选中英文单词，在词典或 AI 单词卡片中点击「加入生词本」。需要时先勾选「附原句」或来源。网页仅保留站点和路径，去掉账号、查询参数和片段；本机文件只保留文件名，内置 PDF 阅读器可附页码。再次收藏同一单词不会覆盖进度。
2. 从快捷面板或设置页打开「生词本」。在「我的单词」中搜索、排序或展开查看原句。在「到期复习」先回忆，再点「查看释义」，按记忆情况选择「没记住」「有印象」或「记住了」。新词立即进入复习；答错 10 分钟后再看，有印象 1 天后再看，记住后按熟悉度逐步延长到 60 天。反复查询会缩短复习间隔。
3. 「查词记录」默认关闭。开启后只记单词、次数和最近查询时间，不记录句子、页面或问题。关闭后停止新增，清空记录不影响生词本。已收藏单词的查询次数单独用于安排复习。
4. 点「导出」下载全部收藏为 Markdown、CSV 或 [Anki 可导入的 UTF-8 制表符文本](https://docs.ankiweb.net/manual/importing/text-files)。导入 Anki 时选用正反两面的笔记类型，第一列是单词，第二列是释义等信息。导出不包含查词记录。
5. 完整版启用词典并配置 Markdown 文件后，展开词条可单独写入所选章节或笔记末尾。写入时用当前离线词典重新查词，沿用音标校验、去重和释义遮蔽规则，不直接把手填内容或 AI 译文当作词典条目。

生词本、轻量版词表和查词记录只保存在当前扩展的本地数据库中。移除扩展前请先导出需要保留的生词。

### 划词与翻译

只想复制一段话？在快捷面板或“通用设置 → 触发方式”选择“点击图标”。网页和内置 PDF 阅读器共用以下设置，更改立即生效。

| 触发方式 | 如何使用 |
| --- | --- |
| 点击图标 | 新用户默认。选中后只显示小图标，点击才发起查询。 |
| 自动查询 | 沿用旧版行为。选中后直接查询，可能调用在线服务。 |
| 双击查词 | 双击英文单词查询释义。查短语或句子时使用快捷键。 |
| 按住 Alt 划词 | 按住 Alt 选中文字，松开鼠标后再松开 Alt。 |
| 仅快捷键 | 选中后按 Alt + Q。其他模式下也可用这个快捷键直接查询。 |

从 v1.7 升级的用户保留原来的自动查询习惯和网页划词开关。关闭“网页划词”不影响内置 PDF 阅读器。

- 英文单词优先查已启用的离线词典。未启用词典且选择 AI 翻译时，单词也会发送给 AI。
- 需要翻译其他语言时，在“翻译与语法”选择“AI 翻译”，开启“多语言 AI 翻译”并保存。网页和 PDF 中的外语选区会在一次 AI 请求中识别语言并译为简体中文，最多 500 字符。纯汉字、数字和标点不触发翻译。
- 开启在线翻译后，包含至少两个英文词的短语或句子可以翻译为中文；允许标点、数字和换行，最多 500 字符。

### 浮层与收藏

在“通用设置 → 划词卡片”里可以逐项关闭不需要的功能，网页和 PDF 共用。想隐藏原句和下方的两个按钮，同时关闭“结合上下文解释”和“AI 追问”。完整版关闭“写入 Obsidian”后，浮层、右键菜单和生词本的写入入口一起隐藏，已配置的笔记路径和章节会保留。

- 在标题栏点击图钉固定浮层，或拖动标题栏移动并自动固定。固定期间滚动、点击页面或选择其他文字不会替换结果。取消固定后可继续划词，按 Esc 或点击关闭按钮可关闭浮层。
- 点击扬声器听单词发音或朗读原文，再点一次停止。朗读使用系统本地语音，需要安装相应语言的语音包。
- 翻译卡片支持展开长原文、复制译文和重新翻译。重新翻译会再次调用所选服务。点击“收藏”才将原文和译文保存在当前浏览器中，可在“设置 → 句子收藏”搜索或取消收藏。
- 释义卡片显示单词、音标和分组释义，标题栏的复制按钮可复制释义。配置笔记后，可将单词加入已有或新建章节，或添加到另一份笔记末尾。

### 结合原句阅读

在“翻译与语法”中启用在线翻译并保存 AI 密钥和模型。使用百度翻译时，也可以单独配置 AI 阅读辅助。网页和内置 PDF 阅读器的操作相同：

- **辨析词义**：在 “The bank raised interest rates.” 中选中 `bank`。先看词典释义，再核对卡片上标出单词的原句。点击「结合上下文解释」才将这句话发给 AI。只想问单词时，点「追问单词」，不带原句。无法定位所在句或句子超过 500 字符时，可改为手动选中原句。
- **拆解长句**：选中一句或多句英文，在翻译卡片点「AI 语法分析」。各句独立显示，悬停查看解释，点击或用 Tab 选中成分。有内部结构时，点「展开下层」查看从句。点「折叠修饰语」看最简主干，再点「展开原句」恢复。切换层级与折叠不会再次调用 AI。
- **继续追问**：「追问选区」使用全部选中文字；「追问本句」只用对应原句；「追问成分」附上该成分和所在原句。发送前检查输入框上方的范围。「追问此处词义」会带上原句和刚才的解释。继续提问最多附上同一范围的上一轮问答。关闭浮层后不保留对话。

### 网站与 PDF

- 在快捷面板暂停或恢复本站划词，或到“设置 → 网站管理”粘贴网址、查看并恢复已暂停的网站。仅保存域名，按域名精确匹配。该网站的网页和 PDF 均暂停划词。
- 未设置过 PDF 打开方式时，首次打开 PDF 会询问使用词汇阅读器还是 Chrome 阅读器，并记住选择。按 Esc 暂时跳过。可在快捷面板或通用设置改回“首次询问”。已保存的阅读器偏好继续生效。
- 内置阅读器支持连续滚动、页码、缩放、适合宽度、下载和返回 Chrome 原阅读器。打开本地文件需在扩展详情开启“允许访问文件网址”。

### 快捷面板与笔记

- 快捷面板可调整触发方式、PDF 阅读器和多语言 AI 翻译等设置。今日次数与可选的单词查询记录分开统计。
- 原有右键选词菜单继续支持 1–5 个英文单词或短语。
- 启用离线词典并配置笔记后，快捷面板会显示“遮蔽释义 / 明文释义”。该模式同时影响加入章节、笔记末尾和“新建并加入”，并会跨 Chrome 重启保留。
- 明文模式下扩展图标常驻显示 `明`，右键菜单标题带有“（明文）”；成功写入时短暂显示 `✓`，随后恢复模式提示。重复、查询失败或写入失败时弹出通知。
- 章节目标只在所选章节内去重；“添加到笔记末尾”会在整份目标笔记内去重。

> Chrome 设置页、Chrome Web Store 等受限页面不允许扩展注入双击查词脚本。若某个在线 PDF 因登录或站点限制无法加载，可点击“返回 Chrome 阅读器”。

## 离线词典与释义来源

以下词典由完整版管理。完整词典数据库不随仓库分发。仓库只包含 `dictionary-catalog.json`、转换代码和下载器；生成的 SQLite 位于：

```text
%LOCALAPPDATA%\ObsidianVocabularyClipper\app\data\dictionaries
```

设置页可以在已安装词典之间切换：

- **ECDICT 完整字段版**：英汉词典。SQLite 保留上游的 `definition`、`translation`、`pos`、`collins`、`oxford`、`tag`、`bnc`、`frq`、`exchange`、`detail` 和 `audio` 字段；查词卡片显示中文释义、英文补充释义和学习标签。
- **Kaikki English（实验性）**：基于 Wiktionary/Wiktextract 的英语单语词典。查词卡片显示英文分义项、标签和普通例句。第一版不会把例句写入 Markdown，也不会把 quotation 当作学习例句。Kaikki 已将当前按语言后处理下载标记为未来弃用，因此清单和转换层保持独立，后续可切换到 Wiktextract 原始数据或自建的固定版本包。

写入笔记时使用当前选中的离线词典；词条有音标但没有可用释义时，使用所选的 AI 或百度翻译补充释义。未安装或损坏的词典不能被选中，也不会产生残缺条目。

### ECDICT 查询规则

写入笔记时按以下顺序查询：

1. ECDICT 作为主要释义来源，保留词性和多条中文释义。
2. 单词为复数、时态等词形变化时，保留所选单词的音标和拼写，优先使用词元的完整释义。
3. 只有 ECDICT 释义为空时才调用所选的翻译服务。

Kaikki 没有中文释义，选择它时 Markdown 中写入英文主释义；音标缺失的词条仍按现有安全规则拒绝写入。

遮蔽模式是默认值，`ignominious` 会写为类似：

```md
1. ignominious /.ignәu'miniәs/: <span class="meaning">adj.可耻的；不名誉的；下流的</span>
```

切换到明文模式后，同一条目的释义不再包含 CSS 标签：

```md
1. ignominious /.ignәu'miniәs/: adj.可耻的；不名誉的；下流的
```

切换只影响后续新增词条，不会迁移或改写已有内容。查词卡片保持现有布局，写入方式只在工具栏 popup 中控制。

## AI 句子翻译

在“翻译与语法 → 翻译来源”选择“AI 翻译”。选择 OpenAI、[Gemini](https://ai.google.dev/gemini-api/docs/openai)、[DeepSeek](https://api-docs.deepseek.com/) 或 [Claude](https://platform.claude.com/docs/en/api/messages/create) 时会自动填写协议与地址。其他服务选择“自定义兼容接口”。填写 API Key，获取并选择模型或手填模型 ID，保存后即可测试。测试结果不写入笔记。

已开启在线翻译且保存过 AI 密钥时，打开设置页会自动获取模型列表。首次获取无需保存，也不会发送选区。切换服务商后需重新填写密钥、选择模型；旧请求的结果不会覆盖新列表。列表不可用时可手动填写模型 ID。

模型接口依据：[OpenAI List models](https://developers.openai.com/api/reference/resources/models/methods/list)、[Anthropic List Models](https://platform.claude.com/docs/en/api/models/list)。

| 接口协议 | 官方 API 地址示例 | 适用服务 |
| --- | --- | --- |
| OpenAI Responses（默认） | `https://api.openai.com/v1/responses` | OpenAI 及支持 Responses 的兼容服务 |
| OpenAI Chat Completions | `https://api.openai.com/v1/chat/completions` | OpenAI 及支持 Chat Completions 的兼容服务 |
| Anthropic Messages | `https://api.anthropic.com/v1/messages` | Anthropic 及兼容 Messages 的服务 |

DeepSeek 可选择 Chat Completions，地址填 `https://api.deepseek.com/chat/completions`。模型名称填写服务商账户实际可用的模型 ID，不自动替换模型。地址可以填完整接口，也可以填以 `/v1` 等路径结尾的基础地址，程序会补齐所选协议的路径；仅填写域名时会补 `/v1` 和接口路径。

- 网页与 PDF 的英文短语／句子使用同一翻译来源，沿用至少两个英文词、最多 500 字符的选区规则，目标语言为简体中文。
- 多语言模式默认关闭。开启后，纯英文字母拼写的单词仍先查离线词典，未收录或缺少音标时再交给 AI。AI 识别为其他语言或混合语段时只显示翻译，不提供英语语法分析或笔记写入。
- 语法分析复用已保存的 AI 地址、协议、模型和 Key，不受翻译来源选项影响。点击后才为分析发送选区，不写入笔记。
- 新用户默认关闭在线翻译。AI 模式无需百度 APP ID 或密钥；关闭在线翻译或切换翻译来源时保留已保存的凭据。
- 已配置的笔记移位后，仍可查词、翻译和更新 AI 设置。要继续写入笔记，请在设置页重新选择对应的 Markdown 文件并保存。
- 完整版 API Key 由 Native Host 使用 Windows DPAPI 加密保存。轻量版密钥仅存放在扩展的 [会话存储](https://developer.chrome.com/docs/extensions/reference/api/storage#storage_areas)，不写入持久化配置。两版都不回显已保存的密钥；同一地址和协议下留空保留原 Key，更换地址或协议时需重新填写。
- 翻译和语法分析发送选区；上下文解释和追问按卡片显示的范围发送。每次调用都可能产生费用，不附带网页地址、整页内容、PDF 文件或笔记。AI 请求失败不转发给其他服务，回答按纯文本显示，不自动收藏或写入笔记。
- 地址要求 HTTPS，本机 `localhost`、`127.0.0.1` 和 `::1` 可用 HTTP；禁止带凭据、查询参数或片段的地址，并拒绝重定向。
- 使用非流式请求，完整版网络超时为 45 秒，轻量版为 28 秒。截断、空结果及错误响应不会显示为成功译文；Responses 从 `output` 中提取 `output_text`，跳过推理内容。
- OpenAI 两种协议均发送 `store: false`。使用 [Gemini 官方兼容接口](https://ai.google.dev/gemini-api/docs/openai) 时，选择 Chat Completions，地址填 `https://generativelanguage.googleapis.com/v1beta/openai`；请求会省略 Google 不支持的 `store`，并去掉模型 ID 开头的 `models/`。第三方服务的数据处理以其自身约定为准。

完整版更新：在仓库目录运行 `pwsh -File .\install.ps1 -SkipDictionary -NoOpenChrome`，然后在 `chrome://extensions` 重新加载扩展并刷新已打开的网页／PDF。仅修改仓库文件不会自动更新安装目录。

接口依据：[OpenAI Responses](https://developers.openai.com/api/docs/guides/migrate-to-responses)、[Chat Completions](https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create)、[Anthropic Messages](https://platform.claude.com/docs/en/api/http/messages/create)、[DeepSeek](https://api-docs.deepseek.com/)。

## 传统句子翻译来源

保留“百度翻译（有道后备）”模式时，多词选区按以下顺序翻译（旧配置默认保持此模式）：

1. 优先调用百度文本翻译。
2. 百度出现网络、签名、额度或空结果错误时，若已配置有道凭据，则调用有道 NMT 文本翻译后备。
3. 两个服务都失败时，弹窗显示经过清理的错误信息，不包含凭据、签名或原始 API 响应。

扩展设置页支持配置有道智云 `App Key` 和 `App Secret`，保存后可输入英文句子并点击“测试有道翻译”。调用的是有道文本翻译 API `/api`，不再依赖 `/v2/dict` 词典服务。测试结果只在设置页临时显示，不写入 Markdown、不保存、不缓存；凭据仍由 Windows DPAPI 加密。

官方文档：[有道文本翻译 API](https://ai.youdao.com/DOCSIRMA/html/trans/api/wbfy/index.html)

## 笔记与章节

- 章节笔记和末尾追加笔记可以分别设置，默认都为空。留空或清空路径并保存后，查词卡片和右键菜单会隐藏对应的添加入口，不影响查词、翻译和语法分析。
- 新增章节统一追加为标准二级标题，例如 `## Match Review`。
- 现有标准二级标题都会出现在章节列表中；旧式 `Chapter N` 标题仍可识别，无需手动迁移。

## 测试

```powershell
python -m unittest discover -s tests -v
node tests\js\test_extension_lib.js
node --check extension\background.js
node --check extension\content.js
node --check extension\lookup-popover.js
node --check extension\lookup-details.js
node --check extension\options.js
node --check extension\popup.js
node --check extension\viewer.js
```

## 卸载

```powershell
powershell -ExecutionPolicy Bypass -File .\uninstall.ps1
```

默认保留加密配置与最近备份；如需全部清理，使用 `-Purge`。Chrome 中的解压扩展需在 `chrome://extensions` 手动移除。

## 第三方数据

- 音标和释义数据来自 [ECDICT](https://github.com/skywind3000/ECDICT)，采用 MIT License。
- Kaikki English 下载数据来自 [kaikki.org](https://kaikki.org/dictionary/English/)，由 Wiktextract 从 Wiktionary 结构化提取；下载器不再分发该数据，仅按用户操作从官方地址下载。
- PDF 阅读器使用 [Mozilla PDF.js](https://github.com/mozilla/pdf.js) 6.1.200，采用 Apache-2.0 License，必要运行文件和许可证已随扩展固定打包。
