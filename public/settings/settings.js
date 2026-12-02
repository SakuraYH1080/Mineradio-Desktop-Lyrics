'use strict';

(function () {
  const $ = id => document.getElementById(id);
  const page = document.querySelector('.settings-page');
  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  const captionKeys = ['waiting', 'instrumental', 'missing', 'loading'];
  const fontScripts = ['zh', 'latin', 'ja', 'ko', 'cyrillic'];
  const fontModes = ['auto', 'zh', 'ja', 'ko'];
  const scriptNames = {
    default: '通用默认字体',
    zh: '中文字体',
    latin: '英文／拉丁字母字体',
    ja: '日语字体',
    ko: '韩语字体',
    cyrillic: '俄语／西里尔字母字体',
  };
  const fontControls = [
    { key: 'default', id: 'fontFamily' },
    ...fontScripts.map(key => ({ key, id: 'fontFamily-' + key })),
  ];
  const fontSamples = {
    default: '中文 · English · 日本語かな · 한글 · Русский',
    zh: '中文歌词，随音乐流动',
    latin: 'The music stays · Aa Éé',
    ja: '日本語の歌詞、あいうえお',
    ko: '음악과 함께하는 노래',
    cyrillic: 'Музыка и слова · Ая Жё',
  };
  const fontFallback = 'Inter,"Noto Sans SC","PingFang SC","Microsoft YaHei",Arial,sans-serif';

  let initial = null;
  let savedSnapshot = null;
  let previewSerial = 0;
  let fontRows = [];
  let fontsReady = false;
  let fontFailure = false;
  let sampleProfile = '';
  const fontLookup = new Map();

  // Active font popover state
  let activeFontScript = null;
  let activeFontTrigger = null;
  let popoverItems = [];
  let activeOptionIndex = -1;

  /* ------------------------------------------------------------------------
   * WWDC23 Velocity-Preserving 2nd-Order Physics Spring (FD-02)
   * Preserves momentum seamlessly across rapid clicks (e.g., A -> C -> B)
   * ------------------------------------------------------------------------ */
  function createSpring({ duration = 0.32, bounce = 0.15, onUpdate }) {
    const w0 = (2 * Math.PI) / duration;
    const k = w0 * w0;
    const c = (4 * Math.PI * (1 - bounce)) / duration;
    let x = 0;
    let v = 0;
    let target = 0;
    let raf = 0;
    let lastTs = 0;

    function tick(ts) {
      if (!lastTs) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000) / 4;
      lastTs = ts;
      for (let i = 0; i < 4; i++) {
        v += (-k * (x - target) - c * v) * dt;
        x += v * dt;
      }
      onUpdate(x);
      if (Math.abs(x - target) < 0.08 && Math.abs(v) < 0.4) {
        x = target;
        v = 0;
        onUpdate(x);
        raf = 0;
        lastTs = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
    }

    return {
      to(next, instant = false) {
        target = next;
        if (instant || reducedMotionQuery.matches || document.hidden) {
          cancelAnimationFrame(raf);
          raf = 0;
          lastTs = 0;
          x = target;
          v = 0;
          onUpdate(x);
          return;
        }
        if (!raf) {
          lastTs = 0;
          raf = requestAnimationFrame(tick);
        }
      },
      destroy() {
        cancelAnimationFrame(raf);
        raf = 0;
      },
    };
  }

  function createSlidingIndicator(container, thumb, activeSelector) {
    if (!container || !thumb) return { sync() {}, destroy() {} };
    let width = 0;
    let pos = 0;
    let initialized = false;

    const apply = () => {
      thumb.style.transform = `translate3d(${pos.toFixed(2)}px, 0, 0)`;
      thumb.style.width = `${Math.max(0, width).toFixed(2)}px`;
    };

    const posSpring = createSpring({
      duration: 0.30,
      bounce: 0.14,
      onUpdate(v) {
        pos = v;
        apply();
      },
    });
    const widthSpring = createSpring({
      duration: 0.30,
      bounce: 0.08,
      onUpdate(v) {
        width = v;
        apply();
      },
    });

    function sync(instant = false) {
      const active = container.querySelector(activeSelector);
      if (!active) return;
      const cRect = container.getBoundingClientRect();
      const aRect = active.getBoundingClientRect();
      if (aRect.width < 1) return;
      const nextX = aRect.left - cRect.left;
      const nextW = aRect.width;
      const snap = instant || !initialized;
      initialized = true;
      posSpring.to(nextX, snap);
      widthSpring.to(nextW, snap);
    }

    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => sync(true)) : null;
    ro?.observe(container);

    return {
      sync,
      destroy() {
        ro?.disconnect();
        posSpring.destroy();
        widthSpring.destroy();
      },
    };
  }

  const indicators = {
    nav: createSlidingIndicator($('workspaceNav'), $('navThumb'), '.nav-tab.is-active'),
    previewState: createSlidingIndicator(
      $('previewStateGroup'),
      $('previewStateGroup')?.querySelector('.seg-thumb'),
      '.seg-btn[aria-checked="true"]'
    ),
    colorMode: createSlidingIndicator(
      $('colorModeGroup'),
      $('colorModeGroup')?.querySelector('.seg-thumb'),
      '.seg-btn[aria-checked="true"]'
    ),
    lyricLanguage: createSlidingIndicator(
      $('lyricLanguageGroup'),
      $('lyricLanguageGroup')?.querySelector('.seg-thumb'),
      '.seg-btn[aria-checked="true"]'
    ),
  };

  /* ------------------------------------------------------------------------
   * Font Formatting & Coverage Helpers
   * ------------------------------------------------------------------------ */
  function fontStyle(name) {
    return name ? JSON.stringify(name) + ',' + fontFallback : fontFallback;
  }

  function coverageBadge(row, script) {
    if (!row || script === 'default') return { text: '', level: '' };
    const sample = row.coverage?.[script];
    if (!sample || !Number.isFinite(sample.covered) || !Number.isFinite(sample.total) || sample.total <= 0) {
      return { text: '未检测', level: '' };
    }
    const level =
      sample.covered === sample.total ? 'full' : sample.covered > 0 ? 'partial' : 'none';
    return { text: `${sample.covered}/${sample.total}`, level };
  }

  function setHiddenSelect(select, value) {
    if (!select) return;
    let opt = Array.from(select.options).find(o => o.value === value);
    if (!opt) {
      opt = new Option(value || '默认字体', value);
      select.appendChild(opt);
    }
    select.value = value;
  }

  function updateFontTrigger(script, value) {
    const name = typeof value === 'string' ? value : '';
    const select = $(script === 'default' ? 'fontFamily' : 'fontFamily-' + script);
    const trigger = $('fontTrigger-' + script);
    setHiddenSelect(select, name);
    if (!trigger) return;

    const nameEl = trigger.querySelector('.font-trigger-name');
    const metaEl = trigger.querySelector('.font-trigger-meta');
    const match = name ? fontLookup.get(name.toLowerCase()) : null;

    if (!name) {
      nameEl.textContent = script === 'default' ? '默认字体' : '沿用通用默认';
      nameEl.style.fontFamily = fontStyle(script === 'default' ? '' : $('fontFamily').value);
      metaEl.textContent = '';
      metaEl.removeAttribute('data-level');
      trigger.title = nameEl.textContent;
      return;
    }

    if (match) {
      nameEl.textContent = match.label;
      nameEl.style.fontFamily = fontStyle(match.family);
      const cov = coverageBadge(match, script);
      metaEl.textContent = cov.text;
      if (cov.level) metaEl.dataset.level = cov.level;
      else metaEl.removeAttribute('data-level');
      trigger.title = match.label;
      return;
    }

    nameEl.textContent = name;
    nameEl.style.fontFamily = fontStyle(name);
    metaEl.textContent = fontsReady ? '当前不可用' : '已保存';
    metaEl.dataset.level = fontsReady ? 'missing' : '';
    trigger.title = (fontsReady ? '不可用，将使用后备字体：' : '已保存：') + name;
  }

  function updateAllFontTriggers(value) {
    updateFontTrigger('default', value.fontFamily);
    for (const script of fontScripts) {
      updateFontTrigger(script, value.fontFamilies?.[script]);
    }
    updateScriptSummary();
  }

  function updateScriptSummary() {
    const draft = readDraft();
    const customCount = fontScripts.filter(k => Boolean(draft.fontFamilies[k])).length;
    const langLabels = { auto: '自动判断', zh: '指定中文', ja: '指定日语', ko: '指定韩语' };
    const pill = $('scriptSummaryPill');
    const badge = $('styleOverrideBadge');

    if (customCount > 0 || draft.lyricLanguage !== 'auto') {
      const parts = [];
      if (customCount > 0) parts.push(`已自定义 ${customCount} 项`);
      if (draft.lyricLanguage !== 'auto') parts.push(langLabels[draft.lyricLanguage]);
      pill.textContent = parts.join(' · ');
      pill.classList.add('has-custom');
    } else {
      pill.textContent = '全部沿用通用默认';
      pill.classList.remove('has-custom');
    }

    const totalOverrides = customCount + (draft.fontFamily ? 1 : 0) + (draft.colorMode === 'fixed' ? 1 : 0);
    if (badge) {
      badge.hidden = totalOverrides === 0;
      badge.textContent = String(totalOverrides);
    }
  }

  function renderRuns(element, text, families, language = 'auto') {
    const fragments =
      window.LyricTypography?.createRuns(text, { families, language, context: 'auto' }) || [
        { text, fontFamily: families.default },
      ];
    const content = document.createElement('span');
    for (const run of fragments) {
      const span = document.createElement('span');
      span.textContent = run.text;
      span.style.fontFamily = run.fontFamily;
      content.appendChild(span);
    }
    element.replaceChildren(content);
  }

  function renderFontSamples(families, language, weight) {
    const key = JSON.stringify([families, language, weight]);
    if (key === sampleProfile) return;
    sampleProfile = key;
    for (const { key: script } of fontControls) {
      const sample = $('fontSample-' + script);
      if (!sample) continue;
      sample.style.fontWeight = String(weight);
      if (script === 'default') {
        sample.textContent = fontSamples.default;
        sample.style.fontFamily = families.default;
      } else {
        renderRuns(sample, fontSamples[script], families, script);
      }
    }
  }

  function updateFontNotice() {
    const notice = $('font-notice');
    if (!notice) return;
    if (fontFailure) {
      notice.textContent = '暂时无法读取本机字体列表，可继续使用默认或已保存的字体；重新打开设置可重试。';
      return;
    }
    if (!fontsReady) {
      notice.textContent = '正在后台读取本机字体，可先调整其他选项或沿用已保存字体。';
      return;
    }
    if (fontControls.some(({ id }) => $(id).value && !fontLookup.has($(id).value.toLowerCase()))) {
      notice.textContent = '部分已保存字体当前不可用，将自动回退通用默认或后备字体。代表字符覆盖不等于支持全部歌词。';
      return;
    }
    notice.textContent = `已加载 ${fontRows.length} 款本机字体。覆盖率仅检测代表字符，缺字自动回退；安装或卸载字体后重启歌词即可刷新。`;
  }

  /* ------------------------------------------------------------------------
   * Searchable Font Picker Popover
   * ------------------------------------------------------------------------ */
  function openFontPopover(script, trigger) {
    if (activeFontScript === script && !$('fontPopover').hidden) {
      closeFontPopover(false);
      return;
    }
    if (activeFontTrigger) activeFontTrigger.setAttribute('aria-expanded', 'false');

    activeFontScript = script;
    activeFontTrigger = trigger;
    trigger.setAttribute('aria-expanded', 'true');

    $('fontPopoverTitle').textContent = scriptNames[script] || '选择字体';
    $('fontSearch').value = '';
    const filterWrap = $('coverageFilterWrap');
    const filterBox = $('coverageFilter');
    if (script === 'default') {
      filterWrap.hidden = true;
      filterBox.checked = false;
    } else {
      filterWrap.hidden = false;
      filterBox.checked = false;
    }

    renderPopoverList();
    positionPopover(trigger);
    $('fontPopover').hidden = false;
    requestAnimationFrame(() => $('fontSearch').focus());
  }

  function closeFontPopover(restoreFocus = true) {
    const popover = $('fontPopover');
    if (popover.hidden) return;
    popover.hidden = true;
    const prevTrigger = activeFontTrigger;
    if (prevTrigger) prevTrigger.setAttribute('aria-expanded', 'false');
    activeFontScript = null;
    activeFontTrigger = null;
    activeOptionIndex = -1;
    if (restoreFocus && prevTrigger) prevTrigger.focus();
  }

  function positionPopover(trigger) {
    const popover = $('fontPopover');
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popW = Math.min(380, vw - 24);

    const left = Math.max(12, Math.min(rect.left, vw - popW - 12));
    const spaceBelow = vh - rect.bottom - 14;
    const spaceAbove = rect.top - 14;
    popover.style.left = `${Math.round(left)}px`;

    if (spaceBelow < 240 && spaceAbove > spaceBelow) {
      popover.style.top = 'auto';
      popover.style.bottom = `${Math.round(vh - rect.top + 6)}px`;
      popover.style.maxHeight = `${Math.max(180, Math.min(400, spaceAbove - 6))}px`;
    } else {
      popover.style.bottom = 'auto';
      popover.style.top = `${Math.round(rect.bottom + 6)}px`;
      popover.style.maxHeight = `${Math.max(180, Math.min(400, spaceBelow))}px`;
    }
  }

  function renderPopoverList() {
    if (!activeFontScript) return;
    const script = activeFontScript;
    const listEl = $('fontPopoverList');
    const emptyEl = $('fontPopoverEmpty');
    const query = $('fontSearch').value.trim().toLowerCase();
    const onlyCovered = script !== 'default' && $('coverageFilter').checked;
    const currentValue = $(script === 'default' ? 'fontFamily' : 'fontFamily-' + script).value;

    const options = [];
    const defaultLabel = script === 'default' ? '默认字体' : '沿用通用默认';
    if (!query || defaultLabel.includes(query)) {
      options.push({ family: '', label: defaultLabel, cov: { text: '', level: '' } });
    }

    if (currentValue && !fontLookup.has(currentValue.toLowerCase())) {
      const missingLabel = (fontsReady ? '不可用：' : '已保存：') + currentValue;
      if (!query || currentValue.toLowerCase().includes(query)) {
        options.push({
          family: currentValue,
          label: missingLabel,
          cov: { text: fontsReady ? '缺失' : '缓存', level: fontsReady ? 'missing' : '' },
        });
      }
    }

    for (const row of fontRows) {
      if (query) {
        const hay = (row.label + ' ' + row.family).toLowerCase();
        if (!hay.includes(query)) continue;
      }
      const cov = coverageBadge(row, script);
      if (onlyCovered && cov.level !== 'full') continue;
      options.push({ family: row.family, label: row.label, cov });
    }

    popoverItems = options;
    activeOptionIndex = options.findIndex(o => o.family.toLowerCase() === currentValue.toLowerCase());

    if (!options.length) {
      listEl.replaceChildren();
      listEl.hidden = true;
      emptyEl.hidden = false;
      return;
    }

    emptyEl.hidden = true;
    listEl.hidden = false;
    const frag = document.createDocumentFragment();
    options.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'font-option';
      btn.setAttribute('role', 'option');
      const selected = item.family.toLowerCase() === currentValue.toLowerCase();
      btn.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (idx === activeOptionIndex) btn.classList.add('is-active-descendant');
      btn.dataset.index = String(idx);

      const main = document.createElement('span');
      main.className = 'font-option-main';

      const check = document.createElement('span');
      check.className = 'font-option-check';
      check.textContent = selected ? '✓' : '';

      const label = document.createElement('span');
      label.className = 'font-option-label';
      label.textContent = item.label;
      label.style.fontFamily = fontStyle(item.family || (script === 'default' ? '' : $('fontFamily').value));

      main.append(check, label);
      btn.appendChild(main);

      if (item.cov.text) {
        const badge = document.createElement('span');
        badge.className = 'font-option-cov';
        badge.textContent = item.cov.text;
        if (item.cov.level) badge.dataset.level = item.cov.level;
        btn.appendChild(badge);
      }

      btn.addEventListener('click', () => chooseFontOption(item.family));
      frag.appendChild(btn);
    });

    listEl.replaceChildren(frag);
    if (activeOptionIndex >= 0) {
      const selectedNode = listEl.children[activeOptionIndex];
      selectedNode?.scrollIntoView({ block: 'nearest' });
    }
  }

  function chooseFontOption(family) {
    if (!activeFontScript) return;
    const script = activeFontScript;
    updateFontTrigger(script, family);
    if (script === 'default') {
      // Refresh inherited script triggers' font preview
      for (const s of fontScripts) {
        if (!$('fontFamily-' + s).value) updateFontTrigger(s, '');
      }
    }
    updateScriptSummary();
    closeFontPopover(true);
    updateDirtyState();
    preview();
  }

  /* ------------------------------------------------------------------------
   * Draft Read / Fill / Dirty State / Panel Title
   * ------------------------------------------------------------------------ */
  function readDraft() {
    return {
      captions: Object.fromEntries(captionKeys.map(k => [k, $(k).value])),
      colorMode: $('colorMode').value,
      fixedColor: $('fixedColor').value,
      fontFamily: $('fontFamily').value,
      fontFamilies: Object.fromEntries(fontScripts.map(key => [key, $('fontFamily-' + key).value])),
      lyricLanguage: $('lyricLanguage').value,
      panelTitle: $('panelTitle').value,
    };
  }

  function normalizedTitleValue(raw) {
    return Array.from(String(raw || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim())
      .slice(0, 40)
      .join('')
      .trim() || '桌面歌词';
  }

  function draftFingerprint(d) {
    // WebView2 can return the same settings with a different property order.
    return JSON.stringify({
      captions: captionKeys.map(key => d.captions?.[key] ?? ''),
      colorMode: d.colorMode,
      fixedColor: String(d.fixedColor || '').toLowerCase(),
      fontFamily: d.fontFamily,
      fontFamilies: fontScripts.map(key => d.fontFamilies?.[key] ?? ''),
      lyricLanguage: d.lyricLanguage,
      panelTitle: normalizedTitleValue(d.panelTitle),
    });
  }

  function isDirty() {
    if (!savedSnapshot) return false;
    return draftFingerprint(readDraft()) !== draftFingerprint(savedSnapshot);
  }

  function updateDirtyState(explicitNotice) {
    const dirty = isDirty();
    $('dirtyDot').hidden = !dirty;
    $('discardChanges').hidden = !dirty;
    if (typeof explicitNotice === 'string') {
      $('notice').textContent = explicitNotice;
    } else if (dirty) {
      $('notice').textContent = '有未保存的更改';
    } else if ($('notice').textContent === '有未保存的更改') {
      $('notice').textContent = '';
    }
  }

  function previewPanelTitle(composing = false) {
    const input = $('panelTitle');
    if (!composing) {
      const clamped = Array.from(input.value).slice(0, 40).join('');
      if (clamped !== input.value) input.value = clamped;
    }
    const len = Array.from(input.value).length;
    const display = input.value.trim() || '桌面歌词';
    $('panelTitleHeading').textContent = display;
    $('panelTitleCount').textContent = `${len} / 40 字符`;
    $('panelTitleMeter').style.width = `${Math.min(100, (len / 40) * 100)}%`;
    $('resetTitleBtn').hidden = input.value === '' || input.value === '桌面歌词';
    updateDirtyState();
  }

  function syncSegmentedGroup(groupId, attr, value, indicatorKey, instant = false) {
    const group = $(groupId);
    if (!group) return;
    for (const btn of group.querySelectorAll('.seg-btn')) {
      const checked = btn.dataset[attr] === value;
      btn.setAttribute('aria-checked', checked ? 'true' : 'false');
      btn.tabIndex = checked ? 0 : -1;
    }
    indicators[indicatorKey]?.sync(instant);
  }

  function syncColorControls() {
    const mode = $('colorMode').value;
    const fixed = mode === 'fixed';
    const hex = String($('fixedColor').value || '#9cffdf').toUpperCase();

    $('fixedColor').disabled = !fixed;
    $('fixedColorArea').classList.toggle('is-disabled', !fixed);
    $('fixedColorSwatch').style.background = hex;
    $('fixedColorHex').textContent = hex;

    for (const dot of document.querySelectorAll('.preset-dot')) {
      dot.disabled = !fixed;
      dot.classList.toggle('is-selected', fixed && dot.dataset.hex.toUpperCase() === hex);
    }

    $('color-help').textContent = fixed
      ? `固定颜色已启用（${hex}），桌面歌词与预览将锁定此色调。`
      : '当前跟随网易云播放封面的主色调平滑过渡；切换为「固定颜色」即可启用色板与取色器。';
  }

  function syncCaptionIndicators() {
    const currentPreview = $('previewState').value;
    for (const key of captionKeys) {
      const input = $(key);
      const item = input.closest('.caption-item');
      const clearBtn = document.querySelector(`[data-clear="${key}"]`);
      const tag = $('tag-' + key);
      const empty = !input.value.trim();
      if (clearBtn) clearBtn.hidden = input.value.length === 0;
      if (tag) tag.hidden = !empty;
      if (item) item.classList.toggle('is-previewing', currentPreview === key);
    }
  }

  function fill(value, { instant = false } = {}) {
    for (const k of captionKeys) {
      $(k).value = value.captions?.[k] ?? '';
    }
    $('colorMode').value = value.colorMode === 'fixed' ? 'fixed' : 'cover';
    $('fixedColor').value = value.fixedColor || '#9cffdf';
    $('panelTitle').value = value.panelTitle ?? '桌面歌词';
    $('lyricLanguage').value = fontModes.includes(value.lyricLanguage) ? value.lyricLanguage : 'auto';

    syncSegmentedGroup('colorModeGroup', 'mode', $('colorMode').value, 'colorMode', instant);
    syncSegmentedGroup('lyricLanguageGroup', 'lang', $('lyricLanguage').value, 'lyricLanguage', instant);
    syncColorControls();
    syncCaptionIndicators();
    previewPanelTitle();
    updateAllFontTriggers(value);

    // Auto-expand per-script fonts accordion if user already configured script overrides
    const hasScriptCustom =
      fontScripts.some(k => Boolean(value.fontFamilies?.[k])) || $('lyricLanguage').value !== 'auto';
    if (hasScriptCustom && !$('scriptAccordion').open) {
      $('scriptAccordion').open = true;
      requestAnimationFrame(() => indicators.lyricLanguage.sync(true));
    }

    preview();
  }

  /* ------------------------------------------------------------------------
   * Live Desktop Lyric Preview (IPC)
   * ------------------------------------------------------------------------ */
  function preview() {
    if (!initial) return;
    const p = readDraft();
    const track = initial.track || { title: '喜欢的歌', artist: '喜欢的歌手' };
    const stateKey = $('previewState').value;
    const rawCaption = p.captions[stateKey] || '';
    const text = rawCaption
      .replace(/\{歌名\}/g, () => track.title || '')
      .replace(/\{歌手\}/g, () => track.artist || '');

    const previewEl = $('preview');
    const hiddenCaption = !text.trim();
    previewEl.classList.toggle('is-hidden-caption', hiddenCaption);
    syncColorControls();
    syncCaptionIndicators();
    updateFontNotice();

    const displayText = hiddenCaption ? '（此状态字幕已隐藏）' : text;
    if (hiddenCaption) {
      const span = document.createElement('span');
      span.textContent = displayText;
      previewEl.replaceChildren(span);
    }

    const serial = ++previewSerial;
    window.lyricSettings
      .preview(p)
      .then(colors => {
        if (serial !== previewSerial) return;
        const primary = colors.primary || '#f6fdff';
        const highlight = colors.highlight || '#fff0b8';
        const glow = colors.glow || primary;

        previewEl.style.setProperty('--preview-primary', primary);
        previewEl.style.setProperty('--preview-highlight', highlight);
        previewEl.style.setProperty('--preview-glow', glow);
        previewEl.style.fontFamily = colors.fontFamily;
        previewEl.style.fontWeight = String(colors.fontWeight || 900);

        $('swatchPrimary').style.background = primary;
        $('swatchHighlight').style.background = highlight;
        $('swatchGlow').style.background = glow;
        $('paletteMeta').textContent =
          (p.colorMode === 'fixed' ? '固定配色 ' : '封面取色 ') + primary.toUpperCase();

        const families =
          colors.fontFamilies ||
          Object.fromEntries(['default', ...fontScripts].map(key => [key, colors.fontFamily]));

        if (!hiddenCaption) {
          renderRuns(previewEl, displayText, families, colors.lyricLanguage || p.lyricLanguage);
        }
        renderFontSamples(families, colors.lyricLanguage || p.lyricLanguage, colors.fontWeight || 900);
      })
      .catch(e => {
        updateDirtyState(e.message);
      });
  }

  /* ------------------------------------------------------------------------
   * Connection Snapshot & Async System Font Enumeration
   * ------------------------------------------------------------------------ */
  function renderConnection(connection, track) {
    const pill = $('connectionPill');
    const statusEl = $('connectionStatus');
    const diagConn = $('diagConnection');
    const diagTrack = $('diagTrack');
    const trackChip = $('trackChip');

    let statusKey = 'disconnected';
    let label = '连接状态暂不可用';

    if (!connection) {
      statusKey = 'unknown';
      label = '连接状态暂不可用';
    } else if (!connection.connected) {
      statusKey = 'disconnected';
      label = '等待网易云连接';
    } else if (!connection.usable) {
      statusKey = 'waiting-progress';
      label = '已连接 · 等待有效进度';
    } else if (connection.playing) {
      statusKey = 'playing';
      label = '已连接 · 正在播放';
    } else {
      statusKey = 'paused';
      label = '已连接 · 已暂停';
    }

    if (pill) pill.dataset.status = statusKey;
    if (statusEl) {
      statusEl.textContent = label;
      statusEl.title = '打开设置面板时的真实连接状态；重新打开面板时更新。';
    }
    if (diagConn) diagConn.textContent = label;

    const trackText = [track?.title, track?.artist].filter(Boolean).join(' — ');
    if (trackText) {
      trackChip.textContent = trackText;
      trackChip.hidden = false;
      if (diagTrack) diagTrack.textContent = trackText;
      $('previewCaptionNote').textContent = `当前曲目：${trackText}`;
    } else {
      trackChip.hidden = true;
      if (diagTrack) diagTrack.textContent = '尚未收到播放曲目';
      $('previewCaptionNote').textContent = '未连接时使用示例曲目替换 {歌名} 与 {歌手}';
    }
  }

  async function loadFonts() {
    try {
      fontRows = await window.lyricSettings.fonts();
      fontLookup.clear();
      for (const row of fontRows) fontLookup.set(row.family.toLowerCase(), row);
      fontsReady = true;
      updateAllFontTriggers(readDraft());
      if (!$('fontPopover').hidden) renderPopoverList();
      preview();
    } catch (_) {
      fontFailure = true;
      updateFontNotice();
    }
  }

  /* ------------------------------------------------------------------------
   * Workspace Tabs & Segmented Switcher Wiring
   * ------------------------------------------------------------------------ */
  function switchTab(tabKey) {
    const tabs = Array.from(document.querySelectorAll('.nav-tab'));
    for (const tab of tabs) {
      const active = tab.dataset.tab === tabKey;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
      tab.tabIndex = active ? 0 : -1;
      const panel = $(tab.getAttribute('aria-controls'));
      if (panel) {
        panel.hidden = !active;
        panel.classList.toggle('is-active', active);
      }
    }
    indicators.nav.sync(false);
    if (tabKey === 'style') {
      requestAnimationFrame(() => {
        indicators.colorMode.sync(true);
        indicators.lyricLanguage.sync(true);
      });
    }
    closeFontPopover(false);
  }

  function wireRadioGroup(groupId, attr, onSelect) {
    const group = $(groupId);
    if (!group) return;
    const buttons = Array.from(group.querySelectorAll('.seg-btn'));
    group.addEventListener('click', e => {
      const btn = e.target.closest('.seg-btn');
      if (!btn || !group.contains(btn)) return;
      onSelect(btn.dataset[attr]);
    });
    group.addEventListener('keydown', e => {
      const idx = buttons.indexOf(document.activeElement);
      if (idx < 0) return;
      let next = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % buttons.length;
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + buttons.length) % buttons.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = buttons.length - 1;
      if (next >= 0) {
        e.preventDefault();
        buttons[next].focus();
        onSelect(buttons[next].dataset[attr]);
      }
    });
  }

  /* ------------------------------------------------------------------------
   * Event Listeners
   * ------------------------------------------------------------------------ */
  // Workspace tabs
  const navTabs = Array.from(document.querySelectorAll('.nav-tab'));
  $('workspaceNav').addEventListener('click', e => {
    const tab = e.target.closest('.nav-tab');
    if (tab) switchTab(tab.dataset.tab);
  });
  $('workspaceNav').addEventListener('keydown', e => {
    const idx = navTabs.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') next = (idx + 1) % navTabs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + navTabs.length) % navTabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = navTabs.length - 1;
    if (next >= 0) {
      e.preventDefault();
      navTabs[next].focus();
      switchTab(navTabs[next].dataset.tab);
    }
  });

  // Preview state segmented control
  wireRadioGroup('previewStateGroup', 'state', state => {
    $('previewState').value = state;
    syncSegmentedGroup('previewStateGroup', 'state', state, 'previewState');
    preview();
  });

  // Color mode segmented control
  wireRadioGroup('colorModeGroup', 'mode', mode => {
    $('colorMode').value = mode;
    syncSegmentedGroup('colorModeGroup', 'mode', mode, 'colorMode');
    syncColorControls();
    updateScriptSummary();
    updateDirtyState();
    preview();
  });

  // Han language segmented control
  wireRadioGroup('lyricLanguageGroup', 'lang', lang => {
    $('lyricLanguage').value = lang;
    syncSegmentedGroup('lyricLanguageGroup', 'lang', lang, 'lyricLanguage');
    updateScriptSummary();
    updateDirtyState();
    preview();
  });

  // Preview backdrop switcher (Split / Light / Dark)
  $('backdropToggle').addEventListener('click', e => {
    const btn = e.target.closest('.mini-seg');
    if (!btn) return;
    const mode = btn.dataset.backdrop;
    $('previewCanvas').dataset.backdrop = mode;
    for (const item of $('backdropToggle').querySelectorAll('.mini-seg')) {
      const active = item === btn;
      item.classList.toggle('is-active', active);
      item.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  });

  // View quick toggles (4-Quadrant Independence: Character On/Off x Glass On/Off)
  $('toggleCharacter').addEventListener('click', () => {
    const next = page.dataset.character === 'off' ? 'on' : 'off';
    page.dataset.character = next;
    $('toggleCharacter').setAttribute('aria-pressed', next === 'on' ? 'true' : 'false');
    requestAnimationFrame(() => indicators.nav.sync(true));
  });

  $('toggleGlass').addEventListener('click', () => {
    const next = page.dataset.transparency === 'off' ? 'on' : 'off';
    page.dataset.transparency = next;
    $('toggleGlass').setAttribute('aria-pressed', next === 'on' ? 'true' : 'false');
    window.SettingsGlass?.refresh();
  });

  // Preset fixed-color swatches
  document.querySelector('.preset-swatches').addEventListener('click', e => {
    const dot = e.target.closest('.preset-dot');
    if (!dot || dot.disabled) return;
    $('fixedColor').value = dot.dataset.hex;
    syncColorControls();
    updateDirtyState();
    preview();
  });

  // Native color picker input
  $('fixedColor').addEventListener('input', () => {
    syncColorControls();
    updateDirtyState();
    preview();
  });

  // Panel title input — strictly local (zero IPC, zero font scan, zero lyric refresh)
  $('panelTitle').addEventListener('input', e => {
    previewPanelTitle(e.isComposing);
  });
  $('panelTitle').addEventListener('compositionend', () => previewPanelTitle(false));
  $('resetTitleBtn').addEventListener('click', () => {
    $('panelTitle').value = '桌面歌词';
    previewPanelTitle(false);
    $('panelTitle').focus();
  });

  // Status caption inputs: auto-focus syncs live preview state!
  for (const key of captionKeys) {
    const input = $(key);
    input.addEventListener('focus', () => {
      if ($('previewState').value !== key) {
        $('previewState').value = key;
        syncSegmentedGroup('previewStateGroup', 'state', key, 'previewState');
        preview();
      }
    });
    input.addEventListener('input', () => {
      syncCaptionIndicators();
      updateDirtyState();
      preview();
    });
  }

  // Token insertion chips (+ {歌名}, + {歌手}) and quick-clear buttons
  document.addEventListener('click', e => {
    const chip = e.target.closest('.token-chip');
    if (chip) {
      const target = $(chip.dataset.target);
      if (!target) return;
      const token = chip.dataset.insert;
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? target.value.length;
      const nextValue = (target.value.slice(0, start) + token + target.value.slice(end)).slice(0, 240);
      target.value = nextValue;
      target.focus();
      const caret = Math.min(nextValue.length, start + token.length);
      target.setSelectionRange(caret, caret);
      syncCaptionIndicators();
      updateDirtyState();
      preview();
      return;
    }

    const clear = e.target.closest('.input-clear[data-clear]');
    if (clear) {
      const target = $(clear.dataset.clear);
      if (!target) return;
      target.value = '';
      target.focus();
      syncCaptionIndicators();
      updateDirtyState();
      preview();
    }
  });

  // Font picker triggers & popover interactions
  for (const trigger of document.querySelectorAll('.font-trigger')) {
    trigger.addEventListener('click', () => openFontPopover(trigger.dataset.script, trigger));
  }

  $('fontPopoverClose').addEventListener('click', () => closeFontPopover(true));
  $('fontSearch').addEventListener('input', renderPopoverList);
  $('coverageFilter').addEventListener('change', renderPopoverList);
  $('fontResetSearch').addEventListener('click', () => {
    $('fontSearch').value = '';
    $('coverageFilter').checked = false;
    renderPopoverList();
    $('fontSearch').focus();
  });

  $('fontPopover').addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeFontPopover(true);
      return;
    }
    if (!popoverItems.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      activeOptionIndex =
        activeOptionIndex < 0
          ? 0
          : (activeOptionIndex + delta + popoverItems.length) % popoverItems.length;
      const list = $('fontPopoverList');
      Array.from(list.children).forEach((el, idx) =>
        el.classList.toggle('is-active-descendant', idx === activeOptionIndex)
      );
      list.children[activeOptionIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && activeOptionIndex >= 0 && popoverItems[activeOptionIndex]) {
      e.preventDefault();
      chooseFontOption(popoverItems[activeOptionIndex].family);
    }
  });

  document.addEventListener('pointerdown', e => {
    const popover = $('fontPopover');
    if (popover.hidden) return;
    if (popover.contains(e.target) || activeFontTrigger?.contains(e.target)) return;
    closeFontPopover(false);
  });

  $('settingsViewport').addEventListener(
    'scroll',
    () => {
      if (!$('fontPopover').hidden && activeFontTrigger) {
        positionPopover(activeFontTrigger);
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'resize',
    () => {
      if (!$('fontPopover').hidden && activeFontTrigger) {
        positionPopover(activeFontTrigger);
      }
    },
    { passive: true }
  );

  $('scriptAccordion').addEventListener('toggle', () => {
    if ($('scriptAccordion').open) {
      requestAnimationFrame(() => indicators.lyricLanguage.sync(true));
    }
  });

  // Action Dock buttons & Ctrl+S shortcut
  async function saveSettings() {
    const saveBtn = $('save');
    saveBtn.disabled = true;
    try {
      const saved = await window.lyricSettings.save(readDraft());
      savedSnapshot = structuredClone(saved);
      fill(saved, { instant: true });
      updateDirtyState('已保存，重启后仍会保留。');
    } catch (e) {
      updateDirtyState('保存失败：' + e.message);
    } finally {
      saveBtn.disabled = false;
    }
  }

  $('save').addEventListener('click', () => void saveSettings());

  $('reset').addEventListener('click', () => {
    if (!initial?.defaults) return;
    fill(initial.defaults);
    updateDirtyState('已恢复默认草稿，点击「保存设置」后生效。');
  });

  $('discardChanges').addEventListener('click', () => {
    if (!savedSnapshot) return;
    fill(savedSnapshot);
    updateDirtyState('已撤销未保存的更改。');
  });

  $('previewButton').addEventListener('click', preview);

  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      void saveSettings();
    }
  });

  // Graceful image fallback (FD-04 404 safety)
  $('heroArt')?.addEventListener('error', () => {
    $('heroArt').closest('.hero-perch').hidden = true;
  });

  /* ------------------------------------------------------------------------
   * Bootstrap via Host API
   * ------------------------------------------------------------------------ */
  window.lyricSettings
    .read()
    .then(value => {
      initial = value;
      savedSnapshot = structuredClone(value.settings);
      renderConnection(value.connection, value.track);
      fill(value.settings, { instant: true });
      requestAnimationFrame(() => {
        indicators.nav.sync(true);
        indicators.previewState.sync(true);
        indicators.colorMode.sync(true);
        indicators.lyricLanguage.sync(true);
      });
      void loadFonts();
    })
    .catch(e => {
      renderConnection(null, null);
      updateDirtyState(e.message);
    });

  window.addEventListener(
    'pagehide',
    () => {
      for (const ind of Object.values(indicators)) ind.destroy();
    },
    { once: true }
  );
})();
