<div align="center">

# ⚡ VK / Mail.ru Board Optimizer

**Miro-grade 60+ FPS performance and 120–240 Hz artifact-free drawing for [`board.mail.ru`](https://board.mail.ru) (VK Board / VK WorkSpace)**

[![Manifest V3](https://img.shields.io/badge/Chrome%20Extension-Manifest%20V3-0077FF?style=for-the-badge&logo=googlechrome&logoColor=white)](#installation)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-22C55E?style=for-the-badge)](#project-structure)
[![License: MIT](https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge)](LICENSE)

*Eliminates canvas lag, 6 FPS freezes on 25,000+ object boards, and triangular stroke glitches during fast handwriting.*

</div>

---

## 🖼️ Before vs. After

<div align="center">

![Before vs. After — Fast Handwriting & Curves on board.mail.ru](assets/before-after-drawing.jpg)

*Left: stock `board.mail.ru` during fast handwriting (dropped samples, jagged zigzags, broken loops). Right: with **Board Optimizer** (120–240 Hz coalesced input + local HiDPI overlay + smooth anti-artifact pipeline).*

</div>

---

## ✨ Why This Exists

`board.mail.ru` (built on **BlockSuite / AFFiNE + Yjs**) struggles heavily on large collaborative or tutoring boards and during rapid pen/stylus handwriting. Profiling its live rendering and input pipeline revealed **five core bottlenecks**:

| Bottleneck in Stock `board.mail.ru` | Real-World Symptom | How **Board Optimizer** Fixes It |
| :--- | :--- | :--- |
| **10 ms `pointermove` throttle & no `getCoalescedEvents()`** | Fast cursive loops collapse into jagged 3–5 point polygons | Captures raw 120–240 Hz coalesced pointer samples directly before BlockSuite's dispatcher |
| **Synchronous per-move Yjs/JSON + $O(N^2)$ SVG regex parsing** | Feels like drawing over a remote server; main thread stalls 20–100 ms per move | Renders live strokes locally on a dedicated HiDPI `<canvas>` overlay and batch-syncs on pause |
| **`perfect-freehand` sharp-turn cap reversal (`dot < 0`)** | Hollow triangles, pinched zero-width lines & bowtie spikes on fast loops | Applies EMA + Chaikin smoothing + sharp-corner bevel guards so both local and remote viewers see clean strokes |
| **Full scan of 25,000+ elements + 51,000 `performance.now()` calls/frame** | **6 FPS (~90 ms/frame)** on large boards with thousands of notes | **Turbo Render + Smart Zoom LOD** skips invisible `<1.6 px` specks and batches tiny strokes with zero per-element telemetry |
| **Unbounded stacking canvases + no pan/zoom frame cache** | Dozens of full-screen `<canvas>` layers cleared & composited every wheel tick | **Empty Layer Culling** hides off-screen stacking canvases + **Pan/Zoom Snapshot Cache** blits GPU snapshots in ~0.3 ms |

---

## 🚀 Key Features

### 🎨 Smooth Local Drawing (`SmoothDrawEngine`)
- **Zero-lag local HiDPI overlay (120–240 Hz)** — draws immediately in model coordinates locked 1:1 to board pan & zoom.
- **Anti-artifact stroke pipeline** — deduplicates noise, despikes micro-backtracks, applies configurable Chaikin/EMA smoothing, and guards acute corners against `perfect-freehand`'s ribbon-twist bug.
- **Debounced & paced server sync (`0–1500 ms`)** — write full words and sentences continuously without triggering mid-stroke board re-renders; strokes commit cleanly to Yjs in paced frames when you pause.
- **Native compatibility** — supports **Pen**, **Highlighter** (exact color, width & transparency), **Shift** straight lines, native **Undo/Redo** (`doc.captureSync()`), plus instant local `Ctrl+Z` for queued strokes.
- **Never loses work** — automatically flushes queued strokes when switching tools (e.g., to Eraser/Select) or hiding/closing the tab.

### ⚡ Heavy-Board Rendering Engine (`RenderOptimizer`)
- **Turbo Render & Empty Layer Culling** — fast numeric AABB visibility tests on cached `deserializedXYWH`, removes per-element `performance.now()` & `ctx.save()/restore()` overhead, and sets `display: none` on off-screen stacking canvases to free GPU compositor bandwidth.
- **Smart Zoom LOD (Level of Detail)** — when zoomed out over thousands of handwritten strokes:
  - `< 1.6 px` sub-pixel dust → culled completely
  - `1.6 – 7.5 px` tiny strokes → batched fast viewport-space rects (single `ctx.save/restore` per batch)
  - `7.5 – 16 px` medium-small strokes → lightweight 6-point polylines (bypasses `Path2D` tessellation)
  - `≥ 16 px` normal reading/writing zoom → **100% pixel-identical native rendering**
- **60 FPS Pan & Zoom Snapshot Cache** — captures only visible board layers into offscreen GPU canvases on heavy boards and blits transformed frames (`drawImage`, ~0.3 ms) during active pan/zoom bursts, renders a crisp full-resolution frame 115 ms after settling, and automatically frees all snapshot buffers after 3.5 s of idle (zero idle RAM overhead).
- **DPR Resolution Cap (`Auto` / `1.5×` / `1×`)** — cuts GPU fill-rate and VRAM usage by up to 4× on 4K / Retina / 150–200% scaled displays without affecting coordinates or hit-testing.
- **Lightweight UI Mode** — optionally strips expensive CSS shadows, `backdrop-filter`, and transitions on overloaded boards.
- **Live Telemetry HUD & Update Notifier** — real-time FPS, board frame render time (`ms`), object count, effective DPR, LOD/culled counts, active stacking layers, and non-intrusive GitHub update notifications (`NEW` toolbar badge + popup banner).

---

## 🧠 Architecture

```mermaid
flowchart LR
    A["Pointer / Wheel Input (120-240 Hz)"] --> B{"Active Tool?"}
    B -- "Pen / Highlighter" --> C["SmoothDrawEngine (Local HiDPI Overlay)"]
    C --> D["EMA + Chaikin + Sharp-Corner Guard"]
    D --> E["Debounced Paced Sync Queue"]
    E --> F["Native BlockSuite / Yjs addElement()"]

    B -- "Pan / Zoom / Idle" --> G["RenderOptimizer"]
    G --> H{"Pan/Zoom Burst on Heavy Board?"}
    H -- "Yes (~0.3 ms)" --> I["GPU Snapshot Blit + Crisp Overlays"]
    H -- "No (Settled)" --> J["Turbo renderByBound + Empty Layer Culling + Smart LOD"]
    J --> K["Refresh Snapshot Cache"]
```

---

## 📦 Installation

> Works on **Google Chrome**, **Microsoft Edge**, **Brave**, **Vivaldi**, **Opera**, and **Yandex Browser**.

1. **Download the repository**
   ```bash
   git clone https://github.com/Ilysha44/vk-board-optimizer.git
   ```
   *(Or click **Code → Download ZIP** and extract it to a folder.)*
2. Open your browser's extensions page:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Yandex Browser: `browser://extensions`
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned/extracted folder.
5. Open or reload (`F5`) any board on **`board.mail.ru`** — the optimizer attaches automatically.

### Supported Domains
- `https://board.mail.ru/*`
- `https://demo.board.mail.ru/*`
- `https://board.vk.com/*`
- `https://board.vk.ru/*`

---

## ⚙️ Settings & Shortcuts

Click the **Board Optimizer** icon in the browser toolbar to configure modules live (no page reload needed):

| Setting | Default | Description |
| :--- | :---: | :--- |
| **Turbo Render & Empty Layer Culling** | `On` | Fast AABB culling, zero per-element telemetry, hides empty off-screen stacking canvases |
| **Smart Zoom LOD** | `On` | Skips sub-pixel specks and simplifies tiny macro-zoom strokes; full fidelity up close |
| **60 FPS Pan & Zoom Cache** | `On` | Uses GPU frame snapshots during pan/zoom bursts on boards with ≥250 objects |
| **Render Resolution (DPR Cap)** | `Auto` | Cap canvas scaling to `1.5×` or `1×` for massive GPU savings on HiDPI/4K screens |
| **Reduce UI Effects** | `Off` | Disables heavy DOM shadows, blur filters, and animations |
| **Smooth Local Drawing** | `On` | Local HiDPI drawing overlay with `getCoalescedEvents()` |
| **Server Sync Delay** | `450 ms` | Debounce window (`0–1500 ms`) before batch-committing finished strokes to Yjs |
| **Smoothing Level** | `Medium` | `Off` / `Light` / `Medium` / `Strong` smoothing + bowtie artifact prevention |

### Keyboard Shortcuts
- **`Ctrl + Z` / `Cmd + Z`** — Instantly undoes the last unsent stroke in the local queue (falls through to native Undo when queue is empty).
- **`Shift + Drag`** — Draws perfectly snapped horizontal or vertical straight lines.
- **`Space + Drag`** — Native board panning (never intercepted).
- **`Esc`** — Cancels the currently active stroke.

---

## 📁 Project Structure

```text
.
├── manifest.json   # Chrome Manifest V3 config (MAIN world injection + isolated bridge + update worker)
├── background.js   # MV3 service worker checking GitHub manifest.json for updates (every 6h)
├── optimizer.js    # Core engine: RenderOptimizer, SmoothDrawEngine, DomEffectsOptimizer, HUD
├── bridge.js       # Isolated-world bridge syncing chrome.storage settings & live status
├── popup.html      # Compact dark-mode settings & telemetry UI
├── popup.css       # Popup styles
├── popup.js        # Popup controller & real-time tab metrics polling
├── icons/          # Extension icons (16, 48, 128 px)
├── assets/         # README showcase screenshots
├── README.md       # Documentation
└── LICENSE         # MIT License
```

---

## 🔒 Privacy & Security

- **100% client-side** — zero analytics, zero tracking, zero user data sent anywhere.
- The only external request is a read-only check every 6 hours to `raw.githubusercontent.com/Ilysha44/vk-board-optimizer/main/manifest.json` to notify you when a newer version is available on GitHub.
- Uses only `storage` (local settings & update cache), `activeTab` (live FPS/status in popup), and `alarms` (periodic update check).
- Runs via Manifest V3 `"world": "MAIN"` content script strictly scoped to VK / Mail.ru Board domains.

---

## 📄 License

Distributed under the **MIT License**. See [LICENSE](LICENSE) for details.
