# 设置面板开发说明

第一阶段的设置面板由 Antigravity 改版。面板布局、样式、交互和本地素材集中在 `public/settings/`。

## 编辑入口

- [index.html](../public/settings/index.html) 是面板入口，[settings.css](../public/settings/settings.css) 管理布局和样式。
- [settings.js](../public/settings/settings.js) 负责字段、字幕预览与保存，[settings-glass.js](../public/settings/settings-glass.js) 提供玻璃效果。
- 插画与来源说明放在 `public/settings/assets/`，界面字体和许可放在 `public/settings/fonts/`。页面走本地资源与现有内容安全策略。新增页面资源时同步更新 [构建文件清单](../tools/build-desktop.py) 的 `APP_FILES`。

## 宿主接口

Windows 发布版使用 WebView2，开发入口使用 Electron，两边都向面板提供 `window.lyricSettings`。改版沿用这套接口。应用宿主负责读取、归一化并保存用户设置，共用的 `public/lyric-typography.js` 负责预览和桌面歌词的混排字体规则。

| 方法 | 用途 |
| --- | --- |
| `read()` | 读取 `settings`、`defaults`、`colors`、`track` 和 `connection`。 |
| `fonts()` | 异步读取本机字体及代表字符覆盖。 |
| `preview(value)` | 根据当前草稿获取字幕预览的颜色、字体和语言。 |
| `save(value)` | 保存草稿并返回宿主归一化后的设置。 |

草稿字段为 `captions`、`colorMode`、`fixedColor`、`fontFamily`、`fontFamilies`、`lyricLanguage` 和 `panelTitle`。当前默认值与兼容规则见 [preferences.cjs](../src/preferences.cjs)。

## 预览与验收

在项目根目录运行 `npm ci` 和 `npm start -- --demo`，再按 `Ctrl+Alt+S` 或右键托盘图标选择「歌词设置」。演示使用内置回放，设置保存在 `.runtime/demo/lyrics-settings.json`。

- 用宽窗和接近 420×560 的窄窗检查布局、滚动、键盘焦点和底部操作。
- 检查四种状态字幕、`{歌名}` 和 `{歌手}` 替换、深浅背景预览、封面与固定配色、通用及分语言字体、连接状态。
- 检查字体搜索、代表字符覆盖筛选，以及立绘和玻璃开关。
- 检查面板标题的即时预览、40 个字符限制及空白回退。恢复默认只更新草稿，点击保存后重新打开面板核对持久化。
- 在 WebView2 和 Electron 中确认保存成功后收起未保存标记与撤销按钮。
- 用新目录运行 `python tools/build-desktop.py --output .runtime/settings-review`，在 Windows 发布版入口确认页面与本地资源能加载。
