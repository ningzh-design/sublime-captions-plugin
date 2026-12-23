# SubLime Captions 插件

[English](README.md) · 简体中文

让 AI 客户端校对、翻译字幕，并在浏览器编辑器里逐行对照修改。文字工作由用户自己的 AI 客户端完成，不调用其他服务，也不需要额外的 API key。

状态：早期版本（0.1）。目前只支持 Claude Code，包括 Claude 桌面版的 Code 标签页；桌面版的普通聊天和 claude.ai 网页版没有测试。

## 安装

需要 [Node.js](https://nodejs.org) 20 或更新版本。

```bash
claude plugin marketplace add ningzh-design/sublime-captions-plugin
```

```bash
claude plugin install sublime-captions@sublime-captions
```

重新打开 Claude Code，然后说：“把 ~/Movies/talk.srt 翻译成英文，术语：……”

## 工作方式

```
AI 客户端 ──MCP (stdio)── 本地服务 ──HTTP (127.0.0.1)── 浏览器编辑器
```

- `src/session.ts`：一份打开的字幕，AI 和编辑器共用。
- `src/changes.ts`：比较每行改动前后的文字，分成“改用词、人称、标点、语气词”等类别；Claude 标记的“需要你看”也在这里处理。
- `src/media.ts`：查找和分段读取关联的视频。同一文件夹里同名的视频或音频会自动关联，`talk_EN.srt` 也能找到 `talk.mp4`。视频明显比字幕长（多半是剪辑前的素材）或比字幕短时不自动关联，由 Claude 列出候选请用户选。时长只能从 MP4、MOV、M4A 读出。
- `src/inbox.ts`：用户在编辑器里打开字幕后通知 AI。MCP 服务自己不能唤起对话，所以由 AI 在后台运行 `open_editor` 返回的 `watch` 命令；用户打开文件时命令结束，AI 收到通知，再用选项询问要校对还是翻译等。命令没在运行时，编辑器会提示用户到对话里说一声。
- `src/tools.ts`、`src/web.ts`：两侧的接口。用户换了文件以后，AI 对旧文件的提交会被拒绝，直到它用 `get_editor_state` 看过新文件。
- `editor/`：整页编辑器。筛选和保存都在表头，点左上角的 ☰ 打开主题、语言和关于；要求在对话里说。
- `components/`、`domain/`、`features/`、`hooks/`、`shared/`：取自 SubLime Captions 网站的基础组件和字幕处理代码。
- `editor/FileMenu.tsx`：打开字幕：从当前文件夹里选、从别处选，或拖放。
- `editor/review.ts`：“需要你看”的判断流程：选项、当前行、撤销和快捷键。
- `editor/player.ts`、`editor/VideoWindow.tsx`：逐行播放和悬浮视频窗。`editor/VideoMenu.tsx`：显示或隐藏视频，从同一文件夹里换一个，或拖放关联。
- `plugin/`：分发目录。`dist/` 由构建生成，并提交到仓库，安装插件时不用再构建。

## 数据

- 字幕只在本机服务和用户的 AI 客户端之间传递；AI 客户端会按它自己的方式把内容发给模型。
- 关联的视频只在本机播放。本地服务只播放已关联的那一个文件，编辑器只能换成字幕所在文件夹里的视频；从别处选或拖进来的视频留在当前标签页，刷新后要重新选。Claude 听不到声音，也看不到画面。
- 编辑器链接带密钥，服务只监听 `127.0.0.1`。没有统计脚本。端口和密钥存放在 `~/.sublime-captions/editor.json`（仅本人可读），插件重启后沿用，已打开的页面会自动连回；端口被另一个会话占用时换新的。删除这个文件就会换密钥。
- 从别处选或拖进来的字幕，浏览器不给出原位置：会在 `~/.sublime-captions/imports` 留一份副本，结果存到“下载”文件夹。和当前文件夹里某个文件同名同内容时，直接打开那个文件。
- 未保存的修改存放在 `~/.sublime-captions/drafts`，可用 `CAPTIONS_DATA_DIR` 改位置。目前不会自动清理。
- 原文件不会被覆盖。

## 已知限制

- 除了打开新字幕，编辑器里的操作不会主动通知 AI。用户下次在对话里说话时，AI 用 `get_editor_state` 读取选中的行、手动修改和保存情况。
- 能否播放取决于浏览器支持的编码，不会自动转码。
- 视频和字幕必须是同一个剪辑版本，不能调整时间偏移；只有时长差得多时才会提醒。
- 改动分类靠比较文字得出，主要用中文测试过；一行可以有多种标注，整类还原只动这一类的片段。语气词和改动的字连在一起、分不清界限时，整段算作“改用词”。
- 改动过的 ASS 行会保留每行文字开头的样式标签（例如双语字幕第二种语言的样式）；文字中间的标签会丢失，保存时会列出行号。行数变化时只保留最开头的标签。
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

`npm run check` 依次运行 lint、格式检查、类型检查、测试和构建。改了 `src/` 或 `editor/` 以后，重新构建并把 `plugin/dist` 一起提交。

## 许可证

[MIT](LICENSE)。打包进 `plugin/dist` 的第三方代码和字体的许可证见 [THIRD_PARTY_LICENSES.txt](plugin/THIRD_PARTY_LICENSES.txt)。
