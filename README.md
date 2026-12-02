# MDPlus

Windows 上的 Markdown 桌面编辑器，所见即所得。

## 下载

当前版本 **[v0.3.0](https://github.com/xsuooo/MDplus/releases/tag/v0.3.0)** · **[下载 Windows x64 安装包](https://github.com/xsuooo/MDplus/releases/download/v0.3.0/MDPlus_0.3.0_x64-setup.exe)**

支持 Windows 10/11 x64，需要 WebView2。升级前请保存文档并退出 MDPlus。安装包未签名，不支持直接覆盖 MSI 安装的旧版。

## 功能

- 正文编辑与 Markdown 原文随时切换
- 多标签页、自动保存与草稿恢复
- Mermaid 图表、KaTeX 数学公式、代码高亮、任务列表
- 截图 Ctrl+V 直接插入，保存时写入文档同级 `assets/` 目录
- 界面／正文与 Markdown／代码字体独立设置，内置字体离线可用
- 图片与图表支持放大查看，浅色／深色主题随时切换
- 文档内查找替换、可调宽目录、自定义快捷键与编辑器缩放
- 导出独立 HTML，或通过打印窗口保存 PDF，保留字体、图片、公式与图表
- 状态栏实时显示词数 / 字符数 / 行数
- 双击 `.md` 文件直接打开，单实例复用窗口
- 记住窗口大小、位置、最大化状态和目录展开状态

### v0.3.0 新增

- 富文本写作浮层：划词弹出格式条（`B` / `I` / `S` / `</>` / `H1–H3` / 链接，`Ctrl+K`），支持链接预览／编辑／取消链接；空行输入 `/` 打开斜杠命令菜单快速插入标题、待办、引用、表格、代码块、公式与 Mermaid 图表（支持中英文检索与中文输入法）；表格内提供增删行列、列对齐与删表悬浮工具条
- 代码块语言选择器：代码块左上角可直接切换编程语言并实时高亮，提供浅色／深色语义化语法配色
- 左侧工作区「目录｜文件」与 `Ctrl+P` 全局快切：支持打开文件夹浏览 Markdown 文件树，并通过 `Ctrl+P` 在已打开标签与工作区文件间模糊跳转
- 标签栏体验升级：支持中键关闭、拖拽重排及右键菜单（关闭当前／关闭其他／关闭右侧／复制文件路径／在资源管理器中显示），批量关闭继续逐一保护未保存文稿
- 「复制为富文本」：工具栏「更多」一键复制带内联排版样式与表格边框的富文本 HTML（并保留结构化纯文本回退），方便粘贴至微信公众号、飞书、Notion 或 Word
- 正文矩形框选蒙版支持框选文字：从空白边缘拖出蓝框且未相交图片时，可直接框选真实覆盖到的正文内容；相交图片时仍保持多图独立框选

### v0.2.6 新增

- 新增「纸页／夜航／冷光」三种视觉风格与纸页式文件标签栏，浅色／深色主题与视觉风格整窗一帧瞬切，Mermaid 图表后台预热零延迟换色
- 优化首次启动与交互性能：欢迎页按需加载编辑器、数学公式与导出模块，并行准备窗口与首屏字体
- 一键新建空白文档并直接输入；「更多」中提供另存为、HTML 导出、打印／保存 PDF 和示例文档
- 文档内查找替换：点击「替换」展开操作，支持单次、全部和空文本替换；正文保留一致格式，无法替换的不同格式匹配会说明原因
- 继续上次写作：恢复已保存文稿的标签顺序、当前文档和阅读／编辑位置；可在「最近打开」中关闭「启动时打开上次的文档」，打开失败的文稿可以重试
- 拖入或选择本地 PNG/JPG/JPEG 图片：拖入使用鼠标位置，工具栏「插入图片」保留选中文字并在选区末尾插入；多张自然排序，整批一次撤销，保存时复制到文稿同级 `assets/`
- Markdown 模式的目录跟随当前内容更新，点击标题直接定位原文
- 富文本中 `Ctrl+点击` 或链接内 `Ctrl+Enter` 打开相对 `.md`／`.markdown` 文稿；同路径复用已有标签
- 网页链接（http/https）`Ctrl+点击` 或链接内 `Ctrl+Enter` 在系统默认浏览器中打开
- 从正文空白处拖出矩形框选图片，半透明蒙版标明选中范围；仅复制、删除相交图片，保留中间正文，也支持连续拖选与 `Shift+点击` 扩选
- 双击图片打开查看器，`Ctrl+滚轮` 每次调整 1%；加减按钮或 `Ctrl+=` / `Ctrl+-` 快速缩放，`Esc` 返回。编辑器的 `Ctrl+滚轮` 按帧预览缩放，滚动结束后完成排版

操作方式和恢复／插入边界见 [编辑工作流说明](docs/editor-workflows-2026-11-07.md)，界面优化与验证见 [体验优化记录](docs/history/ui-ux-2026-11-19.md)。

## 快捷键

| 快捷键                        | 作用               |
| ----------------------------- | ------------------ |
| `Ctrl+N`                      | 新建文档           |
| `Ctrl+O`                      | 打开文件           |
| `Ctrl+S`                      | 保存               |
| `Ctrl+P`                      | 快速切换标签／文件 |
| `Ctrl+K`                      | 编辑／插入链接     |
| `Ctrl+F`                      | 查找               |
| `Ctrl+Z` / `Ctrl+Y`           | 撤销 / 重做        |
| `Ctrl+W`                      | 关闭当前标签       |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换标签           |

## 开发

需要 Node.js 22.13+（推荐当前 LTS）、Rust stable、Visual Studio C++ 构建工具和 WebView2。目前仅支持 Windows。

```bash
npm ci
npm run tauri dev
```

运行检查和测试：

```bash
npm run check
```

该入口包括 ESLint / React Hooks、格式、配置同步、TypeScript 和带覆盖率门槛的单测。原生、浏览器与交付检查见 [开发与质量检查](docs/development-quality.md)。

构建 Windows 安装包：

```bash
npm run tauri -- build --bundles nsis
```

产物在 `src-tauri/target/release/bundle/nsis/`。完整的交付校验与回退流程见 [Windows 交付说明](docs/ops/windows-delivery.md)。

## 技术栈

Tauri · React · TypeScript · Vite · Milkdown · Mermaid · KaTeX

## 文档

- [更新日志](CHANGELOG.md) —— 每个版本的改进与修正
- [维护说明](docs/update-notes.md) —— 图标生成、构建检查与常见问题排查
- [开发与质量检查](docs/development-quality.md) —— 模块职责、回归检查、覆盖率门槛与共享配置
- [编辑工作流说明](docs/editor-workflows-2026-11-07.md)：查找替换、会话恢复、图片插入、目录与文稿链接
- [标签状态模型](docs/state-model.md)：改动保存、关闭、外部变更前必读的规则与状态表
- [术语表](GLOSSARY.md)
- [IPC 契约与安全边界](docs/ipc.md) —— 原生命令、参数校验与失败语义
- [Rust 依赖跟踪](docs/history/dependency-risk-2026-11-05.md) —— Windows 影响核查与升级窗口
- [文件关联](docs/file-association.md) —— 设置默认打开方式与单实例打开机制

## 许可证

MIT

本软件使用 MiSans 字体。内置字体的来源、版权及许可证见 [字体授权](public/font-licenses/README.txt)。
