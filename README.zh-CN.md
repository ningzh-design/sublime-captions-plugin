# SubLime Captions 插件

[English](README.md) · 简体中文

让 AI 客户端校对、翻译字幕，并在浏览器编辑器里逐行对照修改。文字工作由用户自己的 AI 客户端完成，不调用其他服务，也不需要额外的 API key。

状态：早期版本（0.3）。

| AI 客户端 | 情况 |
| --- | --- |
| Claude Code，包括 Claude 桌面版的 Code 标签页 | 支持 |
| Codex CLI | 用 0.179 测过安装、校对和翻译；从编辑器开始的处理没有测试 |
| Gemini CLI | 用 0.74 测过安装和连接；完整的处理没有测试 |
| Claude 桌面版的普通聊天、claude.ai 网页版、Antigravity 等 | 没有测试 |

## 安装

需要 [Node.js](https://nodejs.org) 20 或更新版本。

### Claude Code

```bash
claude plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
claude plugin install sublime-captions@sublime-captions
```

重新打开 Claude Code，然后说：“把 ~/Movies/talk.srt 翻译成英文，术语：……”

也可以用指令打开编辑器，后面可以带字幕文件的路径：

```
/sublime-captions:captions
```

### Codex

```bash
codex plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
codex plugin add sublime-captions@sublime-captions
```

新开一个 Codex 会话，用同样的方式说。Codex 可能会请你批准使用这些工具。

### Gemini CLI

```bash
gemini extensions install https://github.com/ningzh-design/sublime-captions-plugin
```

重新打开 Gemini CLI，用同样的方式说，或用 `/captions` 打开编辑器。

### 编辑器

如果客户端不能被后台命令唤醒，在编辑器里点“开始”后，到对话里说一声“继续”。

编辑器可以放在 Claude 桌面版的内置浏览器里，也可以放在系统默认浏览器里。第一次打开时 AI 会问一次，之后沿用上次的选择，文件名旁的图标可以随时切换，处理不中断。

## 工作方式

```
AI 客户端 ──MCP (stdio)── 本地服务 ──HTTP (127.0.0.1)── 浏览器编辑器
```

- `src/session.ts`：一份打开的字幕，AI 和编辑器共用。
- `src/session.ts` 的 `addLine`、`changeLine`、`removeLine`，`editor/InsertRow.tsx`：补上文件里漏掉的一句。在某一行上点“＋”或按 I；关联了视频时，画面上没有字幕的地方可以在视频窗里点“在这里加字幕”。新增的行显示为 `#37a` 这样的编号，带“新增”标注，有自己的起止时间，可以对着视频调整；按开始时间排进列表，保存时写在对应位置，保存出的文件重新编号。整份字幕的处理不动新增的行，AI 也不能自己加行，`get_lines` 用 `added` 和 `after` 标出它们。
- `src/changes.ts`：比较每行改动前后的文字，分成“改用词、删减、人称、标点、语气词”等类别；AI 标记的“待确认”也在这里处理。
- `src/media.ts`：查找和分段读取关联的视频。同一文件夹里同名的视频或音频会自动关联，`talk_EN.srt` 也能找到 `talk.mp4`。视频明显比字幕长（多半是剪辑前的素材）或比字幕短时不自动关联，由 AI 列出候选请用户选。时长只能从 MP4、MOV、M4A 读出，其他格式只看名字。在编辑器里选或拖进来的字幕，先用 `src/locate.ts` 按内容找回它原来的文件夹，再按同样的规则关联那里的视频；有几份相同的字幕时，用旁边有视频的那一份。
- `src/inbox.ts`：用户在编辑器里点“开始”或“继续”后通知 AI。MCP 服务自己不能唤起对话，所以由 AI 在后台运行 `open_editor` 返回的 `watch` 命令；用户点按钮时命令结束，AI 收到通知，用 `continue_run` 领取要处理的行，不再询问。命令没在运行时，编辑器会提示用户到对话里说一声。
- `src/studio.ts` 的 `move`、`editor/view.ts`、`editor/BrowserSwitch.tsx`：在两个浏览器之间移动编辑器。文件、处理进度和结果本来就在本地服务里；页面另外把筛选、搜索、选中的行、正在输入的字、列表位置、最近 20 次判断和视频位置报给服务，新页面从那里接着显示，旧页面只留一句说明和“移回这里”。外部浏览器由服务直接打开；内置浏览器只有 AI 能打开，所以走 `inbox.ts` 的通知。是不是内置浏览器，看链接里的 `in=built-in`（`open_editor` 给内置浏览器的链接带这个标记）；Claude 桌面版另按 User-Agent 里的 `Claude/` 判断。选择存放在 `~/.sublime-captions/browser.json`。
- `src/rules.ts`：每批字幕附带的处理规则。标点设置不交给模型：校对时模型不动标点，翻译时照常写标点，再由 `domain/subtitle/punctuation.ts` 按设置去除。
- `src/errors.ts`：编辑器里会出现的错误的代码，文字在 `editor/text.ts` 里按界面语言给出。
- `src/tools.ts`、`src/web.ts`：两侧的接口。`tools.ts` 里的 `INSTRUCTIONS` 是给所有客户端的服务说明，没加载 skill 的客户端也靠它工作，主流程写在前 512 个字符里。用户换了文件以后，AI 对旧文件的提交会被拒绝，直到它用 `get_editor_state` 看过新文件。
- `editor/`：整页编辑器，没有页眉页脚。筛选和保存都在表头，点文件名后面的“⋯”打开主题、语言和关于；针对某几行的要求在对话里说。状态、文案和样式都是自己的（`store.ts`、`text.ts`、`styles.css`），只沿用网站的基础组件、图标、文件名显示、拖选和字幕处理代码。`components/`、`domain/`、`features/`、`hooks/`、`shared/` 就是从网站取来的这些代码。
- `editor/RunProgress.tsx`、`editor/StartForm.tsx`：处理进度和它的弹出菜单。没处理过的字幕打开时，菜单自动展开。菜单里选校对或翻译、各项设置，处理中显示当前设置。开始、停止和继续是进度按钮里的同一个小按钮（箭头或方块），菜单里没有按钮；全部处理完后点箭头，先展开菜单说明会重做，再点才开始。开始后由 `studio.ts` 的 `startFromEditor` 排好要处理的行。上次的选择存在 cookie 里。
- 菜单和对话共用一套设置，人名、术语和要求（如“口语一点”）在对话里说，或点菜单里的“自定义指令”一行在对话里填写（`studio.ts` 的 `askThenStart`）。这一行是设置行：右边显示已填的内容，没填时显示“未添加”。在对话里用户选“保存并开始处理”或“只保存”：监听命令在运行时，由 `inbox.ts` 唤醒 AI，AI 用提问卡片（Claude Code 里是一次 `AskUserQuestion`、两个问题）问完，要开始就用带 `terms`、`notes` 的 `continue_run`，只保存就用 `set_notes`；没在运行时才用客户端的表单（elicitation），表单没有自定义按钮，所以这个选择是表单里的一个选项字段。不先试表单，是因为 Claude 桌面端只在用户发起的一轮对话进行中才显示它，空闲时会立刻取消，并在对话里留一句“已取消”的提示。由 `set_notes`、`start_run`、`continue_run` 或这个表单记在当前字幕上，菜单里显示，点那一行可以修改或去掉。AI 不预先通读，拿到第一批就处理，同时在对话里说一声；之后补充的术语用 `correct_lines` 回头改已处理的行，用户自己改过的不动。对话里没提到的，按菜单里的来（`studio.ts` 的 `withPanel`）；对话里对整份字幕的处理会显示在菜单里；只针对某几行的要求不改菜单。以最后一条指令为准。
- `editor/SaveButton.tsx`、`src/versions.ts`：点“保存”打开对话框，选格式、文件名和位置，有译文后还可以选内容：仅译文、双语（译文或原文在上）、原文和校对前的译文。对话框记住当前字幕上次的选择，打开后按回车就保存。文件默认按内容命名（如 `talk_EN-original.srt`），放在原文件旁边。表头的“已保存”只看按原格式保存的当前文字，其他版本是额外的文件。同一版本再存时替换自己上次写的文件；名字被别的文件占用时加编号，对话框会先说明，不会覆盖。浏览器不给出文件夹的位置，所以“更改…”由本地服务打开系统的窗口（`src/folder.ts`，目前只有 macOS），其他系统直接输入路径。AI 用 `save_subtitles` 的 `version`、`format` 和 `path` 做同样的事。
- `editor/FileMenu.tsx`：表头的“打开字幕”：从当前文件夹里选、从别处选，或拖放。
- `editor/review.ts`：“待确认”的判断流程：选项、当前行、撤销和快捷键。
- `editor/player.ts`、`editor/VideoWindow.tsx`：逐行播放和悬浮视频窗。字幕的大小、位置和字体在 `editor/PlayerSettings.tsx`，只用于播放。拖边或角可以自由调整大小，画面比例不变；宽度存在 cookie 里，横屏和竖屏、两个浏览器各记各的。`editor/VideoMenu.tsx`：显示或隐藏视频，从同一文件夹里换一个，或拖放关联。弹窗上有“字幕避让视频”开关：视频靠右且没有放大时，列表给它让出位置；用户没选过时，只有竖屏视频避让。选择存在 cookie 里，移动编辑器时一起带过去。
- `gemini-extension.json`、`commands/`、`skills`（指向 `plugin/skills` 的链接）：Gemini CLI 的扩展，必须放在根目录。
- `plugin/`：Claude Code（`.claude-plugin/`）和 Codex（`.codex-plugin/`）的分发目录。Codex 不展开 `CLAUDE_PLUGIN_ROOT`，所以有自己的 `mcp.json`。`dist/` 由构建生成，并提交到仓库，安装插件时不用再构建。

## 数据

- 字幕只在本机服务和用户的 AI 客户端之间传递；AI 客户端会按它自己的方式把内容发给模型。
- 关联的视频只在本机播放。本地服务只播放已关联的那一个文件，编辑器能换成字幕所在文件夹里的视频，或用户自己选、拖进来的那个文件。浏览器不给出它的位置，`src/locate.ts` 按大小和内容抽样在本机找到它（macOS 用 Spotlight，找不到再看“下载”“影片”“桌面”“文稿”几个文件夹），不复制视频。AI 听不到声音，也看不到画面。
- 编辑器链接带密钥，服务只监听 `127.0.0.1`。没有统计脚本。端口和密钥存放在 `~/.sublime-captions/editor.json`（仅本人可读），插件重启后沿用，已打开的页面会自动连回；端口被另一个会话占用时换新的。删除这个文件就会换密钥。
- 从别处选或拖进来的字幕，浏览器不给出原位置：会在 `~/.sublime-captions/imports` 留一份副本，结果存到“下载”文件夹。和当前文件夹里某个文件同名同内容时，直接打开那个文件。
- 跨文件的人名和术语存放在 `~/.sublime-captions/glossaries.json`（`src/glossary.ts`）。一份术语表对应一位主播、一个系列或一个项目，关联到字幕所在的文件夹。这个文件夹和里面的子文件夹里，新打开的字幕会自动带上这些术语；已经有处理结果的字幕不变。AI 用 `glossary` 工具添加你在对话里给出或确认过的写法，不加自己的猜测；在别的文件夹里可以按名字使用。“下载”“桌面”“文稿”“影片”这类什么都放的文件夹，以及从浏览器选的文件，不自动关联，要按名字使用。
- 未保存的修改存放在 `~/.sublime-captions/drafts`，可用 `CAPTIONS_DATA_DIR` 改位置。目前不会自动清理。
- 原文件不会被覆盖。

## 已知限制

- 除了“开始”“继续”、保存和移动编辑器，编辑器里的操作不会主动通知 AI。保存只在没有处理进行时通知，内容没变时不重复通知。用户下次在对话里说话时，AI 用 `get_editor_state` 读取选中的行、手动修改和保存情况。
- 移到内置浏览器需要 AI 配合：`watch` 命令没在运行，或 AI 正在处理一批字幕时，要等一会儿或在对话里说一声。内置浏览器里的编辑器页面还开着时，直接切回，不需要 AI。
- 从别处选的视频如果在本机找不到原文件（例如没有被 Spotlight 索引的磁盘），只在当前标签页里能播放，移动或刷新后要重新选。移动后视频停在原位置，不自动播放。
- 能否播放取决于浏览器支持的编码，不会自动转码。
- 视频和字幕必须是同一个剪辑版本，不能调整时间偏移；只有时长差得多时才会提醒。
- 改动分类靠比较文字得出，主要用中文测试过；一行可以有多种标注，整类还原只动这一类的片段。语气词和改动的字连在一起、分不清界限时，整段算作“改用词”。
- ASS、SSA 文件不能新增行：新的一行要有样式和层，目前没有来源。
- ASS 行里的样式标签，只要周围的文字没变就留在原处，包括卡拉 OK 的逐字时间。整句换掉时（例如翻译），只保留每行文字开头的标签，去掉卡拉 OK 时间，保存时会列出行号。行数变化时只保留最开头的标签。矢量图形不当作字幕行，原样留在文件里。
- 已有字幕行的时间不能改，AI 传入时间会报错。这类修改在生成字幕的软件里做，再重新导出。
- 重新导出后再打开同一个文件（`src/carry.ts`、`src/match.ts`），文字相同的行沿用之前的校对、翻译、手动修改和待确认标记，时间、顺序和行数以新文件为准，只有新增或文字有变化的行需要处理。用户新增的行跟着它前面那一行移动。手动改过、但在新文件里找不到的行会列出来。两份字幕相同的行太少时不沿用。文件改了名时，AI 用 `open_subtitles` 的 `work_from` 指定之前的字幕；从浏览器选的文件按文件名认。
- 交付前检查（`src/problems.ts`）找出字数过多、时间重叠、显示不到半秒和没有文字的行。AI 在处理结束和保存时看到，编辑器在保存后的提示里显示。ASS 不查重叠，因为画面字和对白本来会同时出现。
- 保存结果统一为 UTF-8 和 LF 换行。
- 每个 AI 会话同时只打开一个文件。换文件时，未保存的修改会保留，再打开时恢复。

## 开发

```bash
npm install
```

```bash
npm run build
```

```bash
claude --plugin-dir plugin
```

`npm run check` 依次运行 lint、格式检查、类型检查、测试和构建。版本号写在 `package.json`、`src/index.ts` 和三份清单里，有测试核对是否一致。改了 `src/` 或 `editor/` 以后，重新构建并把 `plugin/dist` 一起提交。

## 许可证

[MIT](LICENSE)。打包进 `plugin/dist` 的第三方代码和字体的许可证见 [THIRD_PARTY_LICENSES.txt](plugin/THIRD_PARTY_LICENSES.txt)。
