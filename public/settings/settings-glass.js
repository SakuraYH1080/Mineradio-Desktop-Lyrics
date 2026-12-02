/* Flat-Core Narrow Bezel Liquid Glass engine (FD-01 aligned).
 * - Confines optical displacement strictly to a narrow outer bezel (4-10px).
 * - Central 75%-85% stays strictly flat (0px shift) so text/icons never warp.
 * - Zero RGB chromatic dispersion (eliminates cheap plastic/jelly fringing).
 * - Exact rounded-rectangle SDF normals rendered to cached canvas PNG maps
 *   on ResizeObserver only (never per scroll frame).
 * - Scoped strictly to designated floating chrome surfaces (no nested filters).
 */
(function () {
  'use strict';
  const page = document.querySelector('.settings-page');
  if (!page) return;

  const NS = 'http://www.w3.org/2000/svg';
  const XLINK = 'http://www.w3.org/1999/xlink';
  const reducedTransparency = window.matchMedia('(prefers-reduced-transparency: reduce)');
  const forcedColors = window.matchMedia('(forced-colors: active)');
  const supportsSvgBackdrop =
    typeof CSS !== 'undefined' &&
    CSS.supports('backdrop-filter', 'url(#mlg-probe)') &&
    typeof document.createElement('canvas').getContext === 'function';

  const defsRoot = createSvg('svg', {
    width: 0,
    height: 0,
    'aria-hidden': 'true',
    focusable: 'false',
  });
  Object.assign(defsRoot.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    overflow: 'hidden',
    pointerEvents: 'none',
  });
  const defs = createSvg('defs');
  defsRoot.appendChild(defs);
  page.appendChild(defsRoot);

  const cache = new Map();
  const surfaces = new Map();
  const dirty = new Set();
  let filterSerial = 0;
  let rafId = 0;
  let stopped = false;
  let failed = false;

  function createSvg(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    }
    return el;
  }

  function isOff() {
    return (
      failed ||
      reducedTransparency.matches ||
      forcedColors.matches ||
      page.dataset.transparency === 'off' ||
      page.dataset.transparency === 'reduce' ||
      document.documentElement.dataset.transparency === 'off' ||
      document.documentElement.dataset.transparency === 'reduce'
    );
  }

  function buildFlatCoreDisplacementDataUrl(width, height, radius, bandPx) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const img = ctx.createImageData(width, height);
    const data = img.data;
    const halfW = width * 0.5;
    const halfH = height * 0.5;
    const r = Math.max(1, Math.min(radius, halfW, halfH));
    const innerHalfW = Math.max(0, halfW - r);
    const innerHalfH = Math.max(0, halfH - r);
    const band = Math.max(3, Math.min(bandPx, Math.min(halfW, halfH) * 0.35));

    for (let y = 0; y < height; y++) {
      const py = y + 0.5 - halfH;
      const absY = Math.abs(py);
      const signY = py < 0 ? -1 : 1;

      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const px = x + 0.5 - halfW;
        const absX = Math.abs(px);
        const signX = px < 0 ? -1 : 1;

        const qx = absX - innerHalfW;
        const qy = absY - innerHalfH;

        let depth = 0;
        let nx = 0;
        let ny = 0;

        if (qx > 0 && qy > 0) {
          // Corner arc region: radial outward normal
          const dist = Math.hypot(qx, qy);
          depth = r - dist;
          if (dist > 1e-4) {
            nx = (qx / dist) * signX;
            ny = (qy / dist) * signY;
          }
        } else {
          // Flat edge region: axis-aligned outward normal
          const edgeDistX = halfW - absX;
          const edgeDistY = halfH - absY;
          if (edgeDistX < edgeDistY) {
            depth = edgeDistX;
            nx = signX;
          } else {
            depth = edgeDistY;
            ny = signY;
          }
        }

        // Strict flat core: zero displacement outside (0, band)
        if (depth > 0 && depth < band) {
          const t = depth / band;
          const weight = Math.sin(Math.PI * t) ** 2;
          data[idx] = Math.round(128 + 127 * nx * weight);
          data[idx + 1] = Math.round(128 + 127 * ny * weight);
          data[idx + 2] = 128;
          data[idx + 3] = 255;
        } else {
          data[idx] = 128;
          data[idx + 1] = 128;
          data[idx + 2] = 128;
          data[idx + 3] = 255;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
    return canvas.toDataURL('image/png');
  }

  function createFilterEntry(key, width, height, radius, bandPx, maxShiftPx) {
    const href = buildFlatCoreDisplacementDataUrl(width, height, radius, bandPx);
    if (!href) return null;

    const id = 'mlg-lens-' + ++filterSerial;
    const filter = createSvg('filter', {
      id,
      x: '0%',
      y: '0%',
      width: '100%',
      height: '100%',
      'color-interpolation-filters': 'sRGB',
    });

    const feImage = createSvg('feImage', {
      x: 0,
      y: 0,
      width,
      height,
      preserveAspectRatio: 'none',
      result: 'bevelMap',
    });
    feImage.setAttribute('href', href);
    feImage.setAttributeNS(XLINK, 'href', href);
    feImage.addEventListener('error', onFilterError, { once: true });

    const displace = createSvg('feDisplacementMap', {
      in: 'SourceGraphic',
      in2: 'bevelMap',
      scale: (maxShiftPx * 2).toFixed(2),
      xChannelSelector: 'R',
      yChannelSelector: 'G',
      result: 'refracted',
    });

    filter.appendChild(feImage);
    filter.appendChild(displace);
    defs.appendChild(filter);

    const entry = { key, id, filter, refs: 0 };
    cache.set(key, entry);
    return entry;
  }

  function releaseEntry(surface) {
    if (surface.entry) {
      surface.entry.refs--;
      surface.entry = null;
    }
  }

  function pruneCache() {
    if (cache.size <= 32) return;
    for (const [key, entry] of cache) {
      if (cache.size <= 24) break;
      if (entry.refs <= 0) {
        entry.filter.remove();
        cache.delete(key);
      }
    }
  }

  function measure(el) {
    const surface = surfaces.get(el);
    if (!surface || !el.isConnected) return;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) return;

    const width = Math.max(12, Math.round(rect.width / 2) * 2);
    const height = Math.max(12, Math.round(rect.height / 2) * 2);
    const computedRadius = parseFloat(getComputedStyle(el).borderRadius) || 18;
    const radius = Math.max(2, Math.round(Math.min(computedRadius, width * 0.5, height * 0.5)));
    const key = `${width}x${height}:${radius}:${surface.band}:${surface.shift}`;

    if (surface.entry && surface.entry.key === key) return;
    releaseEntry(surface);

    const entry =
      cache.get(key) ||
      createFilterEntry(key, width, height, radius, surface.band, surface.shift);
    if (!entry) return;

    entry.refs++;
    surface.entry = entry;
    el.style.setProperty(
      '--lens-optical-filter',
      `url("#${entry.id}") blur(var(--lens-blur, 7px)) saturate(var(--lens-sat, 180%))`
    );
    el.classList.add('lens-ready');
    pruneCache();
  }

  function flush() {
    rafId = 0;
    if (stopped || document.hidden || isOff() || !supportsSvgBackdrop) return;
    const batch = Array.from(dirty);
    dirty.clear();
    for (const el of batch) measure(el);
  }

  function schedule() {
    if (!stopped && !document.hidden && !isOff() && supportsSvgBackdrop && !rafId && dirty.size) {
      rafId = requestAnimationFrame(flush);
    }
  }

  function onFilterError() {
    failed = true;
    refresh();
  }

  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(entries => {
          for (const rec of entries) dirty.add(rec.target);
          schedule();
        })
      : null;

  function refresh() {
    if (stopped) return;
    const off = isOff();
    const useLens = !off && supportsSvgBackdrop;

    page.classList.toggle('settings-glass-reduced', off);
    page.dataset.glassState = off ? 'solid' : useLens ? 'lens' : 'frost';

    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    ro?.disconnect();

    for (const [el, surface] of surfaces) {
      if (!useLens) {
        el.style.removeProperty('--lens-optical-filter');
        el.classList.remove('lens-ready');
      } else {
        if (surface.entry) {
          el.style.setProperty(
            '--lens-optical-filter',
            `url("#${surface.entry.id}") blur(var(--lens-blur, 7px)) saturate(var(--lens-sat, 180%))`
          );
          el.classList.add('lens-ready');
        }
        dirty.add(el);
        if (!document.hidden) ro?.observe(el);
      }
    }
    schedule();
  }

  function attach() {
    for (const el of page.querySelectorAll('[data-glass="lens"]')) {
      if (surfaces.has(el)) continue;
      const band = Math.max(4, Math.min(10, Number(el.dataset.glassBand) || 6));
      const shift = Math.max(1.5, Math.min(4.5, Number(el.dataset.glassShift) || 2.8));
      surfaces.set(el, { band, shift, entry: null });
    }
    refresh();
  }

  function onVisibility() {
    if (document.hidden) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      ro?.disconnect();
    } else {
      refresh();
    }
  }

  function onResizeFallback() {
    if (ro) return;
    for (const el of surfaces.keys()) dirty.add(el);
    schedule();
  }

  reducedTransparency.addEventListener?.('change', refresh);
  forcedColors.addEventListener?.('change', refresh);

  const attrObserver = new MutationObserver(refresh);
  attrObserver.observe(page, { attributes: true, attributeFilter: ['data-transparency'] });
  attrObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-transparency'] });

  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('resize', onResizeFallback, { passive: true });

  function destroy() {
    stopped = true;
    if (rafId) cancelAnimationFrame(rafId);
    ro?.disconnect();
    attrObserver.disconnect();
    reducedTransparency.removeEventListener?.('change', refresh);
    forcedColors.removeEventListener?.('change', refresh);
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('resize', onResizeFallback);
    dirty.clear();
    for (const entry of cache.values()) entry.filter.remove();
    cache.clear();
    surfaces.clear();
  }

  window.addEventListener('pagehide', destroy, { once: true });
  window.SettingsGlass = Object.freeze({ refresh, attach, destroy });
  attach();
})();
