'use strict';
/**
 * MindHerbs AI Studio: browser image editor.
 *
 * Model: `state.base` is the committed pixel canvas (never mutated after it is created).
 * Sliders and the backdrop are non-destructive and rendered on top of it.
 * Destructive steps (crop, rotate, AI results) create a new base canvas.
 */
(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  /* ------------------------------------------------------------------ config */
  const MAX_LOAD_SIDE = 4096;          // larger images are scaled down on open
  const API_MAX_SIDE = 1536;           // longest side sent to AI providers
  const UPSCALE_MAX_PIXELS = 400000;   // keeps the 4x result under Vercel's response limit
  const HISTORY_LIMIT = 15;
  const WORK_MIN = 480;
  const WORK_MAX = 2400;
  const MAX_RESIZE_PIXELS = 36e6;

  const SLIDERS = [
    { key: 'exposure', label: 'Exposure', min: -100, max: 100, group: 'Light' },
    { key: 'contrast', label: 'Contrast', min: -100, max: 100, group: 'Light' },
    { key: 'highlights', label: 'Highlights', min: -100, max: 100, group: 'Light' },
    { key: 'shadows', label: 'Shadows', min: -100, max: 100, group: 'Light' },
    { key: 'warmth', label: 'Warmth', min: -100, max: 100, group: 'Color' },
    { key: 'tint', label: 'Tint', min: -100, max: 100, group: 'Color' },
    { key: 'saturation', label: 'Saturation', min: -100, max: 100, group: 'Color' },
    { key: 'mono', label: 'Black and white', min: 0, max: 100, group: 'Color' },
    { key: 'fade', label: 'Fade', min: 0, max: 100, group: 'Finish' },
    { key: 'sharpen', label: 'Sharpen', min: 0, max: 100, group: 'Finish' },
    { key: 'vignette', label: 'Vignette', min: 0, max: 100, group: 'Finish' },
  ];
  const DEFAULT_ADJ = Object.fromEntries(SLIDERS.map((s) => [s.key, 0]));

  const FILTERS = [
    { id: 'none', name: 'Original', values: {} },
    { id: 'sage', name: 'Sage', values: { exposure: 4, contrast: 8, saturation: -14, warmth: -6, tint: -14, fade: 22, shadows: 12, vignette: 14 } },
    { id: 'golden', name: 'Golden hour', values: { exposure: 8, contrast: 10, saturation: 12, warmth: 38, highlights: -10, fade: 6, vignette: 20 } },
    { id: 'stage', name: 'Stage lights', values: { contrast: 28, saturation: 30, shadows: -15, highlights: -8, warmth: -8, sharpen: 25, vignette: 45 } },
    { id: 'noir', name: 'Noir', values: { mono: 100, contrast: 35, sharpen: 20, vignette: 35 } },
    { id: 'matte', name: 'Matte', values: { contrast: -12, saturation: -15, shadows: 15, fade: 45 } },
    { id: 'night', name: 'Cool night', values: { exposure: -6, contrast: 14, saturation: 8, warmth: -32, tint: 6, vignette: 30 } },
    { id: 'vivid', name: 'Vivid', values: { contrast: 18, saturation: 45, highlights: -6, sharpen: 20 } },
    // iPhone-camera style: bright, punchy color, lifted shadows, crisp detail
    { id: 'iphone-vivid', name: 'iPhone Vivid', values: { exposure: 6, contrast: 22, highlights: -10, shadows: 14, saturation: 38, warmth: 3, sharpen: 18 } },
    { id: 'iphone-vivid-warm', name: 'Vivid warm', values: { exposure: 6, contrast: 20, highlights: -10, shadows: 14, saturation: 34, warmth: 20, tint: -3, sharpen: 18 } },
    { id: 'iphone-vivid-cool', name: 'Vivid cool', values: { exposure: 6, contrast: 20, highlights: -10, shadows: 14, saturation: 34, warmth: -18, tint: 3, sharpen: 18 } },
    { id: 'film', name: 'Film', values: { contrast: 12, saturation: -8, warmth: 14, tint: -4, fade: 28, vignette: 18 } },
  ];

  const SWATCHES = ['#2b1630', '#1d2a22', '#3d6a49', '#c7d6b8', '#e6a21f', '#f4f6ef', '#a93a2b', '#5b2d7a', '#2f4858', '#ffffff', '#000000', '#d9b8a0'];
  const GRADIENTS = [
    { id: 'curtain', a: '#4b2a57', b: '#1b0d20' },
    { id: 'meadow', a: '#c7d6b8', b: '#3d6a49' },
    { id: 'turmeric', a: '#f5dfae', b: '#e6a21f' },
    { id: 'dusk', a: '#f0b27a', b: '#5b2d7a' },
    { id: 'mist', a: '#f4f6ef', b: '#b7c4aa' },
    { id: 'ink', a: '#2f4858', b: '#0e1a14' },
  ];

  const ASPECTS = { free: null, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16, '16:9': 16 / 9, '3:2': 3 / 2 };

  /* ------------------------------------------------------------------- state */
  const state = {
    base: null,
    original: null,
    adj: { ...DEFAULT_ADJ },
    filter: 'none',
    backdrop: { mode: 'none', color: '#2b1630', gradient: 'curtain' },
    stack: [],
    index: -1,
    zoom: 1,
    work: null,
    workBase: null,
    workSide: 0,
    busy: false,
    config: null,
    accessCode: '',
    fileName: 'mindherbs-edit',
    tab: 'ai',
    crop: null,   // { x, y, w, h, aspect } in 0..1 image fractions
  };

  const el = {
    stageArea: $('#stageArea'), empty: $('#emptyState'), wrap: $('#canvasWrap'), stage: $('#stage'),
    statusbar: $('#statusbar'), statusInfo: $('#statusInfo'), zoomLabel: $('#zoomLabel'),
    undo: $('#btnUndo'), redo: $('#btnRedo'), compare: $('#btnCompare'), exportBtn: $('#btnExport'),
    file: $('#fileInput'), busy: $('#busy'), busyText: $('#busyText'), toasts: $('#toasts'),
    cropBox: $('#cropBox'), cropInfo: $('#cropInfo'), cropActions: $('#cropActions'),
  };

  const stageCtx = el.stage.getContext('2d');
  const tmpA = document.createElement('canvas');
  const tmpB = document.createElement('canvas');

  /* ------------------------------------------------------------------- utils */
  function toast(message, type = 'info') {
    const node = document.createElement('div');
    node.className = `toast${type === 'error' ? ' error' : ''}`;
    node.textContent = message;
    el.toasts.appendChild(node);
    setTimeout(() => node.remove(), type === 'error' ? 6500 : 3200);
  }

  function newCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  function cloneCanvas(src) {
    const c = newCanvas(src.width, src.height);
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  function scaledCopy(src, w, h) {
    const c = newCanvas(w, h);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c;
  }

  function requireImage() {
    if (!state.base) {
      toast('Open an image first.', 'error');
      return false;
    }
    return true;
  }

  function isNeutral(adj) {
    return SLIDERS.every((s) => !adj[s.key]);
  }

  /* ----------------------------------------------------- pixel pipeline (CPU) */
  function applyAdjustments(src, adj, dest) {
    const w = src.width;
    const h = src.height;
    dest.width = w;
    dest.height = h;
    const ctx = dest.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0);
    if (isNeutral(adj)) return dest;

    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;

    const exposure = Math.pow(2, adj.exposure / 100);
    const cf = adj.contrast >= 0 ? 1 + adj.contrast / 100 : 1 + (adj.contrast / 100) * 0.9;
    const sh = adj.shadows / 100;
    const hl = adj.highlights / 100;
    const warm = (adj.warmth / 100) * 28;
    const tint = (adj.tint / 100) * 18;
    const sat = 1 + adj.saturation / 100;
    const mono = adj.mono / 100;
    const fade = adj.fade / 100;
    const vig = adj.vignette / 100;
    const cx = w / 2;
    const cy = h / 2;
    const maxD = Math.hypot(cx, cy);

    for (let y = 0, i = 0; y < h; y++) {
      for (let x = 0; x < w; x++, i += 4) {
        let r = d[i] * exposure;
        let g = d[i + 1] * exposure;
        let b = d[i + 2] * exposure;

        r = (r - 128) * cf + 128;
        g = (g - 128) * cf + 128;
        b = (b - 128) * cf + 128;

        if (sh || hl) {
          let lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
          lum = lum < 0 ? 0 : lum > 1 ? 1 : lum;
          const add = (1 - lum) * (1 - lum) * sh * 70 + lum * lum * hl * 70;
          r += add; g += add; b += add;
        }

        r += warm; b -= warm; g -= tint;

        if (sat !== 1) {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r = l + (r - l) * sat;
          g = l + (g - l) * sat;
          b = l + (b - l) * sat;
        }

        if (mono) {
          const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          r += (l - r) * mono; g += (l - g) * mono; b += (l - b) * mono;
        }

        if (fade) {
          const k = 1 - fade * 0.2;
          const lift = fade * 28;
          r = r * k + lift; g = g * k + lift; b = b * k + lift;
        }

        if (vig) {
          const t = Math.hypot(x - cx, y - cy) / maxD;
          const s = t <= 0.35 ? 0 : t >= 1 ? 1 : (t - 0.35) / 0.65;
          const m = 1 - vig * 0.7 * s * s * (3 - 2 * s);
          r *= m; g *= m; b *= m;
        }

        d[i] = r; d[i + 1] = g; d[i + 2] = b; // Uint8ClampedArray clamps for us
      }
    }

    if (adj.sharpen) sharpen(d, w, h, (adj.sharpen / 100) * 0.9);
    ctx.putImageData(img, 0, 0);
    return dest;
  }

  function sharpen(d, w, h, a) {
    const src = new Uint8ClampedArray(d);
    const row = w * 4;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * row + x * 4;
        for (let c = 0; c < 3; c++) {
          const k = i + c;
          d[k] = src[k] * (1 + 4 * a) - a * (src[k - 4] + src[k + 4] + src[k - row] + src[k + row]);
        }
      }
    }
  }

  function paintBackdrop(ctx, w, h, backdrop) {
    if (backdrop.mode === 'color') {
      ctx.fillStyle = backdrop.color;
      ctx.fillRect(0, 0, w, h);
    } else if (backdrop.mode === 'gradient') {
      const g = GRADIENTS.find((x) => x.id === backdrop.gradient) || GRADIENTS[0];
      const grad = ctx.createLinearGradient(0, 0, w * 0.4, h);
      grad.addColorStop(0, g.a);
      grad.addColorStop(1, g.b);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }
  }

  /** Adjusts src and lays it over the backdrop. Returns a canvas (dest or a temp). */
  function renderComposite(src, adj, backdrop, dest, scratch) {
    applyAdjustments(src, adj, dest);
    if (backdrop.mode === 'none') return dest;
    scratch.width = dest.width;
    scratch.height = dest.height;
    const ctx = scratch.getContext('2d');
    paintBackdrop(ctx, scratch.width, scratch.height, backdrop);
    ctx.drawImage(dest, 0, 0);
    return scratch;
  }

  /* --------------------------------------------------------- working preview */
  function displaySize() {
    const box = el.stageArea.getBoundingClientRect();
    const pad = window.innerWidth <= 900 ? 28 : 56;
    const availW = Math.max(120, box.width - pad);
    const availH = Math.max(120, box.height - pad);
    const fit = Math.min(availW / state.base.width, availH / state.base.height);
    const scale = fit * state.zoom;
    return { fit, scale, w: state.base.width * scale, h: state.base.height * scale };
  }

  function ensureWork(display) {
    const longSide = Math.max(state.base.width, state.base.height);
    const target = clamp(Math.round(Math.max(display.w, display.h) * (window.devicePixelRatio || 1)), WORK_MIN, WORK_MAX);
    const want = Math.min(longSide, target);
    const stale =
      !state.work || state.workBase !== state.base || state.workSide < want * 0.9 || state.workSide > want * 1.4;
    if (!stale) return;
    state.workBase = state.base;
    if (want >= longSide) {
      state.work = state.base;
      state.workSide = longSide;
    } else {
      const k = want / longSide;
      state.work = scaledCopy(state.base, state.base.width * k, state.base.height * k);
      state.workSide = want;
    }
  }

  let rafId = 0;
  function scheduleRender() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      renderPreview();
    });
  }

  function renderPreview() {
    if (!state.base) return;
    const display = displaySize();
    ensureWork(display);
    const out = renderComposite(state.work, state.adj, state.backdrop, tmpA, tmpB);
    el.stage.width = out.width;
    el.stage.height = out.height;
    stageCtx.drawImage(out, 0, 0);
    el.wrap.style.width = `${Math.round(display.w)}px`;
    el.wrap.style.height = `${Math.round(display.h)}px`;
    el.zoomLabel.textContent = `${Math.round(display.scale * 100)}%`;
  }

  /* ----------------------------------------------------------------- history */
  function snapshot() {
    return {
      base: state.base,
      adj: { ...state.adj },
      filter: state.filter,
      backdrop: { ...state.backdrop },
    };
  }

  function commit() {
    state.stack.length = state.index + 1;
    state.stack.push(snapshot());
    if (state.stack.length > HISTORY_LIMIT) state.stack.shift();
    state.index = state.stack.length - 1;
    syncHistoryButtons();
  }

  function restore(snap) {
    state.base = snap.base;
    state.adj = { ...snap.adj };
    state.filter = snap.filter;
    state.backdrop = { ...snap.backdrop };
    cancelCrop();
    afterBaseChange();
    syncControls();
    scheduleRender();
  }

  function undo() {
    if (state.index > 0) restore(state.stack[--state.index]);
    syncHistoryButtons();
  }

  function redo() {
    if (state.index < state.stack.length - 1) restore(state.stack[++state.index]);
    syncHistoryButtons();
  }

  function syncHistoryButtons() {
    el.undo.disabled = state.index <= 0;
    el.redo.disabled = state.index >= state.stack.length - 1;
  }

  function setBase(canvas, label) {
    state.base = canvas;
    afterBaseChange();
    commit(label);
    syncControls();
    scheduleRender();
  }

  function afterBaseChange() {
    state.work = null;
    scheduleThumbs();
    const { width, height } = state.base;
    el.statusInfo.textContent = `${width} × ${height}px`;
    $('#resizeW').value = width;
    $('#resizeH').value = height;
    updateExportInfo();
  }

  /* ----------------------------------------------------------- loading images */
  async function loadCanvasFromBlob(blob) {
    let bmp;
    try {
      bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
    } catch (_) {
      bmp = await createImageBitmap(blob);
    }
    const k = Math.min(1, MAX_LOAD_SIDE / Math.max(bmp.width, bmp.height));
    const c = newCanvas(bmp.width * k, bmp.height * k);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return { canvas: c, scaledDown: k < 1 };
  }

  function showImage(canvas, name) {
    state.original = canvas;
    state.base = canvas;
    state.adj = { ...DEFAULT_ADJ };
    state.filter = 'none';
    state.backdrop = { ...state.backdrop, mode: 'none' };
    state.stack = [];
    state.index = -1;
    state.zoom = 1;
    state.fileName = name;
    cancelCrop();
    el.empty.hidden = true;
    el.wrap.hidden = false;
    el.statusbar.hidden = false;
    el.compare.disabled = false;
    el.exportBtn.disabled = false;
    $('#fileName').value = name;
    afterBaseChange();
    commit();
    syncControls();
    scheduleRender();
  }

  async function loadFile(file) {
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      toast('That file is not an image. Choose a PNG, JPEG or WebP.', 'error');
      return;
    }
    await withBusy('Opening image…', async () => {
      let result;
      try {
        result = await loadCanvasFromBlob(file);
      } catch (_) {
        throw new Error('This browser cannot open that image. Try a PNG or JPEG.');
      }
      const name = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[^\w\- ]+/g, '').trim().slice(0, 60) || 'image';
      showImage(result.canvas, `${name}-mindherbs`);
      if (result.scaledDown) toast(`Large image reduced to ${MAX_LOAD_SIDE}px on its longest side.`);
    });
  }

  function makeSample() {
    const w = 1600, h = 1000;
    const c = newCanvas(w, h);
    const ctx = c.getContext('2d');
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#3b2146'); sky.addColorStop(0.55, '#a8586d'); sky.addColorStop(1, '#f0b27a');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f7d98b'; ctx.beginPath(); ctx.arc(1130, 380, 130, 0, Math.PI * 2); ctx.fill();
    const hills = [['#5a6b4f', 640, 90], ['#3f5a45', 740, 70], ['#2a4233', 840, 50]];
    for (const [color, base, amp] of hills) {
      ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, h);
      for (let x = 0; x <= w; x += 20) ctx.lineTo(x, base + Math.sin(x / 190 + base) * amp);
      ctx.lineTo(w, h); ctx.closePath(); ctx.fill();
    }
    ctx.strokeStyle = '#c7d6b8'; ctx.lineWidth = 6; ctx.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = 160 + i * 150, top = 640 + (i % 3) * 40;
      ctx.beginPath(); ctx.moveTo(x, h); ctx.quadraticCurveTo(x + 20, (h + top) / 2, x + 10, top); ctx.stroke();
      ctx.fillStyle = '#c7d6b8';
      ctx.beginPath(); ctx.ellipse(x + 34, top + 14, 36, 14, -0.5, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(x - 14, top + 40, 34, 13, 0.5, 0, Math.PI * 2); ctx.fill();
    }
    return c;
  }

  /* ---------------------------------------------------------------- busy / AI */
  async function withBusy(label, fn) {
    if (state.busy) return;
    state.busy = true;
    el.busyText.textContent = label;
    el.busy.hidden = false;
    try {
      await fn();
    } catch (err) {
      console.error(err);
      if (err && err.code === 'ACCESS_DENIED') openSettings();
      toast((err && err.message) || 'Something went wrong. Try again.', 'error');
    } finally {
      state.busy = false;
      el.busy.hidden = true;
    }
  }

  async function callApi(path, payload) {
    const headers = { 'Content-Type': 'application/json' };
    if (state.accessCode) headers['x-access-code'] = state.accessCode;
    let res;
    try {
      res = await fetch(path, { method: 'POST', headers, body: JSON.stringify(payload) });
    } catch (_) {
      throw new Error('Could not reach the server. Check your connection.');
    }
    if (!res.ok) {
      let message = `The request failed (${res.status}).`;
      let code;
      try {
        const j = await res.json();
        message = j.error || message;
        code = j.code;
      } catch (_) {
        if (res.status === 413) message = 'This image is too large for the server. Try a smaller image.';
      }
      const err = new Error(message);
      err.code = code;
      throw err;
    }
    return res;
  }

  function toApiDataUrl(src, { maxSide = API_MAX_SIDE, maxPixels = Infinity, quality = 0.92 } = {}) {
    const k = Math.min(1, maxSide / Math.max(src.width, src.height), Math.sqrt(maxPixels / (src.width * src.height)));
    const c = newCanvas(src.width * k, src.height * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', quality);
  }

  async function blobToCanvas(blob) {
    const bmp = await createImageBitmap(blob);
    const c = newCanvas(bmp.width, bmp.height);
    c.getContext('2d').drawImage(bmp, 0, 0);
    if (bmp.close) bmp.close();
    return c;
  }

  function hasTransparency(canvas) {
    const probe = scaledCopy(canvas, Math.min(canvas.width, 200), Math.min(canvas.height, 200));
    const d = probe.getContext('2d').getImageData(0, 0, probe.width, probe.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
    return false;
  }

  function featureReady(feature) {
    if (!state.config) {
      toast('The AI server is not reachable. Run the project with "npm run dev" or deploy it to Vercel.', 'error');
      return false;
    }
    if (!state.config.tools[feature]) {
      const names = { removeBg: 'REMOVE_BG_API_KEY', upscale: 'STABILITY_API_KEY', replace: 'STABILITY_API_KEY', suggest: 'ANTHROPIC_API_KEY' };
      toast(`Add ${names[feature]} to your environment variables to use this tool.`, 'error');
      return false;
    }
    if (state.config.accessRequired && !state.accessCode) {
      openSettings();
      return false;
    }
    return true;
  }

  /* ------------------------------------------------------------------ AI tools */
  function autoEnhance() {
    if (!requireImage()) return;
    const probe = scaledCopy(state.base, Math.min(state.base.width, 400), Math.min(state.base.height, 400));
    const d = probe.getContext('2d').getImageData(0, 0, probe.width, probe.height).data;
    const hist = new Uint32Array(256);
    let rs = 0, gs = 0, bs = 0, satSum = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] < 20) continue;
      const r = d[i], g = d[i + 1], b = d[i + 2];
      hist[Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)]++;
      rs += r; gs += g; bs += b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      satSum += mx === 0 ? 0 : (mx - mn) / mx;
      n++;
    }
    if (!n) return;
    const pct = (p) => {
      let acc = 0;
      for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * p) return v; }
      return 255;
    };
    const median = pct(0.5), lo = pct(0.01), hi = pct(0.99);
    const spread = hi - lo;
    const meanSat = satSum / n;

    state.adj = {
      ...DEFAULT_ADJ,
      exposure: Math.round(clamp(((120 - median) / 128) * 55, -35, 45)),
      contrast: Math.round(clamp(((225 - spread) / 225) * 55, -5, 35)),
      shadows: lo > 40 ? 0 : Math.round(clamp((60 - lo) * 0.4, 0, 22)),
      highlights: hi > 250 ? -12 : 0,
      saturation: Math.round(clamp((0.38 - meanSat) * 90, -8, 28)),
      warmth: Math.round(clamp(((bs - rs) / n / 255) * 60, -25, 25)),
      sharpen: 22,
    };
    state.filter = 'none';
    syncControls();
    scheduleRender();
    commit();
    toast('Photo enhanced. Fine-tune it in Adjust.');
  }

  async function smartSuggest() {
    if (!requireImage() || !featureReady('suggest')) return;
    await withBusy('Claude is looking at your photo…', async () => {
      const image = toApiDataUrl(state.base, { maxSide: 800, quality: 0.85 });
      const res = await callApi('/api/suggest', { image });
      const data = await res.json();
      state.adj = { ...DEFAULT_ADJ };
      for (const s of SLIDERS) {
        const v = Number(data.adjustments && data.adjustments[s.key]);
        if (Number.isFinite(v)) state.adj[s.key] = clamp(Math.round(v), s.min, s.max);
      }
      state.filter = 'none';
      const note = $('#suggestNote');
      note.textContent = data.summary || 'Edits applied.';
      note.hidden = false;
      syncControls();
      scheduleRender();
      commit();
    });
  }

  async function removeBackground() {
    if (!requireImage() || !featureReady('removeBg')) return;
    await withBusy('Removing the background…', async () => {
      const image = toApiDataUrl(state.base);
      const res = await callApi('/api/remove-bg', { image });
      const maskSmall = await blobToCanvas(await res.blob());

      const { width, height } = state.base;
      const mask = scaledCopy(maskSmall, width, height);
      const m = mask.getContext('2d').getImageData(0, 0, width, height).data;
      let minAlpha = 255;
      for (let i = 3; i < m.length; i += 4) if (m[i] < minAlpha) minAlpha = m[i];
      const useAlpha = minAlpha < 250; // otherwise the mask is a grayscale picture

      const out = cloneCanvas(state.base);
      const octx = out.getContext('2d');
      const img = octx.getImageData(0, 0, width, height);
      const od = img.data;
      for (let i = 0; i < od.length; i += 4) {
        const a = useAlpha ? m[i + 3] : m[i];
        od[i + 3] = Math.round((od[i + 3] * a) / 255);
      }
      octx.putImageData(img, 0, 0);
      setBase(out, 'Remove background');
      toast('Background removed. Pick a new one in Backdrop.');
    });
  }

  async function upscale() {
    if (!requireImage() || !featureReady('upscale')) return;
    if (hasTransparency(state.base) && !confirm('Upscaling fills transparent areas with white. Continue?')) return;
    await withBusy('Upscaling to 4×…', async () => {
      const image = toApiDataUrl(state.base, { maxPixels: UPSCALE_MAX_PIXELS, quality: 0.95 });
      const res = await callApi('/api/upscale', { image });
      setBase(await blobToCanvas(await res.blob()), 'Upscale');
      toast('Upscaled 4×.');
    });
  }

  async function changeObject() {
    if (!requireImage() || !featureReady('replace')) return;
    const target = $('#replaceTarget').value.trim();
    const prompt = $('#replacePrompt').value.trim();
    if (!target || !prompt) {
      toast('Fill in both "What to change" and "Change it to".', 'error');
      return;
    }
    if (hasTransparency(state.base) && !confirm('This edit fills transparent areas with white. Continue?')) return;
    await withBusy('Applying your change…', async () => {
      const image = toApiDataUrl(state.base);
      const res = await callApi('/api/replace', { image, mode: $('#replaceMode').value, target, prompt });
      setBase(await blobToCanvas(await res.blob()), 'Change object');
      toast('Change applied.');
    });
  }

  /* ------------------------------------------------------------- transforms */
  function rotate(dir) {
    if (!requireImage()) return;
    const { width: w, height: h } = state.base;
    const c = newCanvas(h, w);
    const ctx = c.getContext('2d');
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((dir * Math.PI) / 2);
    ctx.drawImage(state.base, -w / 2, -h / 2);
    setBase(c, 'Rotate');
  }

  function flip(horizontal) {
    if (!requireImage()) return;
    const { width: w, height: h } = state.base;
    const c = newCanvas(w, h);
    const ctx = c.getContext('2d');
    if (horizontal) { ctx.translate(w, 0); ctx.scale(-1, 1); } else { ctx.translate(0, h); ctx.scale(1, -1); }
    ctx.drawImage(state.base, 0, 0);
    setBase(c, 'Flip');
  }

  function resizeImage() {
    if (!requireImage()) return;
    const w = Math.round(Number($('#resizeW').value));
    const h = Math.round(Number($('#resizeH').value));
    if (!(w >= 1 && h >= 1) || w > 8000 || h > 8000) {
      toast('Enter a width and height between 1 and 8000 pixels.', 'error');
      return;
    }
    if (w * h > MAX_RESIZE_PIXELS) {
      toast('That size is too large for the browser. Try a smaller one.', 'error');
      return;
    }
    setBase(scaledCopy(state.base, w, h), 'Resize');
  }

  /* -------------------------------------------------------------------- crop */
  const MIN_CROP = 0.05;

  function startCrop(aspectKey) {
    if (!requireImage()) return;
    const aspect = ASPECTS[aspectKey];
    const W = state.base.width, H = state.base.height;
    let w = 1, h = 1;
    if (aspect) {
      if (W / H > aspect) { h = 1; w = (aspect * H) / W; } else { w = 1; h = W / (aspect * H); }
    }
    state.crop = { x: (1 - w) / 2, y: (1 - h) / 2, w, h, aspect, key: aspectKey };
    $$('#aspectChips .chip-btn').forEach((b) => b.classList.toggle('is-active', b.dataset.aspect === aspectKey));
    el.cropActions.hidden = false;
    drawCrop();
  }

  function cancelCrop() {
    state.crop = null;
    el.cropBox.hidden = true;
    el.cropActions.hidden = true;
    $$('#aspectChips .chip-btn').forEach((b) => b.classList.remove('is-active'));
  }

  function drawCrop() {
    const c = state.crop;
    if (!c) return;
    el.cropBox.hidden = false;
    Object.assign(el.cropBox.style, {
      left: `${c.x * 100}%`, top: `${c.y * 100}%`, width: `${c.w * 100}%`, height: `${c.h * 100}%`,
    });
    el.cropInfo.textContent = `${Math.round(c.w * state.base.width)} × ${Math.round(c.h * state.base.height)}`;
  }

  function applyCrop() {
    const c = state.crop;
    if (!c) return;
    const W = state.base.width, H = state.base.height;
    const sx = Math.round(c.x * W), sy = Math.round(c.y * H);
    const sw = Math.max(1, Math.min(W - sx, Math.round(c.w * W)));
    const sh = Math.max(1, Math.min(H - sy, Math.round(c.h * H)));
    const out = newCanvas(sw, sh);
    out.getContext('2d').drawImage(state.base, sx, sy, sw, sh, 0, 0, sw, sh);
    cancelCrop();
    setBase(out, 'Crop');
  }

  function setupCropDragging() {
    let drag = null;
    const toFrac = (e) => {
      const r = el.wrap.getBoundingClientRect();
      return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1) };
    };

    el.cropBox.addEventListener('pointerdown', (e) => {
      if (!state.crop) return;
      e.preventDefault();
      el.cropBox.setPointerCapture(e.pointerId);
      const handle = e.target.dataset ? e.target.dataset.h : undefined;
      drag = { handle: handle || null, start: toFrac(e), rect: { ...state.crop } };
    });

    el.cropBox.addEventListener('pointermove', (e) => {
      if (!drag || !state.crop) return;
      const p = toFrac(e);
      const c = state.crop;
      if (!drag.handle) {
        c.x = clamp(drag.rect.x + (p.x - drag.start.x), 0, 1 - c.w);
        c.y = clamp(drag.rect.y + (p.y - drag.start.y), 0, 1 - c.h);
      } else {
        const west = drag.handle.includes('w');
        const north = drag.handle.includes('n');
        const fx = west ? drag.rect.x + drag.rect.w : drag.rect.x;
        const fy = north ? drag.rect.y + drag.rect.h : drag.rect.y;
        const maxW = west ? fx : 1 - fx;
        const maxH = north ? fy : 1 - fy;
        let w = clamp((west ? fx - p.x : p.x - fx), MIN_CROP, maxW);
        let h = clamp((north ? fy - p.y : p.y - fy), MIN_CROP, maxH);
        if (c.aspect) {
          const k = state.base.width / (state.base.height * c.aspect); // h = w * k
          h = w * k;
          if (h > maxH) { h = maxH; w = h / k; }
        }
        c.w = w; c.h = h;
        c.x = west ? fx - w : fx;
        c.y = north ? fy - h : fy;
      }
      drawCrop();
    });

    const end = () => { drag = null; };
    el.cropBox.addEventListener('pointerup', end);
    el.cropBox.addEventListener('pointercancel', end);
  }

  /* ------------------------------------------------------------- UI building */
  function buildSliders() {
    const host = $('#sliders');
    let group = '';
    for (const s of SLIDERS) {
      if (s.group !== group) {
        group = s.group;
        const h = document.createElement('h3');
        h.className = 'group';
        h.textContent = group;
        host.appendChild(h);
      }
      const row = document.createElement('div');
      row.className = 'slider-row';
      row.innerHTML = `<label for="s-${s.key}"><span>${s.label}</span><output id="o-${s.key}">0</output></label>
        <input id="s-${s.key}" type="range" min="${s.min}" max="${s.max}" value="0" step="1" data-key="${s.key}">`;
      host.appendChild(row);
      const input = $('input', row);
      input.addEventListener('input', () => {
        state.adj[s.key] = Number(input.value);
        state.filter = 'none';
        $(`#o-${s.key}`).textContent = input.value;
        markFilter();
        scheduleRender();
        scheduleThumbs();
      });
      input.addEventListener('change', commit);
      input.addEventListener('dblclick', () => {
        input.value = 0;
        state.adj[s.key] = 0;
        $(`#o-${s.key}`).textContent = '0';
        scheduleRender();
        commit();
      });
    }
  }

  function buildFilters() {
    const grid = $('#filterGrid');
    for (const f of FILTERS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-card';
      btn.dataset.filter = f.id;
      btn.innerHTML = '<canvas width="96" height="96"></canvas><span></span>';
      $('span', btn).textContent = f.name;
      btn.addEventListener('click', () => {
        if (!requireImage()) return;
        state.adj = { ...DEFAULT_ADJ, ...f.values };
        state.filter = f.id;
        syncControls();
        scheduleRender();
        commit();
      });
      grid.appendChild(btn);
    }
  }

  let thumbTimer = 0;
  function scheduleThumbs() {
    clearTimeout(thumbTimer);
    thumbTimer = setTimeout(drawThumbs, 180);
  }

  function drawThumbs() {
    if (!state.base) return;
    const side = 96;
    const k = Math.max(side / state.base.width, side / state.base.height);
    const small = scaledCopy(state.base, state.base.width * k, state.base.height * k);
    const sx = Math.round((small.width - side) / 2), sy = Math.round((small.height - side) / 2);
    const crop = newCanvas(side, side);
    crop.getContext('2d').drawImage(small, sx, sy, side, side, 0, 0, side, side);
    const scratch = newCanvas(side, side);
    for (const btn of $$('.filter-card')) {
      const f = FILTERS.find((x) => x.id === btn.dataset.filter);
      applyAdjustments(crop, { ...DEFAULT_ADJ, ...f.values }, scratch);
      const ctx = $('canvas', btn).getContext('2d');
      ctx.clearRect(0, 0, side, side);
      ctx.drawImage(scratch, 0, 0);
    }
  }

  function markFilter() {
    $$('.filter-card').forEach((b) => b.classList.toggle('is-active', b.dataset.filter === state.filter && state.filter !== 'none'));
  }

  function buildBackdrop() {
    const sw = $('#swatches');
    for (const color of SWATCHES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'swatch';
      b.style.background = color;
      b.dataset.color = color;
      b.setAttribute('aria-label', `Backdrop color ${color}`);
      b.addEventListener('click', () => setBackdrop({ mode: 'color', color }));
      sw.appendChild(b);
    }
    const gr = $('#gradientGrid');
    for (const g of GRADIENTS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'gradient';
      b.style.background = `linear-gradient(160deg, ${g.a}, ${g.b})`;
      b.dataset.gradient = g.id;
      b.setAttribute('aria-label', `Gradient ${g.id}`);
      b.addEventListener('click', () => setBackdrop({ mode: 'gradient', gradient: g.id }));
      gr.appendChild(b);
    }
    $$('#backdropMode button').forEach((b) =>
      b.addEventListener('click', () => setBackdrop({ mode: b.dataset.backdrop })));
    $('#bgColor').addEventListener('input', (e) => {
      state.backdrop = { ...state.backdrop, mode: 'color', color: e.target.value };
      syncBackdropUI();
      scheduleRender();
    });
    $('#bgColor').addEventListener('change', () => { if (state.base) commit(); });
  }

  function setBackdrop(patch) {
    if (!requireImage()) return;
    state.backdrop = { ...state.backdrop, ...patch };
    syncBackdropUI();
    scheduleRender();
    commit();
  }

  function syncBackdropUI() {
    const b = state.backdrop;
    $$('#backdropMode button').forEach((x) => x.classList.toggle('is-active', x.dataset.backdrop === b.mode));
    $('#bdColor').hidden = b.mode !== 'color';
    $('#bdGradient').hidden = b.mode !== 'gradient';
    $$('.swatch').forEach((x) => x.classList.toggle('is-active', b.mode === 'color' && x.dataset.color.toLowerCase() === b.color.toLowerCase()));
    $$('.gradient').forEach((x) => x.classList.toggle('is-active', b.mode === 'gradient' && x.dataset.gradient === b.gradient));
    $('#bgColor').value = b.color;
  }

  function syncControls() {
    for (const s of SLIDERS) {
      $(`#s-${s.key}`).value = state.adj[s.key];
      $(`#o-${s.key}`).textContent = state.adj[s.key];
    }
    markFilter();
    syncBackdropUI();
  }

  /* -------------------------------------------------------------- tabs, zoom */
  function selectTab(tab) {
    state.tab = tab;
    $$('.rail-btn').forEach((b) => {
      const on = b.dataset.tab === tab;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    });
    $$('#panel [data-panel]').forEach((p) => { p.hidden = p.dataset.panel !== tab; });
    $('#panel').scrollTop = 0;
    if (tab !== 'transform') cancelCrop();
    if (tab === 'export') updateExportInfo();
  }

  function setZoom(z) {
    state.zoom = clamp(z, 0.25, 6);
    scheduleRender();
  }

  /* ------------------------------------------------------------------ export */
  function exportDims() {
    if (!state.base) return null;
    const k = Number($('#scaleSel').value) / 100;
    return { w: Math.max(1, Math.round(state.base.width * k)), h: Math.max(1, Math.round(state.base.height * k)) };
  }

  function updateExportInfo() {
    const d = exportDims();
    const fmt = $('input[name="fmt"]:checked').value;
    $('#qualityRow').hidden = fmt === 'png';
    $('#exportInfo').textContent = d
      ? `${d.w} × ${d.h}px${fmt === 'jpg' ? '. JPEG has no transparency, so empty areas become white unless you chose a backdrop.' : ''}`
      : 'Open an image to export it.';
  }

  async function download() {
    if (!requireImage()) return;
    await withBusy('Preparing your image…', async () => {
      await new Promise((r) => setTimeout(r, 30)); // let the overlay paint before the heavy work
      const fmt = $('input[name="fmt"]:checked').value;
      const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[fmt];
      const full = newCanvas(state.base.width, state.base.height);
      const scratch = newCanvas(1, 1);
      let out = renderComposite(state.base, state.adj, state.backdrop, full, scratch);

      const d = exportDims();
      if (d.w !== out.width) out = scaledCopy(out, d.w, d.h);

      if (fmt === 'jpg') {
        const flat = newCanvas(out.width, out.height);
        const ctx = flat.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, flat.width, flat.height);
        ctx.drawImage(out, 0, 0);
        out = flat;
      }

      const blob = await new Promise((resolve) => out.toBlob(resolve, mime, Number($('#quality').value) / 100));
      if (!blob) throw new Error('This browser could not create that file. Try PNG.');

      const name = ($('#fileName').value || 'mindherbs-edit').replace(/[^\w\- ]+/g, '').trim() || 'mindherbs-edit';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('Image saved.');
    });
  }

  /* ---------------------------------------------------------------- settings */
  const dialog = $('#settings');
  function openSettings() {
    $('#accessCode').value = state.accessCode;
    if (!dialog.open) dialog.showModal();
  }

  function applyConfig() {
    const labels = {
      removeBg: 'REMOVE_BG_API_KEY',
      upscale: 'STABILITY_API_KEY',
      replace: 'STABILITY_API_KEY',
      suggest: 'ANTHROPIC_API_KEY',
    };
    $$('[data-feature]').forEach((card) => {
      const f = card.dataset.feature;
      const line = $(`[data-status-for="${f}"]`, card);
      let msg = '';
      if (!state.config) msg = 'The AI server is not running.';
      else if (!state.config.tools[f]) msg = `Needs ${labels[f]}.`;
      card.classList.toggle('is-off', Boolean(msg));
      line.textContent = msg;
    });
    if (state.config && state.config.accessRequired && !state.accessCode) $('#btnSettings').classList.add('primary');
    else $('#btnSettings').classList.remove('primary');
  }

  async function loadConfig() {
    try {
      const res = await fetch('/api/config', { cache: 'no-store' });
      if (!res.ok) throw new Error();
      state.config = await res.json();
    } catch (_) {
      state.config = null;
    }
    applyConfig();
  }

  /* -------------------------------------------------------------- wire it up */
  function init() {
    try { state.accessCode = localStorage.getItem('mh-access') || ''; } catch (_) {}

    buildSliders();
    buildFilters();
    buildBackdrop();
    syncControls();
    selectTab('ai');
    setupCropDragging();
    updateExportInfo();
    loadConfig();

    $('#btnOpen').setAttribute('aria-label', 'Open image');
    for (const id of ['btnOpen', 'btnEmptyOpen']) $(`#${id}`).addEventListener('click', () => el.file.click());
    el.file.addEventListener('change', () => { loadFile(el.file.files[0]); el.file.value = ''; });
    $('#btnSample').addEventListener('click', () => showImage(makeSample(), 'sample-mindherbs'));

    $$('.rail-btn').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
    $('#btnExport').addEventListener('click', () => selectTab('export'));
    el.undo.addEventListener('click', undo);
    el.redo.addEventListener('click', redo);
    $('#btnSettings').addEventListener('click', openSettings);

    // Hold to compare with the original
    const showOriginal = (on) => {
      if (!state.base) return;
      el.compare.classList.toggle('is-held', on);
      if (on) {
        el.stage.width = state.original.width;
        el.stage.height = state.original.height;
        stageCtx.drawImage(state.original, 0, 0);
      } else {
        scheduleRender();
      }
    };
    el.compare.addEventListener('pointerdown', (e) => { e.preventDefault(); showOriginal(true); });
    for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) el.compare.addEventListener(ev, () => showOriginal(false));
    el.compare.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); showOriginal(true); } });
    el.compare.addEventListener('keyup', () => showOriginal(false));

    // AI tools
    $('#aiEnhance').addEventListener('click', autoEnhance);
    $('#aiSuggest').addEventListener('click', smartSuggest);
    $('#aiRemoveBg').addEventListener('click', removeBackground);
    $('#aiUpscale').addEventListener('click', upscale);
    $('#aiReplace').addEventListener('click', changeObject);
    $('#replaceMode').addEventListener('change', (e) => {
      const recolor = e.target.value === 'recolor';
      $('#replaceTarget').placeholder = recolor ? 'the jacket' : 'the guitar';
      $('#replacePrompt').placeholder = recolor ? 'a deep red jacket' : 'a red electric guitar';
    });

    // Adjust / transform
    $('#resetAdjust').addEventListener('click', () => {
      if (!requireImage()) return;
      state.adj = { ...DEFAULT_ADJ };
      state.filter = 'none';
      syncControls(); scheduleRender(); commit();
    });
    $('#btnRotL').addEventListener('click', () => rotate(-1));
    $('#btnRotR').addEventListener('click', () => rotate(1));
    $('#btnFlipH').addEventListener('click', () => flip(true));
    $('#btnFlipV').addEventListener('click', () => flip(false));
    $$('#aspectChips .chip-btn').forEach((b) => b.addEventListener('click', () => startCrop(b.dataset.aspect)));
    $('#btnCropApply').addEventListener('click', applyCrop);
    $('#btnCropCancel').addEventListener('click', cancelCrop);
    $('#btnResize').addEventListener('click', resizeImage);
    $('#resizeW').addEventListener('input', () => {
      if (state.base && $('#resizeLock').checked) $('#resizeH').value = Math.round(($('#resizeW').value * state.base.height) / state.base.width) || '';
    });
    $('#resizeH').addEventListener('input', () => {
      if (state.base && $('#resizeLock').checked) $('#resizeW').value = Math.round(($('#resizeH').value * state.base.width) / state.base.height) || '';
    });

    // Export
    $$('input[name="fmt"]').forEach((r) => r.addEventListener('change', updateExportInfo));
    $('#scaleSel').addEventListener('change', updateExportInfo);
    $('#quality').addEventListener('input', (e) => { $('#qualityVal').textContent = e.target.value; });
    $('#btnDownload').addEventListener('click', download);

    // Zoom
    $('#zoomIn').addEventListener('click', () => setZoom(state.zoom * 1.25));
    $('#zoomOut').addEventListener('click', () => setZoom(state.zoom / 1.25));
    el.zoomLabel.addEventListener('click', () => setZoom(1));
    window.addEventListener('resize', scheduleRender);

    // Settings dialog
    dialog.addEventListener('close', () => {
      if (dialog.returnValue === 'save') {
        state.accessCode = $('#accessCode').value.trim();
        try { localStorage.setItem('mh-access', state.accessCode); } catch (_) {}
        applyConfig();
        toast(state.accessCode ? 'Access code saved.' : 'Access code cleared.');
      }
      dialog.returnValue = '';
    });

    // Drag and drop, paste, shortcuts
    ['dragenter', 'dragover'].forEach((ev) => el.stageArea.addEventListener(ev, (e) => {
      e.preventDefault();
      el.stageArea.classList.add('is-dragging');
    }));
    ['dragleave', 'drop'].forEach((ev) => el.stageArea.addEventListener(ev, (e) => {
      e.preventDefault();
      el.stageArea.classList.remove('is-dragging');
    }));
    el.stageArea.addEventListener('drop', (e) => loadFile(e.dataTransfer && e.dataTransfer.files[0]));
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => e.preventDefault());

    window.addEventListener('paste', (e) => {
      const item = Array.from((e.clipboardData && e.clipboardData.items) || []).find((i) => i.type.startsWith('image/'));
      if (item) loadFile(item.getAsFile());
    });

    window.addEventListener('keydown', (e) => {
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
      else if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
      else if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); if (state.base) download(); }
    });
  }

  init();
})();
