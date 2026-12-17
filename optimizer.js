(() => {
  'use strict';

  if (window.__BM_BOARD_OPTIMIZER_LOADED__) return;
  window.__BM_BOARD_OPTIMIZER_LOADED__ = true;

  const SETTINGS = {
    enabled: true,
    // Smooth Draw module
    smoothDrawEnabled: true,
    sendDelayMs: 450,
    smoothingLevel: 'medium', // 'off' | 'light' | 'medium' | 'strong'
    enableHighlighter: true,
    // Heavy Board Performance modules
    turboRender: true,
    smartLod: true,
    panZoomCache: true,
    dprCap: 'auto', // 'auto' | '1.5' | '1'
    reduceVisualEffects: false,
    showHudPill: true,
    showFpsInHud: false,
  };

  // =========================================================================
  // 1. Geometry & Anti-Artifact Stroke Processing
  // =========================================================================

  function dist(a, b) {
    return Math.hypot(b[0] - a[0], b[1] - a[1]);
  }

  function unitVec(a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 1e-6) return [0, 0];
    return [dx / len, dy / len];
  }

  function dot(u, v) {
    return u[0] * v[0] + u[1] * v[1];
  }

  function lerpPoint(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  function dedupePoints(pts, minDist) {
    if (pts.length <= 2) return pts.slice();
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      if (dist(out[out.length - 1], pts[i]) >= minDist) {
        out.push(pts[i]);
      }
    }
    const last = pts[pts.length - 1];
    if (dist(out[out.length - 1], last) >= minDist * 0.35 || out.length === 1) {
      out.push(last);
    } else {
      out[out.length - 1] = last;
    }
    return out;
  }

  function despikePoints(pts, maxSpikeDist) {
    if (pts.length < 4) return pts;
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const prev = out[out.length - 1];
      const curr = pts[i];
      const next = pts[i + 1];
      const d1 = dist(prev, curr);
      const d2 = dist(curr, next);
      if (d1 < maxSpikeDist || d2 < maxSpikeDist) {
        const v1 = unitVec(prev, curr);
        const v2 = unitVec(curr, next);
        if (dot(v1, v2) < -0.45) continue;
      }
      out.push(curr);
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  function smoothEMA(pts, weight) {
    if (pts.length < 3 || weight <= 0) return pts;
    const n = pts.length;
    const out = new Array(n);
    out[0] = pts[0];
    out[n - 1] = pts[n - 1];
    const wSide = weight * 0.5;
    const wCenter = 1 - weight;
    for (let i = 1; i < n - 1; i++) {
      out[i] = [
        pts[i - 1][0] * wSide + pts[i][0] * wCenter + pts[i + 1][0] * wSide,
        pts[i - 1][1] * wSide + pts[i][1] * wCenter + pts[i + 1][1] * wSide,
      ];
    }
    return out;
  }

  function chaikinSmooth(pts, iterations) {
    let cur = pts;
    for (let iter = 0; iter < iterations; iter++) {
      if (cur.length < 3) break;
      const next = [cur[0]];
      for (let i = 0; i < cur.length - 1; i++) {
        const a = cur[i];
        const b = cur[i + 1];
        next.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
        next.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
      }
      next.push(cur[cur.length - 1]);
      cur = next;
    }
    return cur;
  }

  function pointToSegDist(p, a, b) {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-9) return dist(p, a);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }

  function rdpSimplify(pts, epsilon) {
    if (pts.length <= 2) return pts;
    const keep = new Uint8Array(pts.length);
    keep[0] = 1;
    keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];

    while (stack.length > 0) {
      const [start, end] = stack.pop();
      let maxD = 0;
      let maxIdx = -1;
      for (let i = start + 1; i < end; i++) {
        const d = pointToSegDist(pts[i], pts[start], pts[end]);
        if (d > maxD) {
          maxD = d;
          maxIdx = i;
        }
      }
      if (maxD > epsilon && maxIdx !== -1) {
        keep[maxIdx] = 1;
        stack.push([start, maxIdx], [maxIdx, end]);
      }
    }

    const out = [];
    for (let i = 0; i < pts.length; i++) {
      if (keep[i]) out.push(pts[i]);
    }
    return out;
  }

  // Prevents board.mail.ru's perfect-freehand (V7t) from hitting consecutive
  // dot < 0 sharp-turn caps and twisting the stroke outline into hollow triangles.
  function guardSharpCorners(pts, bevelRadius) {
    if (pts.length < 3) return pts;
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) {
      const a = out[out.length - 1];
      const b = pts[i];
      const c = pts[i + 1];
      const d1 = dist(a, b);
      const d2 = dist(b, c);
      if (d1 < 1e-4 || d2 < 1e-4) continue;
      const cosA = dot(unitVec(a, b), unitVec(b, c));
      if (cosA < 0.25) {
        const r1 = Math.min(d1 * 0.35, bevelRadius);
        const r2 = Math.min(d2 * 0.35, bevelRadius);
        const p1 = lerpPoint(b, a, r1 / d1);
        const p2 = lerpPoint(b, c, r2 / d2);
        const mid = [
          0.25 * p1[0] + 0.5 * b[0] + 0.25 * p2[0],
          0.25 * p1[1] + 0.5 * b[1] + 0.25 * p2[1],
        ];
        if (dist(out[out.length - 1], p1) > 1e-3) out.push(p1);
        out.push(mid);
        out.push(p2);
      } else {
        out.push(b);
      }
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  function capPointCount(pts, maxPoints) {
    if (pts.length <= maxPoints) return pts;
    const cumLen = [0];
    for (let i = 1; i < pts.length; i++) {
      cumLen.push(cumLen[i - 1] + dist(pts[i - 1], pts[i]));
    }
    const totalLen = cumLen[cumLen.length - 1];
    if (totalLen < 1e-4) return [pts[0], pts[pts.length - 1]];

    const out = [pts[0]];
    const step = totalLen / (maxPoints - 1);
    let segIdx = 0;
    for (let k = 1; k < maxPoints - 1; k++) {
      const target = k * step;
      while (segIdx < cumLen.length - 2 && cumLen[segIdx + 1] < target) {
        segIdx++;
      }
      const segStart = cumLen[segIdx];
      const segEnd = cumLen[segIdx + 1];
      const t = segEnd > segStart ? (target - segStart) / (segEnd - segStart) : 0;
      out.push(lerpPoint(pts[segIdx], pts[segIdx + 1], t));
    }
    out.push(pts[pts.length - 1]);
    return out;
  }

  function processStrokePoints(rawPoints, zoom, lineWidth, smoothingLevel, isStraight) {
    if (!rawPoints || rawPoints.length === 0) return [];
    if (rawPoints.length === 1) {
      const p = rawPoints[0];
      return [
        [p[0], p[1]],
        [p[0] + 0.1, p[1] + 0.1],
      ];
    }
    if (isStraight) {
      const a = rawPoints[0];
      const b = rawPoints[rawPoints.length - 1];
      return [
        [a[0], a[1]],
        [b[0], b[1]],
      ];
    }

    const invZoom = 1 / Math.max(0.1, zoom || 1);
    let pts = dedupePoints(rawPoints, Math.max(0.4, 1.4 * invZoom));
    if (pts.length < 2) {
      const p = rawPoints[0];
      return [
        [p[0], p[1]],
        [p[0] + 0.1, p[1] + 0.1],
      ];
    }

    pts = despikePoints(pts, Math.max(1.5, 4.5 * invZoom));

    if (smoothingLevel === 'light') {
      pts = smoothEMA(pts, 0.25);
      pts = chaikinSmooth(pts, 1);
      pts = rdpSimplify(pts, Math.max(0.15, 0.3 * invZoom));
    } else if (smoothingLevel === 'medium') {
      pts = smoothEMA(pts, 0.35);
      pts = chaikinSmooth(pts, 2);
      pts = rdpSimplify(pts, Math.max(0.2, 0.4 * invZoom));
    } else if (smoothingLevel === 'strong') {
      pts = smoothEMA(pts, 0.5);
      pts = chaikinSmooth(pts, 3);
      pts = rdpSimplify(pts, Math.max(0.3, 0.65 * invZoom));
    } else {
      pts = rdpSimplify(pts, Math.max(0.1, 0.2 * invZoom));
    }

    const bevel = Math.max(lineWidth * 0.45, 2.0 * invZoom);
    pts = guardSharpCorners(pts, bevel);
    pts = guardSharpCorners(pts, bevel * 0.7);
    pts = capPointCount(pts, 360);

    return pts.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
  }

  // =========================================================================
  // 2. UI Safety & Style Helpers
  // =========================================================================

  const UI_TAG_RE =
    /(TOOLBAR|MENU|POPUP|POPOVER|DIALOG|MODAL|TOOLTIP|PICKER|PALETTE|BUTTON|HEADER|FOOTER|SIDEBAR|TOAST|SELECT|INPUT|SLIDER|DROPDOWN)/i;
  const UI_CLASS_RE =
    /(toolbar|popover|popper|modal|dialog|header|footer|sidebar|tooltip|palette|picker|toast|dropdown|overlay-ui)/i;
  const BLOCKED_TAGS = new Set([
    'BUTTON',
    'INPUT',
    'TEXTAREA',
    'SELECT',
    'OPTION',
    'A',
    'LABEL',
  ]);
  const BLOCKED_ROLES = new Set([
    'button',
    'menu',
    'menuitem',
    'dialog',
    'alertdialog',
    'toolbar',
    'listbox',
    'option',
    'slider',
    'switch',
    'tab',
    'textbox',
    'combobox',
  ]);

  function isBoardDrawingTarget(event, edgeless, surfaceCanvas) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (!path.length) return false;

    // Must be inside the visible board canvas rectangle
    if (surfaceCanvas) {
      const rect = surfaceCanvas.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      ) {
        return false;
      }
    }

    const host = edgeless.host || edgeless;
    const viewportEl = edgeless.viewportElement || null;
    if (
      !path.includes(host) &&
      !path.includes(edgeless) &&
      !(viewportEl && path.includes(viewportEl))
    ) {
      return false;
    }

    // Walk up from clicked node until the board viewport/host; reject only real UI controls
    let insidePortal = false;
    for (const node of path) {
      if (node === edgeless || node === host || node === viewportEl) break;
      if (!(node instanceof Element)) continue;

      const tag = node.tagName || '';
      if (
        tag === 'EDGELESS-BLOCK-PORTAL-CONTAINER' ||
        tag === 'AFFINE-SURFACE' ||
        tag === 'AFFINE-EDGELESS-ROOT'
      ) {
        insidePortal = true;
        continue;
      }
      if (BLOCKED_TAGS.has(tag)) return false;
      if (UI_TAG_RE.test(tag)) return false;

      const role = node.getAttribute('role');
      if (role && BLOCKED_ROLES.has(role.toLowerCase())) return false;

      if (node.getAttribute('contenteditable') === 'true') return false;
      if (node.getAttribute('data-test-id') === 'draw-tools') return false;
      if (node.classList && node.classList.contains('bm-optimizer-hud')) return false;

      // Ignore class heuristics for elements that are actual board blocks inside the portal
      if (!insidePortal) {
        const cls = typeof node.className === 'string' ? node.className : '';
        if (
          cls &&
          !cls.includes('affine-edgeless') &&
          !cls.includes('edgeless-background') &&
          !cls.includes('affine-block') &&
          UI_CLASS_RE.test(cls)
        ) {
          return false;
        }
      }
    }

    return true;
  }

  function resolveStrokeStyle(edgeless, toolType) {
    const fallbackColor =
      toolType === 'highlighter'
        ? '--affine-palette-line-purple'
        : '--affine-palette-line-blue';
    const fallbackWidth = toolType === 'highlighter' ? 16 : 4;

    let lastProps = {};
    try {
      lastProps = edgeless.service?.editSession?.getLastProps?.(toolType) || {};
    } catch {
      lastProps = {};
    }

    const rawColor = lastProps.color || fallbackColor;
    let cssColor = '#005ff9';
    try {
      const resolved = edgeless.surface?.renderer?.getVariableColor?.(rawColor);
      if (resolved && typeof resolved === 'string') {
        cssColor = resolved.trim();
      }
    } catch {
      // ignore
    }

    if (cssColor.startsWith('--')) {
      const computed = getComputedStyle(edgeless).getPropertyValue(cssColor).trim();
      if (computed) cssColor = computed;
    } else if (cssColor.startsWith('var(')) {
      const inner = cssColor.slice(4, -1).trim().split(',')[0].trim();
      const computed = getComputedStyle(edgeless).getPropertyValue(inner).trim();
      if (computed) cssColor = computed;
    }

    const lineWidth =
      typeof lastProps.lineWidth === 'number' && lastProps.lineWidth > 0
        ? lastProps.lineWidth
        : fallbackWidth;

    const alpha =
      toolType === 'highlighter'
        ? typeof lastProps.transparency === 'number'
          ? lastProps.transparency
          : 0.6
        : 1;

    return {
      rawColor,
      cssColor: cssColor || '#005ff9',
      lineWidth,
      alpha,
    };
  }

  // =========================================================================
  // 3. Heavy-Board Render Optimizer
  //    - Turbo renderByBound (fast AABB, zero per-element performance.now/save/restore)
  //    - Empty Stacking-Canvas Culling (hides offscreen layer canvases from GPU compositor)
  //    - Smart Zoom LOD (sub-pixel skip + batched fast proxy for tiny zoomed-out strokes)
  //    - Miro-style Pan/Zoom Snapshot Proxy (60-144 FPS pan/zoom on 25,000+ objects)
  //    - DPR Cap (1x / 1.5x / auto)
  // =========================================================================

  class RenderOptimizer {
    constructor() {
      this.edgeless = null;
      this.renderer = null;
      this.origResetSize = null;
      this.origRender = null;
      this.origRenderByBound = null;
      this.origRenderCall = null;

      // Learned native element renderer functions (_4[type])
      this.fnCache = new Map();
      // Cached color variable lookups (cleared on theme change / periodically)
      this.colorCache = new Map();
      this.colorCacheTs = 0;

      // Telemetry
      this.lastRenderMs = 0;
      this.lastFullRenderMs = 0;
      this.lastStats = {
        total: 0,
        visible: 0,
        drawnNative: 0,
        drawnLod: 0,
        skippedSubPx: 0,
        stackingTotal: 0,
        stackingHidden: 0,
        usingSnapshot: false,
      };

      // Pan/Zoom snapshot state
      this.snapshotDirty = true;
      this.snapMeta = null; // { x, y, zoom, w, h, dpr }
      this.mainSnapCanvas = null;
      this.mainSnapCtx = null;
      this.stackSnapCanvases = [];
      this.lastViewportKey = '';
      this.lastViewportChangeTs = 0;
      this.settleTimer = null;
      this.releaseTimer = null;
      this.forceFullRender = false;
      this.disposables = [];

      this._onVisibilityChange = () => {
        if (document.visibilityState === 'hidden') {
          this.releaseSnapshots();
        }
      };
      document.addEventListener('visibilitychange', this._onVisibilityChange);
    }

    attach(edgeless) {
      this.detach();
      const renderer = edgeless?.surface?.renderer;
      if (!renderer || typeof renderer._render !== 'function') return;

      this.edgeless = edgeless;
      this.renderer = renderer;
      this.origResetSize = renderer._resetSize;
      this.origRender = renderer._render;
      this.origRenderByBound = renderer.renderByBound;
      this.origRenderCall = renderer.renderCall;

      const opt = this;

      // Invalidate snapshot whenever board elements mutate
      try {
        const surfaceModel = edgeless.surface?.model;
        if (surfaceModel) {
          const s1 = surfaceModel.elementAdded?.on?.(() => opt.invalidateSnapshot());
          const s2 = surfaceModel.elementUpdated?.on?.(() => opt.invalidateSnapshot());
          const s3 = surfaceModel.elementRemoved?.on?.(() => opt.invalidateSnapshot());
          if (s1?.dispose) this.disposables.push(() => s1.dispose());
          if (s2?.dispose) this.disposables.push(() => s2.dispose());
          if (s3?.dispose) this.disposables.push(() => s3.dispose());
        }
      } catch {
        // ignore
      }

      // 1) Patch _resetSize for DPR Cap
      if (this.origResetSize) {
        renderer._resetSize = function patchedResetSize() {
          opt.invalidateSnapshot();
          const cap = opt.getEffectiveCap();
          const nativeDpr = window.devicePixelRatio || 1;
          const targetDpr = cap ? Math.min(nativeDpr, cap) : nativeDpr;

          const canvas = this.canvas;
          if (!canvas) return opt.origResetSize.call(this);

          this._cachedDpr = targetDpr;
          canvas.style.width = '100%';
          canvas.style.height = '100%';
          const rect = canvas.getBoundingClientRect();
          const w = Math.max(1, Math.ceil(rect.width * targetDpr));
          const h = Math.max(1, Math.ceil(rect.height * targetDpr));
          canvas.width = w;
          canvas.height = h;
          if (Array.isArray(this._stackingCanvas)) {
            for (let i = 0; i < this._stackingCanvas.length; i++) {
              const sc = this._stackingCanvas[i];
              sc.width = w;
              sc.height = h;
              sc.style.width = `${rect.width}px`;
              sc.style.height = `${rect.height}px`;
            }
          }
          this._shouldUpdate = true;
        };
      }

      // 2) Patch renderCall to learn native _4[type] renderer functions automatically
      if (this.origRenderCall) {
        renderer.renderCall = function patchedRenderCall(fn, el, ctx, mat, self, bound, useCache) {
          if (el && el.type && typeof fn === 'function' && !opt.fnCache.has(el.type)) {
            opt.fnCache.set(el.type, fn);
          }
          return opt.origRenderCall.call(this, fn, el, ctx, mat, self, bound, useCache);
        };
      }

      // 3) Patch renderByBound with Turbo AABB + Smart LOD + Zero Telemetry Overhead
      if (this.origRenderByBound) {
        renderer.renderByBound = function patchedRenderByBound(
          ctx,
          baseMatrix,
          rc,
          bound,
          elements,
          renderOverlays = false,
          useCache = true
        ) {
          if (!SETTINGS.enabled || (!SETTINGS.turboRender && !SETTINGS.smartLod)) {
            return opt.origRenderByBound.call(
              this,
              ctx,
              baseMatrix,
              rc,
              bound,
              elements,
              renderOverlays,
              useCache
            );
          }
          return opt._turboRenderByBound(
            this,
            ctx,
            baseMatrix,
            rc,
            bound,
            elements,
            renderOverlays,
            useCache
          );
        };
      }

      // 4) Patch _render with Pan/Zoom Snapshot Proxy + Empty Stacking-Canvas Culling
      renderer._render = function patchedRender() {
        const t0 = performance.now();
        if (!SETTINGS.enabled || (!SETTINGS.turboRender && !SETTINGS.panZoomCache)) {
          opt._restoreAllStackingCanvases(this);
          opt.origRender.call(this);
          const dt = performance.now() - t0;
          opt._recordRenderTime(dt, true);
          opt.lastStats.usingSnapshot = false;
          return;
        }
        try {
          opt._optimizedRender(this, t0);
        } catch (err) {
          console.error('[BM Board Optimizer] Render fallback triggered:', err);
          opt._restoreAllStackingCanvases(this);
          opt.origRender.call(this);
        }
      };

      this.applySettings();
    }

    invalidateSnapshot() {
      this.snapshotDirty = true;
    }

    _recordRenderTime(dt, isFull) {
      this.lastRenderMs =
        this.lastRenderMs === 0 ? dt : this.lastRenderMs * 0.65 + dt * 0.35;
      if (isFull) {
        this.lastFullRenderMs =
          this.lastFullRenderMs === 0 ? dt : this.lastFullRenderMs * 0.6 + dt * 0.4;
      }
    }

    _getColor(renderer, key) {
      const now = performance.now();
      if (now - this.colorCacheTs > 4000) {
        this.colorCache.clear();
        this.colorCacheTs = now;
      }
      let c = this.colorCache.get(key);
      if (c === undefined) {
        c = renderer.getVariableColor(key) || key || '#000000';
        this.colorCache.set(key, c);
      }
      return c;
    }

    _hasVisibleElement(elements, rX, rY, rMaxX, rMaxY) {
      for (let i = 0, len = elements.length; i < len; i++) {
        const g = elements[i];
        if (g.display === false) continue;
        const xywh = g.deserializedXYWH;
        if (!xywh) return true;
        if (
          xywh[0] < rMaxX &&
          xywh[0] + xywh[2] > rX &&
          xywh[1] < rMaxY &&
          xywh[1] + xywh[3] > rY
        ) {
          return true;
        }
      }
      return false;
    }

    _restoreAllStackingCanvases(renderer) {
      const stacking = renderer._stackingCanvas;
      if (!Array.isArray(stacking)) return;
      for (let i = 0; i < stacking.length; i++) {
        if (stacking[i].style.display === 'none') {
          stacking[i].style.display = '';
        }
      }
    }

    _ensureSnapCanvas(slotIndex, w, h) {
      if (slotIndex === -1) {
        if (!this.mainSnapCanvas) {
          this.mainSnapCanvas = document.createElement('canvas');
          this.mainSnapCtx = this.mainSnapCanvas.getContext('2d', { alpha: true });
        }
        if (this.mainSnapCanvas.width !== w || this.mainSnapCanvas.height !== h) {
          this.mainSnapCanvas.width = w;
          this.mainSnapCanvas.height = h;
        }
        return { canvas: this.mainSnapCanvas, ctx: this.mainSnapCtx };
      }
      while (this.stackSnapCanvases.length <= slotIndex) {
        this.stackSnapCanvases.push(null);
      }
      let entry = this.stackSnapCanvases[slotIndex];
      if (!entry) {
        const c = document.createElement('canvas');
        c.width = 1;
        c.height = 1;
        entry = {
          canvas: c,
          ctx: c.getContext('2d', { alpha: true }),
          hasContent: false,
        };
        this.stackSnapCanvases[slotIndex] = entry;
      }
      if (entry.canvas.width !== w || entry.canvas.height !== h) {
        entry.canvas.width = w;
        entry.canvas.height = h;
      }
      return entry;
    }

    _shrinkCanvas(canvas) {
      if (!canvas) return;
      if (canvas.width !== 1 || canvas.height !== 1) {
        canvas.width = 1;
        canvas.height = 1;
      }
    }

    releaseSnapshots() {
      clearTimeout(this.releaseTimer);
      this.releaseTimer = null;
      this._shrinkCanvas(this.mainSnapCanvas);
      for (let i = 0; i < this.stackSnapCanvases.length; i++) {
        const entry = this.stackSnapCanvases[i];
        if (entry) {
          this._shrinkCanvas(entry.canvas);
          entry.hasContent = false;
        }
      }
      this.snapMeta = null;
      this.snapshotDirty = true;
    }

    _scheduleSnapshotRelease() {
      clearTimeout(this.releaseTimer);
      this.releaseTimer = setTimeout(() => {
        this.releaseTimer = null;
        this.releaseSnapshots();
      }, 3500);
    }

    _captureSnapshot(renderer, bound) {
      const main = renderer.canvas;
      if (!main || main.width === 0 || main.height === 0) return;

      const mainSnap = this._ensureSnapCanvas(-1, main.width, main.height);
      mainSnap.ctx.setTransform(1, 0, 0, 1, 0, 0);
      mainSnap.ctx.clearRect(0, 0, main.width, main.height);
      mainSnap.ctx.drawImage(main, 0, 0);

      const stacking = renderer._stackingCanvas || [];
      for (let i = 0; i < stacking.length; i++) {
        const sc = stacking[i];
        // Skip hidden/empty stacking canvases completely (and free any old buffer)
        if (sc.style.display === 'none' || sc.width === 0 || sc.height === 0) {
          const existing = this.stackSnapCanvases[i];
          if (existing) {
            this._shrinkCanvas(existing.canvas);
            existing.hasContent = false;
          }
          continue;
        }
        const entry = this._ensureSnapCanvas(i, sc.width, sc.height);
        entry.ctx.setTransform(1, 0, 0, 1, 0, 0);
        entry.ctx.clearRect(0, 0, sc.width, sc.height);
        entry.ctx.drawImage(sc, 0, 0);
        entry.hasContent = true;
      }

      // Free any excess snapshot canvases if stacking layer count shrank
      for (let i = stacking.length; i < this.stackSnapCanvases.length; i++) {
        if (this.stackSnapCanvases[i]) {
          this._shrinkCanvas(this.stackSnapCanvases[i].canvas);
        }
      }
      this.stackSnapCanvases.length = stacking.length;

      this.snapMeta = {
        x: bound.x,
        y: bound.y,
        zoom: renderer.zoom,
        w: main.width,
        h: main.height,
        dpr: renderer.dpr,
      };
      this.snapshotDirty = false;
      this._scheduleSnapshotRelease();
    }

    _blitSnapshot(renderer, bound) {
      const meta = this.snapMeta;
      if (!meta || !this.mainSnapCanvas) return false;

      const zoom = renderer.zoom;
      const dpr = renderer.dpr;
      const scale = (zoom * dpr) / (meta.zoom * meta.dpr);
      const dx = (meta.x - bound.x) * zoom * dpr;
      const dy = (meta.y - bound.y) * zoom * dpr;
      const dw = meta.w * scale;
      const dh = meta.h * scale;

      const main = renderer.canvas;
      // If zoomed too far in (>2.2x) or panned far past edge (>55%), do a fresh full render
      if (
        scale > 2.2 ||
        scale < 0.42 ||
        Math.abs(dx) > main.width * 0.55 ||
        Math.abs(dy) > main.height * 0.55
      ) {
        return false;
      }

      // Blit stacking canvases
      const stacking = renderer._stackingCanvas || [];
      for (let i = 0; i < stacking.length; i++) {
        const sc = stacking[i];
        const snap = this.stackSnapCanvases[i];
        if (!snap || !snap.hasContent) {
          sc.style.display = 'none';
          continue;
        }
        sc.style.display = '';
        const sctx = sc.getContext('2d');
        sctx.save();
        sctx.setTransform(1, 0, 0, 1, 0, 0);
        sctx.globalAlpha = 1;
        sctx.clearRect(0, 0, sc.width, sc.height);
        sctx.drawImage(snap.canvas, dx, dy, dw, dh);
        sctx.restore();
      }

      // Blit main canvas
      const ctx = renderer.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, main.width, main.height);
      ctx.drawImage(this.mainSnapCanvas, dx, dy, dw, dh);
      ctx.restore();

      // Render crisp overlays (selection box, cursors, etc.) on top
      const o = zoom * dpr;
      const baseMatrix = renderer._baseMatrix.set(o, 0, 0, o, 0, 0);
      const styleCache = renderer.getStyleCache(ctx);
      styleCache.save();
      baseMatrix.setTransform(ctx);
      if (renderer._overlays) {
        for (const overlay of renderer._overlays) {
          styleCache.save();
          try {
            ctx.translate(-bound.x, -bound.y);
            overlay.render(ctx, renderer.rc);
          } catch {
            // ignore
          }
          styleCache.restore();
        }
      }
      styleCache.restore();

      return true;
    }

    _scheduleSettleRender(renderer) {
      clearTimeout(this.settleTimer);
      this.settleTimer = setTimeout(() => {
        this.settleTimer = null;
        this.forceFullRender = true;
        renderer.refresh?.();
      }, 115);
    }

    _optimizedRender(renderer, t0) {
      const bound = renderer.viewportBounds;
      const zoom = renderer.zoom;
      const dpr = renderer.dpr;
      const now = performance.now();

      const vpKey = `${bound.x.toFixed(1)},${bound.y.toFixed(1)},${zoom.toFixed(4)}`;
      const vpChanged = vpKey !== this.lastViewportKey;
      const isBurst = vpChanged && now - this.lastViewportChangeTs < 160;
      if (vpChanged) {
        this.lastViewportKey = vpKey;
        this.lastViewportChangeTs = now;
      }

      const elementCount = this.edgeless?.service?.elements?.length || 0;
      const isHeavyBoard = elementCount >= 250 || this.lastFullRenderMs >= 13;

      // Fast path: during pan/zoom burst on heavy boards, blit cached GPU snapshot
      if (
        SETTINGS.panZoomCache &&
        isHeavyBoard &&
        !this.forceFullRender &&
        !this.snapshotDirty &&
        isBurst &&
        this.snapMeta
      ) {
        if (this._blitSnapshot(renderer, bound)) {
          this._scheduleSettleRender(renderer);
          this._scheduleSnapshotRelease();
          const dt = performance.now() - t0;
          this._recordRenderTime(dt, false);
          this.lastStats.usingSnapshot = true;
          return;
        }
      }

      this.forceFullRender = false;
      this.lastStats.usingSnapshot = false;

      // Full (optimized) render pass
      const ctx = renderer.ctx;
      const rc = renderer.rc;
      const o = zoom * dpr;
      const baseMatrix = renderer._baseMatrix.set(o, 0, 0, o, 0, 0);
      const layers = renderer.layerManager.getCanvasLayers();
      const stacking = renderer._stackingCanvas || [];
      const frames = renderer.layerManager.frames || [];

      const rX = bound.x;
      const rY = bound.y;
      const rMaxX = rX + bound.w;
      const rMaxY = rY + bound.h;

      // Reset per-frame telemetry
      this.lastStats.total = 0;
      this.lastStats.visible = 0;
      this.lastStats.drawnNative = 0;
      this.lastStats.drawnLod = 0;
      this.lastStats.skippedSubPx = 0;
      this.lastStats.stackingTotal = stacking.length;
      this.lastStats.stackingHidden = 0;

      // Check if any frame is visible once (instead of looping frames on every stacking canvas)
      const hasVisibleFrames =
        frames.length > 0 && this._hasVisibleElement(frames, rX, rY, rMaxX, rMaxY);

      const mainElements = [];
      for (let u = 0; u < layers.length; u++) {
        const layer = layers[u];
        const elems = layer.elements;
        if (!stacking[u]) {
          for (let k = 0; k < elems.length; k++) mainElements.push(elems[k]);
          continue;
        }

        const sc = stacking[u];
        const layerHasVisible = this._hasVisibleElement(elems, rX, rY, rMaxX, rMaxY);

        // Huge win on multi-image tutoring boards: hide empty stacking canvases completely!
        if (SETTINGS.turboRender && !layerHasVisible && !hasVisibleFrames) {
          if (sc.style.display !== 'none') {
            sc.style.display = 'none';
          }
          this.lastStats.total += elems.length;
          this.lastStats.stackingHidden++;
          continue;
        }

        if (sc.style.display === 'none') {
          sc.style.display = '';
        }

        const sctx = sc.getContext('2d');
        sctx.clearRect(0, 0, sc.width, sc.height);
        const sCache = renderer.getStyleCache(sctx);
        sCache.save();
        baseMatrix.setTransform(sctx);
        if (hasVisibleFrames) {
          renderer.renderFrames(sctx, baseMatrix, bound, frames);
        }
        renderer.renderByBound(sctx, baseMatrix, rc, bound, elems, false, true);
        sCache.restore();
      }

      const mainCache = renderer.getStyleCache(ctx);
      ctx.clearRect(0, 0, renderer.canvas.width, renderer.canvas.height);
      mainCache.save();
      baseMatrix.setTransform(ctx);
      if (hasVisibleFrames) {
        renderer.renderFrames(ctx, baseMatrix, bound, frames);
      }
      renderer.renderByBound(ctx, baseMatrix, rc, bound, mainElements, true, true);
      mainCache.restore();

      const dt = performance.now() - t0;
      this._recordRenderTime(dt, true);

      // Capture snapshot right after a full render on heavy boards so next pan/zoom is instant
      if (SETTINGS.panZoomCache && (isHeavyBoard || dt >= 13)) {
        this._captureSnapshot(renderer, bound);
      }
    }

    _turboRenderByBound(renderer, ctx, baseMatrix, rc, bound, elements, renderOverlays, useCache) {
      if (!ctx) return;

      const list = elements ?? renderer.layerManager.canvasGrid.search(bound);
      const len = list.length;
      this.lastStats.total += len;

      // If any visible element has an uncached renderer fn type, let native renderByBound
      // warm up fnCache once via our renderCall hook (only happens on the very first frame).
      let needWarmup = false;
      const rX = bound.x;
      const rY = bound.y;
      const rMaxX = rX + bound.w;
      const rMaxY = rY + bound.h;

      if (this.fnCache.size < 3) {
        for (let i = 0; i < len; i++) {
          const g = list[i];
          if (g.display === false) continue;
          if (!this.fnCache.has(g.type)) {
            const xywh = g.deserializedXYWH;
            if (
              !xywh ||
              (xywh[0] < rMaxX &&
                xywh[0] + xywh[2] > rX &&
                xywh[1] < rMaxY &&
                xywh[1] + xywh[3] > rY)
            ) {
              needWarmup = true;
              break;
            }
          }
        }
      }

      if (needWarmup) {
        return this.origRenderByBound.call(
          renderer,
          ctx,
          baseMatrix,
          rc,
          bound,
          list,
          renderOverlays,
          useCache
        );
      }

      const styleCache = renderer.getStyleCache(ctx);
      const zoom = renderer.zoom || 1;
      const invZoom = 1 / zoom;
      const useLod = SETTINGS.smartLod;
      const minPixelSize = 1.6;
      const lodRectSize = 7.5;
      const lodPolySize = 16;
      const frameBudgetStart = performance.now();
      let overBudget = false;

      // Batch LOD rects and polylines inside a single ctx.save()/restore()
      // so board.mail.ru's Hfe styleCache never gets out of sync with ctx.
      let inLodBatch = false;
      let lastLodColor = null;
      let lastLodStroke = null;
      let lastLodAlpha = -1;

      const enterLodBatch = () => {
        if (!inLodBatch) {
          ctx.save();
          baseMatrix.setTransform(ctx);
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          inLodBatch = true;
          lastLodColor = null;
          lastLodStroke = null;
          lastLodAlpha = -1;
        }
      };

      const exitLodBatch = () => {
        if (inLodBatch) {
          ctx.restore();
          inLodBatch = false;
        }
      };

      for (let i = 0; i < len; i++) {
        const g = list[i];
        if (g.display === false) continue;

        const xywh = g.deserializedXYWH;
        if (xywh) {
          const gx = xywh[0];
          const gy = xywh[1];
          const gw = xywh[2];
          const gh = xywh[3];
          if (gx >= rMaxX || gx + gw <= rX || gy >= rMaxY || gy + gh <= rY) {
            continue;
          }

          this.lastStats.visible++;

          // Check frame budget every 256 visible items so a massive zoomed-out board never freezes
          if (useLod && (this.lastStats.visible & 255) === 0 && !overBudget) {
            if (performance.now() - frameBudgetStart > 24) {
              overBudget = true;
            }
          }

          const type = g.type;

          if (useLod && (type === 'brush' || type === 'highlighter')) {
            const screenMax = (gw > gh ? gw : gh) * zoom;

            // 1. Sub-pixel invisible speck -> skip completely!
            if (screenMax < (overBudget ? 3.5 : minPixelSize)) {
              this.lastStats.skippedSubPx++;
              continue;
            }

            // 2. Tiny stroke at macro zoom -> ultra-fast rect proxy in base viewport coords
            if (screenMax < (overBudget ? 18 : lodRectSize)) {
              enterLodBatch();
              const color = this._getColor(renderer, g.color);
              const alpha =
                type === 'highlighter'
                  ? (g.transparency ?? 0.6) * (g.opacity ?? 1)
                  : g.opacity ?? 1;
              if (alpha !== lastLodAlpha) {
                ctx.globalAlpha = alpha;
                lastLodAlpha = alpha;
              }
              if (color !== lastLodColor) {
                ctx.fillStyle = color;
                lastLodColor = color;
              }
              const minDim = 1.2 * invZoom;
              ctx.fillRect(gx - rX, gy - rY, gw > minDim ? gw : minDim, gh > minDim ? gh : minDim);
              this.lastStats.drawnLod++;
              continue;
            }

            // 3. Medium-small stroke (7.5..16px) -> fast simplified polyline (skips Path2D + perfect-freehand)
            if (screenMax < (overBudget ? 34 : lodPolySize)) {
              const pts = g.deserializedPoints;
              if (pts && pts.length >= 2) {
                enterLodBatch();
                const color = this._getColor(renderer, g.color);
                const alpha =
                  type === 'highlighter'
                    ? (g.transparency ?? 0.6) * (g.opacity ?? 1)
                    : g.opacity ?? 1;
                if (alpha !== lastLodAlpha) {
                  ctx.globalAlpha = alpha;
                  lastLodAlpha = alpha;
                }
                if (color !== lastLodStroke) {
                  ctx.strokeStyle = color;
                  lastLodStroke = color;
                }
                ctx.lineWidth = Math.max(g.lineWidth || 4, 1.1 * invZoom);
                const ox = gx - rX;
                const oy = gy - rY;
                const step = Math.max(1, Math.floor(pts.length / 6));
                ctx.beginPath();
                ctx.moveTo(ox + pts[0][0], oy + pts[0][1]);
                for (let p = step; p < pts.length - 1; p += step) {
                  ctx.lineTo(ox + pts[p][0], oy + pts[p][1]);
                }
                const lp = pts[pts.length - 1];
                ctx.lineTo(ox + lp[0], oy + lp[1]);
                ctx.stroke();
                this.lastStats.drawnLod++;
                continue;
              }
            }
          } else if (useLod && type === 'text' && (g.fontSize || 16) * zoom < 2.6) {
            enterLodBatch();
            const color = this._getColor(renderer, g.color) || '#64748b';
            const alpha = (g.opacity ?? 1) * 0.65;
            if (alpha !== lastLodAlpha) {
              ctx.globalAlpha = alpha;
              lastLodAlpha = alpha;
            }
            if (color !== lastLodColor) {
              ctx.fillStyle = color;
              lastLodColor = color;
            }
            ctx.fillRect(gx - rX, gy - rY, gw, Math.max(gh, 1.5 * invZoom));
            this.lastStats.drawnLod++;
            continue;
          }
        } else {
          this.lastStats.visible++;
        }

        exitLodBatch();

        // Full native rendering for normal-size elements
        const fn = this.fnCache.get(g.type);
        if (!fn) {
          this.origRenderByBound.call(renderer, ctx, baseMatrix, rc, bound, [g], false, useCache);
          continue;
        }

        const ox = g.x - rX;
        const oy = g.y - rY;
        const opacity = g.opacity ?? 1;
        styleCache.save();
        styleCache.setGlobalAlpha(opacity);
        try {
          fn(
            g,
            ctx,
            renderer._matrix.setMatrix(baseMatrix).translateSelf(ox, oy),
            renderer,
            bound,
            useCache
          );
          this.lastStats.drawnNative++;
        } catch {
          baseMatrix.setTransform(ctx);
        }
        styleCache.restore();
      }

      exitLodBatch();

      if (renderOverlays && renderer._overlays) {
        for (const overlay of renderer._overlays) {
          styleCache.save();
          try {
            ctx.translate(-rX, -rY);
            overlay.render(ctx, rc);
          } catch {
            // ignore
          }
          styleCache.restore();
        }
      }
    }

    getEffectiveCap() {
      if (!SETTINGS.enabled) return null;
      if (SETTINGS.dprCap === '1') return 1;
      if (SETTINGS.dprCap === '1.5') return 1.5;
      return null;
    }

    getEffectiveDpr() {
      if (this.renderer && typeof this.renderer._cachedDpr === 'number') {
        return this.renderer._cachedDpr;
      }
      return window.devicePixelRatio || 1;
    }

    applySettings() {
      if (!this.renderer) return;
      this.invalidateSnapshot();
      this.forceFullRender = true;
      try {
        if (!SETTINGS.enabled || !SETTINGS.turboRender) {
          this._restoreAllStackingCanvases(this.renderer);
        }
        this.renderer._resetSize();
        this.renderer.refresh?.();
      } catch (err) {
        console.warn('[BM Board Optimizer] applySettings failed:', err);
      }
    }

    detach() {
      clearTimeout(this.settleTimer);
      this.settleTimer = null;
      this.releaseSnapshots();

      for (const fn of this.disposables) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      this.disposables = [];

      if (this.renderer) {
        this._restoreAllStackingCanvases(this.renderer);
        if (this.origResetSize) this.renderer._resetSize = this.origResetSize;
        if (this.origRender) this.renderer._render = this.origRender;
        if (this.origRenderByBound) this.renderer.renderByBound = this.origRenderByBound;
        if (this.origRenderCall) this.renderer.renderCall = this.origRenderCall;
        try {
          this.renderer._resetSize();
        } catch {
          // ignore
        }
      }

      this.edgeless = null;
      this.renderer = null;
      this.origResetSize = null;
      this.origRender = null;
      this.origRenderByBound = null;
      this.origRenderCall = null;
      this.mainSnapCanvas = null;
      this.mainSnapCtx = null;
      this.stackSnapCanvases = [];
      this.snapMeta = null;
      this.snapshotDirty = true;
      this.lastRenderMs = 0;
      this.lastFullRenderMs = 0;
    }
  }

  // =========================================================================
  // 4. Lightweight DOM / CSS Visual Effects Optimizer
  // =========================================================================

  class DomEffectsOptimizer {
    constructor() {
      this.styleEl = null;
    }

    applySettings() {
      const active = SETTINGS.enabled && SETTINGS.reduceVisualEffects;
      if (active) {
        if (!this.styleEl) {
          const style = document.createElement('style');
          style.id = 'bm-optimizer-lite-css';
          style.textContent = `
            edgeless-block-portal-container *,
            affine-edgeless-root * {
              backdrop-filter: none !important;
              -webkit-backdrop-filter: none !important;
              transition-duration: 0ms !important;
            }
            edgeless-block-portal-container * {
              box-shadow: none !important;
              filter: none !important;
            }
          `;
          (document.head || document.documentElement).appendChild(style);
          this.styleEl = style;
        }
      } else if (this.styleEl) {
        this.styleEl.remove();
        this.styleEl = null;
      }
    }

    detach() {
      if (this.styleEl) {
        this.styleEl.remove();
        this.styleEl = null;
      }
    }
  }

  // =========================================================================
  // 5. Smooth Draw Engine (Local 120-240Hz Canvas + Batched Server Sync)
  // =========================================================================

  class SmoothDrawEngine {
    constructor(onStateChange, onCommit) {
      this.onStateChange = onStateChange;
      this.onCommit = onCommit || null;
      this.edgeless = null;
      this.surfaceCanvas = null;
      this.overlayCanvas = null;
      this.overlayCtx = null;
      this.resizeObserver = null;

      this.activePointerId = null;
      this.activeStroke = null;
      this.pendingStrokes = [];
      this.nextStrokeSeq = 1;
      this.smoothedCount = 0;

      this.rafId = null;
      this.needsRender = false;
      this.flushTimer = null;
      this.maxWaitTimer = null;
      this.isFlushing = false;
      this.disposables = [];

      this._onPointerDown = this._onPointerDown.bind(this);
      this._onPointerMove = this._onPointerMove.bind(this);
      this._onPointerUp = this._onPointerUp.bind(this);
      this._onKeyDown = this._onKeyDown.bind(this);
      this._onVisibilityChange = this._onVisibilityChange.bind(this);
      this._onPageHide = this._onPageHide.bind(this);
      this._renderLoop = this._renderLoop.bind(this);

      window.addEventListener('pointerdown', this._onPointerDown, { capture: true });
      window.addEventListener('pointermove', this._onPointerMove, { capture: true });
      window.addEventListener('pointerup', this._onPointerUp, { capture: true });
      window.addEventListener('pointercancel', this._onPointerUp, { capture: true });
      window.addEventListener('keydown', this._onKeyDown, { capture: true });
      document.addEventListener('visibilitychange', this._onVisibilityChange);
      window.addEventListener('pagehide', this._onPageHide);
    }

    attach(edgeless) {
      this.detach();
      this.edgeless = edgeless;
      this.surfaceCanvas = edgeless.surface.renderer.canvas;
      if (!this.surfaceCanvas) {
        this.edgeless = null;
        return;
      }

      const overlay = document.createElement('canvas');
      overlay.className = 'bm-smooth-draw-overlay';
      Object.assign(overlay.style, {
        position: 'fixed',
        left: '0px',
        top: '0px',
        width: '0px',
        height: '0px',
        pointerEvents: 'none',
        zIndex: '2147482000',
      });
      document.body.appendChild(overlay);
      this.overlayCanvas = overlay;
      this.overlayCtx = overlay.getContext('2d', { alpha: true });

      this._syncOverlaySize();
      this.resizeObserver = new ResizeObserver(() => {
        this._syncOverlaySize();
        this._requestRender();
      });
      if (this.surfaceCanvas.parentElement) {
        this.resizeObserver.observe(this.surfaceCanvas.parentElement);
      }
      this.resizeObserver.observe(this.surfaceCanvas);
      this.resizeObserver.observe(document.documentElement);

      try {
        const vpSub = edgeless.service.viewport.viewportUpdated?.on?.(() => {
          if (this.activeStroke || this.pendingStrokes.length > 0) {
            this._requestRender();
          }
        });
        if (vpSub?.dispose) this.disposables.push(() => vpSub.dispose());
      } catch {
        // ignore
      }

      try {
        const toolSub = edgeless.slots?.edgelessToolUpdated?.on?.((tool) => {
          this.onStateChange();
          if (tool?.type !== 'brush' && tool?.type !== 'highlighter') {
            this.flushQueue(true);
            this._shrinkOverlayWhenIdle();
          }
        });
        if (toolSub?.dispose) this.disposables.push(() => toolSub.dispose());
      } catch {
        // ignore
      }
    }

    detach() {
      this.cancelActiveStroke();
      if (this.pendingStrokes.length > 0 && this.edgeless?.isConnected) {
        this.flushQueue(true);
      }
      this.pendingStrokes = [];
      clearTimeout(this.flushTimer);
      clearTimeout(this.maxWaitTimer);
      this.flushTimer = null;
      this.maxWaitTimer = null;

      for (const fn of this.disposables) {
        try {
          fn();
        } catch {
          // ignore
        }
      }
      this.disposables = [];

      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.overlayCanvas) {
        this.overlayCanvas.remove();
        this.overlayCanvas = null;
        this.overlayCtx = null;
      }

      this.edgeless = null;
      this.surfaceCanvas = null;
    }

    getQueuedCount() {
      let n = 0;
      for (const s of this.pendingStrokes) {
        if (s.state === 'queued') n++;
      }
      return n;
    }

    getActiveDrawTool() {
      if (!this.edgeless) return null;
      const t =
        this.edgeless.tools?.edgelessTool?.type ||
        this.edgeless.edgelessTool?.type ||
        null;
      if (t === 'brush') return 'brush';
      if (t === 'highlighter' && SETTINGS.enableHighlighter) return 'highlighter';
      return null;
    }

    _isActive() {
      return SETTINGS.enabled && SETTINGS.smoothDrawEnabled;
    }

    _shrinkOverlayWhenIdle() {
      if (!this.overlayCanvas) return;
      if (this.activeStroke || this.pendingStrokes.length > 0) return;
      if (this.overlayCanvas.width !== 1 || this.overlayCanvas.height !== 1) {
        this.overlayCanvas.width = 1;
        this.overlayCanvas.height = 1;
      }
    }

    _syncOverlaySize() {
      if (!this.overlayCanvas || !this.surfaceCanvas) return;
      // Don't allocate full-screen overlay memory when draw tools aren't active and queue is empty
      if (!this.activeStroke && this.pendingStrokes.length === 0 && !this.getActiveDrawTool()) {
        this._shrinkOverlayWhenIdle();
        return;
      }
      const rect = this.surfaceCanvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(1, Math.ceil(rect.width * dpr));
      const h = Math.max(1, Math.ceil(rect.height * dpr));
      this.overlayCanvas.style.left = `${rect.left}px`;
      this.overlayCanvas.style.top = `${rect.top}px`;
      this.overlayCanvas.style.width = `${rect.width}px`;
      this.overlayCanvas.style.height = `${rect.height}px`;
      if (this.overlayCanvas.width !== w || this.overlayCanvas.height !== h) {
        this.overlayCanvas.width = w;
        this.overlayCanvas.height = h;
      }
    }

    _clientToModel(clientX, clientY) {
      const rect = this.surfaceCanvas.getBoundingClientRect();
      const vx = clientX - rect.left;
      const vy = clientY - rect.top;
      return this.edgeless.service.viewport.toModelCoord(vx, vy);
    }

    _onPointerDown(e) {
      if (!this._isActive() || !this.edgeless || !this.surfaceCanvas) return;
      if (!e.isPrimary) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (this.edgeless.doc?.readonly) return;
      if (this.edgeless.tools?.spaceBar) return;

      const toolType = this.getActiveDrawTool();
      if (!toolType) return;
      if (!isBoardDrawingTarget(e, this.edgeless, this.surfaceCanvas)) return;

      e.stopImmediatePropagation();
      e.preventDefault();

      clearTimeout(this.flushTimer);
      this.flushTimer = null;

      this._syncOverlaySize();
      const style = resolveStrokeStyle(this.edgeless, toolType);
      const startPt = this._clientToModel(e.clientX, e.clientY);

      this.activePointerId = e.pointerId;
      this.activeStroke = {
        id: this.nextStrokeSeq++,
        toolType,
        rawPoints: [startPt],
        startClient: [e.clientX, e.clientY],
        straightAxis: null,
        isStraight: false,
        zoomAtStart: this.edgeless.service.viewport.zoom || 1,
        ...style,
      };

      this._requestRender();
    }

    _onPointerMove(e) {
      if (this.activePointerId === null || e.pointerId !== this.activePointerId) return;
      if (!this.activeStroke || !this.edgeless) return;

      e.stopImmediatePropagation();
      e.preventDefault();

      const stroke = this.activeStroke;
      const coalesced =
        typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : null;
      const events = coalesced && coalesced.length > 0 ? coalesced : [e];

      const shiftHeld = e.shiftKey || !!this.edgeless.tools?.shiftKey;
      const zoom = this.edgeless.service.viewport.zoom || 1;
      const minStep = Math.max(0.35, 1.1 / zoom);

      if (shiftHeld) {
        stroke.isStraight = true;
        const ev = events[events.length - 1];
        let cx = ev.clientX;
        let cy = ev.clientY;
        const [sx, sy] = stroke.startClient;
        if (!stroke.straightAxis && Math.hypot(cx - sx, cy - sy) > 4) {
          stroke.straightAxis =
            Math.abs(cx - sx) >= Math.abs(cy - sy) ? 'horizontal' : 'vertical';
        }
        if (stroke.straightAxis === 'horizontal') cy = sy;
        else if (stroke.straightAxis === 'vertical') cx = sx;

        const pt = this._clientToModel(cx, cy);
        stroke.rawPoints = [stroke.rawPoints[0], pt];
      } else {
        stroke.isStraight = false;
        stroke.straightAxis = null;
        for (const ev of events) {
          const pt = this._clientToModel(ev.clientX, ev.clientY);
          const last = stroke.rawPoints[stroke.rawPoints.length - 1];
          if (dist(last, pt) >= minStep) {
            stroke.rawPoints.push(pt);
          }
        }
      }

      this._requestRender();
    }

    _onPointerUp(e) {
      if (this.activePointerId === null || e.pointerId !== this.activePointerId) return;
      if (!this.activeStroke) {
        this.activePointerId = null;
        return;
      }

      e.stopImmediatePropagation();
      e.preventDefault();

      const stroke = this.activeStroke;
      this.activePointerId = null;
      this.activeStroke = null;

      if (this.edgeless && this.surfaceCanvas && !stroke.isStraight) {
        const endPt = this._clientToModel(e.clientX, e.clientY);
        const last = stroke.rawPoints[stroke.rawPoints.length - 1];
        if (dist(last, endPt) > 0.25) {
          stroke.rawPoints.push(endPt);
        }
      }

      const zoom = this.edgeless?.service?.viewport?.zoom || stroke.zoomAtStart || 1;
      const cleanPoints = processStrokePoints(
        stroke.rawPoints,
        zoom,
        stroke.lineWidth,
        SETTINGS.smoothingLevel,
        stroke.isStraight
      );

      if (cleanPoints.length >= 2) {
        this.pendingStrokes.push({
          id: stroke.id,
          toolType: stroke.toolType,
          points: cleanPoints,
          rawColor: stroke.rawColor,
          cssColor: stroke.cssColor,
          lineWidth: stroke.lineWidth,
          alpha: stroke.alpha,
          state: 'queued',
        });
        this.smoothedCount++;
        this._scheduleFlush();
      }

      this._requestRender();
      this.onStateChange();
    }

    cancelActiveStroke() {
      this.activePointerId = null;
      this.activeStroke = null;
      this._requestRender();
    }

    _onKeyDown(e) {
      if (!this._isActive() || !this.edgeless) return;

      const isUndo =
        (e.ctrlKey || e.metaKey) &&
        !e.shiftKey &&
        !e.altKey &&
        (e.code === 'KeyZ' || e.key.toLowerCase() === 'z' || e.key.toLowerCase() === 'я');

      if (isUndo) {
        for (let i = this.pendingStrokes.length - 1; i >= 0; i--) {
          if (this.pendingStrokes[i].state === 'queued') {
            this.pendingStrokes.splice(i, 1);
            e.stopImmediatePropagation();
            e.preventDefault();
            this._requestRender();
            this.onStateChange();
            return;
          }
        }
      }

      if (e.key === 'Escape' && this.activeStroke) {
        this.cancelActiveStroke();
      }
    }

    _onVisibilityChange() {
      if (document.visibilityState === 'hidden') this.flushQueue(true);
    }

    _onPageHide() {
      this.flushQueue(true);
    }

    _scheduleFlush() {
      clearTimeout(this.flushTimer);
      const delay = Math.max(0, Number(SETTINGS.sendDelayMs) || 0);

      if (delay === 0) {
        this.flushTimer = setTimeout(() => this.flushQueue(false), 16);
      } else {
        this.flushTimer = setTimeout(() => {
          this.flushTimer = null;
          this.flushQueue(false);
        }, delay);

        if (!this.maxWaitTimer) {
          const maxWait = Math.max(2500, delay * 4);
          this.maxWaitTimer = setTimeout(() => {
            this.maxWaitTimer = null;
            if (!this.activeStroke) this.flushQueue(false);
          }, maxWait);
        }
      }
    }

    flushQueue(immediate) {
      if (!this.edgeless || !this.edgeless.isConnected) return;
      if (!immediate && this.activeStroke) {
        this._scheduleFlush();
        return;
      }

      clearTimeout(this.flushTimer);
      clearTimeout(this.maxWaitTimer);
      this.flushTimer = null;
      this.maxWaitTimer = null;

      const queued = this.pendingStrokes.filter((s) => s.state === 'queued');
      if (queued.length === 0) return;

      if (immediate) {
        for (const stroke of queued) this._commitStrokeToBoard(stroke);
        return;
      }

      if (this.isFlushing) return;
      this.isFlushing = true;

      const step = () => {
        if (this.activeStroke) {
          this.isFlushing = false;
          return;
        }
        const next = this.pendingStrokes.find((s) => s.state === 'queued');
        if (!next) {
          this.isFlushing = false;
          this.onStateChange();
          return;
        }
        this._commitStrokeToBoard(next);
        requestAnimationFrame(step);
      };

      requestAnimationFrame(step);
    }

    _commitStrokeToBoard(stroke) {
      if (!this.edgeless || stroke.state !== 'queued') return;
      stroke.state = 'committed';

      try {
        const doc = this.edgeless.doc;
        const service = this.edgeless.service;
        if (!service?.addElement) return;

        doc?.captureSync?.();
        const payload = {
          points: stroke.points,
          color: stroke.rawColor,
          lineWidth: stroke.lineWidth,
        };
        if (stroke.toolType === 'highlighter') {
          payload.transparency = stroke.alpha;
        }
        service.addElement(stroke.toolType, payload);
        doc?.captureSync?.();
        if (this.onCommit) this.onCommit();
        this.edgeless.surface?.refresh?.();
      } catch (err) {
        console.warn('[BM Board Optimizer] Failed to commit stroke:', err);
      }

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          const idx = this.pendingStrokes.indexOf(stroke);
          if (idx !== -1) {
            this.pendingStrokes.splice(idx, 1);
            this._requestRender();
            this.onStateChange();
          }
        });
      });

      this.onStateChange();
    }

    _requestRender() {
      this.needsRender = true;
      if (this.rafId === null) {
        this.rafId = requestAnimationFrame(this._renderLoop);
      }
    }

    _renderLoop() {
      this.rafId = null;
      if (!this.needsRender) return;
      this.needsRender = false;
      this._renderOverlay();
    }

    _drawSmoothPath(ctx, pts, lineWidth, cssColor, alpha) {
      if (!pts || pts.length === 0) return;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = cssColor;
      ctx.fillStyle = cssColor;
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (pts.length === 1) {
        ctx.beginPath();
        ctx.arc(pts[0][0], pts[0][1], lineWidth * 0.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);

      if (pts.length === 2) {
        ctx.lineTo(pts[1][0], pts[1][1]);
      } else {
        for (let i = 1; i < pts.length - 1; i++) {
          const midX = (pts[i][0] + pts[i + 1][0]) * 0.5;
          const midY = (pts[i][1] + pts[i + 1][1]) * 0.5;
          ctx.quadraticCurveTo(pts[i][0], pts[i][1], midX, midY);
        }
        const last = pts[pts.length - 1];
        ctx.lineTo(last[0], last[1]);
      }

      ctx.stroke();
      ctx.restore();
    }

    _renderOverlay() {
      if (!this.overlayCanvas || !this.overlayCtx || !this.edgeless) return;
      const ctx = this.overlayCtx;
      const canvas = this.overlayCanvas;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      if (!this.activeStroke && this.pendingStrokes.length === 0) {
        if (!this.getActiveDrawTool()) this._shrinkOverlayWhenIdle();
        return;
      }

      const viewport = this.edgeless.service.viewport;
      const dpr = window.devicePixelRatio || 1;
      const zoom = viewport.zoom || 1;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.scale(zoom, zoom);
      ctx.translate(-viewport.viewportX, -viewport.viewportY);

      for (const stroke of this.pendingStrokes) {
        this._drawSmoothPath(
          ctx,
          stroke.points,
          stroke.lineWidth,
          stroke.cssColor,
          stroke.alpha
        );
      }

      if (this.activeStroke) {
        const s = this.activeStroke;
        this._drawSmoothPath(ctx, s.rawPoints, s.lineWidth, s.cssColor, s.alpha);
      }
    }
  }

  // =========================================================================
  // 6. Main Board Optimizer Orchestrator + FPS Monitor + HUD
  // =========================================================================

  class BoardOptimizerApp {
    constructor() {
      this.edgeless = null;
      this.hudEl = null;

      this.renderOptimizer = new RenderOptimizer();
      this.domOptimizer = new DomEffectsOptimizer();
      this.smoothDraw = new SmoothDrawEngine(
        () => this._syncUI(),
        () => {
          this.renderOptimizer.invalidateSnapshot();
          this.renderOptimizer.forceFullRender = true;
        }
      );

      this.fps = 0;
      this._fpsFrames = 0;
      this._fpsLastTs = performance.now();
      this._fpsRafId = null;

      this._initMessageBridge();
      this._watchForEdgeless();
    }

    _initMessageBridge() {
      window.addEventListener('message', (event) => {
        if (event.source !== window || !event.data) return;
        const msg = event.data;
        if (msg.source !== 'bm-optimizer-bridge') return;

        if (msg.type === 'SETTINGS_UPDATE' && msg.settings) {
          Object.assign(SETTINGS, msg.settings);
          if (!SETTINGS.enabled || !SETTINGS.smoothDrawEnabled) {
            this.smoothDraw.cancelActiveStroke();
            this.smoothDraw.flushQueue(true);
          }
          this.renderOptimizer.applySettings();
          this.domOptimizer.applySettings();
          this._syncUI();
        } else if (msg.type === 'FLUSH_NOW') {
          this.smoothDraw.flushQueue(true);
        }
      });

      window.postMessage(
        { source: 'bm-optimizer-main', type: 'REQUEST_SETTINGS' },
        '*'
      );
    }

    _watchForEdgeless() {
      const check = () => {
        const el = document.querySelector('affine-edgeless-root');
        const canvas = el?.surface?.renderer?.canvas;
        if (el && el !== this.edgeless) {
          if (el.service?.viewport && canvas && canvas.isConnected) {
            this._attach(el);
          }
        } else if (el && el === this.edgeless) {
          if (!this.smoothDraw.edgeless && canvas && canvas.isConnected) {
            this.smoothDraw.attach(el);
            this._syncUI();
          }
        } else if (!el && this.edgeless) {
          this._detach();
        } else if (this.edgeless && !this.edgeless.isConnected) {
          this._detach();
        }
      };

      const observer = new MutationObserver(check);
      observer.observe(document.documentElement, { childList: true, subtree: true });
      setInterval(check, 600);
      check();
    }

    _attach(edgeless) {
      this._detach();
      this.edgeless = edgeless;
      this.renderOptimizer.attach(edgeless);
      this.domOptimizer.applySettings();
      this.smoothDraw.attach(edgeless);
      this._ensureHud();
      this._startFpsLoop();
      this._syncUI();
    }

    _detach() {
      this._stopFpsLoop();
      this.smoothDraw.detach();
      this.renderOptimizer.detach();
      this.domOptimizer.detach();
      if (this.hudEl) {
        this.hudEl.remove();
        this.hudEl = null;
      }
      this.edgeless = null;
      this._notifyStatus();
    }

    _startFpsLoop() {
      if (this._fpsRafId !== null) return;
      this._fpsFrames = 0;
      this._fpsLastTs = performance.now();

      const tick = (now) => {
        this._fpsFrames++;
        const elapsed = now - this._fpsLastTs;
        if (elapsed >= 1000) {
          this.fps = Math.round((this._fpsFrames * 1000) / elapsed);
          this._fpsFrames = 0;
          this._fpsLastTs = now;
          this._syncUI();
        }
        this._fpsRafId = requestAnimationFrame(tick);
      };

      this._fpsRafId = requestAnimationFrame(tick);
    }

    _stopFpsLoop() {
      if (this._fpsRafId !== null) {
        cancelAnimationFrame(this._fpsRafId);
        this._fpsRafId = null;
      }
    }

    _ensureHud() {
      if (this.hudEl) return;
      const hud = document.createElement('div');
      hud.className = 'bm-optimizer-hud';
      Object.assign(hud.style, {
        position: 'fixed',
        right: '14px',
        bottom: '14px',
        zIndex: '2147483000',
        padding: '5px 10px',
        borderRadius: '999px',
        fontSize: '12px',
        fontFamily:
          '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
        fontWeight: '500',
        display: 'none',
        alignItems: 'center',
        gap: '7px',
        background: 'rgba(15, 23, 42, 0.86)',
        color: '#f8fafc',
        boxShadow: '0 4px 14px rgba(0, 0, 0, 0.2)',
        border: '1px solid rgba(148, 163, 184, 0.22)',
        pointerEvents: 'none',
        userSelect: 'none',
      });
      document.body.appendChild(hud);
      this.hudEl = hud;
    }

    _getElementCount() {
      try {
        return this.edgeless?.service?.elements?.length || 0;
      } catch {
        return 0;
      }
    }

    _syncUI() {
      this._updateHud();
      this._notifyStatus();
    }

    _updateHud() {
      if (!this.hudEl) return;

      const queuedCount = this.smoothDraw.getQueuedCount();
      const drawTool =
        SETTINGS.smoothDrawEnabled ? this.smoothDraw.getActiveDrawTool() : null;
      const showFps = SETTINGS.showFpsInHud;

      if (
        !SETTINGS.enabled ||
        !SETTINGS.showHudPill ||
        (!drawTool && queuedCount === 0 && !showFps)
      ) {
        this.hudEl.style.display = 'none';
        return;
      }

      const segments = [];
      let dotColor = '#22c55e';

      if (queuedCount > 0) {
        dotColor = '#38bdf8';
        segments.push(`Syncing (${queuedCount})…`);
      } else if (drawTool) {
        segments.push(drawTool === 'highlighter' ? 'Smooth Highlighter' : 'Smooth Pen');
      } else {
        segments.push('Turbo');
      }

      if (showFps) {
        const ms = this.renderOptimizer.lastRenderMs.toFixed(1);
        segments.push(`${this.fps} FPS · ${ms}ms`);
        if (this.fps > 0 && this.fps < 35) dotColor = '#f59e0b';
      }

      this.hudEl.style.display = 'flex';
      this.hudEl.innerHTML =
        `<span style="width:7px;height:7px;border-radius:50%;background:${dotColor};display:inline-block;"></span>` +
        `<span>${segments.join(' • ')}</span>`;
    }

    _notifyStatus() {
      const rs = this.renderOptimizer.lastStats;
      window.postMessage(
        {
          source: 'bm-optimizer-main',
          type: 'STATUS_UPDATE',
          status: {
            attached: !!this.edgeless,
            tool: this.edgeless?.edgelessTool?.type || null,
            pendingCount: this.smoothDraw.getQueuedCount(),
            smoothedCount: this.smoothDraw.smoothedCount,
            fps: this.fps,
            renderMs: Number(this.renderOptimizer.lastRenderMs.toFixed(1)),
            elementCount: this._getElementCount(),
            effectiveDpr: Number(this.renderOptimizer.getEffectiveDpr().toFixed(2)),
            nativeDpr: Number((window.devicePixelRatio || 1).toFixed(2)),
            drawnLod: rs.drawnLod,
            skippedSubPx: rs.skippedSubPx,
            stackingTotal: rs.stackingTotal,
            stackingHidden: rs.stackingHidden,
          },
        },
        '*'
      );
    }
  }

  window.__BM_OPTIMIZER__ = new BoardOptimizerApp();
})();
