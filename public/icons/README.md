# Mineradio 桌面歌词图标

近黑圆角底、两道银白歌词弧线与蓝紫光轨。主图由内置 imagegen 生成和编辑，图标资源随本项目按 GPL-3.0-only 分发。

- `app.png` 是 1024×1024 RGBA 母图。
- `app-{尺寸}.png` 与 `app.ico` 有 16、20、24、32、40、48、64、128、256 像素版本。
- `tray-{尺寸}.png` 与 `tray.ico` 有 16、20、24、32、40、48、64 像素版本，`tray.png` 为 64×64。
- `icon-preview.png` 展示深浅底色下的图标，小图按原像素大小排列。

替换母图后运行 `python tools/generate-icons.py` 重新生成，脚本使用 Pillow。Windows EXE、窗口、托盘和安装器的图标路径由 `build/windows-app.json` 配置。

## 初稿生成提示词

```text
Use case: logo-brand
Asset type: 1024px square Windows desktop app icon for Mineradio Desktop Lyrics.
An elegant, near-black obsidian rounded-square tile, facing straight forward with a genuine transparent surround and rounded corners. Place a bold, extremely simple lyric glyph at its center: exactly two horizontal icy-silver strokes, the upper stroke longer, both left-aligned, with crisp round ends and a generous gap. A single elliptical orbit of cool cyan-to-soft-violet light passes diagonally around the two strokes, with a clearly visible broad segment in front and a subtle segment behind. The orbit and lyric strokes read together as one designed symbol. Center the symbol at a generous scale, with balanced negative space. Keep the tile almost black with restrained blue-black shading and a thin cool edge that defines the silhouette on dark surfaces. Crisp geometric silhouette, restrained glow confined to the orbit, blue-white highlights, clean premium finish. The lyric glyph stays clear at 16 px. Show exactly one centered icon, front-facing and square to the frame, with a small transparent margin. No letters, stars, speckles, textures, additional rings, background, mockup, or watermark.
```

## 曲线版编辑提示词

```text
Use case: precise-object-edit
Asset type: Windows app and tray icon. Image 1 is the exact edit target.
Change only the two straight silver-blue lyric strokes inside this icon into smooth, distinct shallow curves. Both curves begin low on the left with a soft dip through the first half, then sweep gently upward to the right, echoing the direction and curvature of the existing cyan-to-violet orbit's foreground arc. Give each stroke visible curvature over its whole length, like a restrained single Bézier curve. The upper curve remains distinctly longer, the lower curve remains shorter, and both start near the same left alignment. Use soft rounded ends, nearly even visual weight, and a subtle icy silver-to-lavender tint. Preserve enough space between the curves and the orbit for the mark to read cleanly at 16 pixels. The two strokes should still suggest two lines of lyrics.
Preserve the existing near-black rounded-square tile, subtle cool edge, exactly one diagonal cyan-to-violet orbit, restrained lighting, overall framing, and transparent surround. Keep the icon frontal with no added motifs, text, texture, or background. Output square artwork with genuine alpha outside the rounded tile.
```
