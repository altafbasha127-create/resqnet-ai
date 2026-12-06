// Offline incident map drawn on a <canvas> (Web Mercator projection).
// No tile server is ever contacted. Users may import a pre-downloaded,
// georeferenced map image (e.g. an exported screenshot of the area) with its
// north/south/east/west bounds; otherwise a lat/lon grid is shown with a banner.

const TILE = 256;
const GRID_STEPS = [20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001, 0.0005];

function project(lat, lon, z) {
  const W = TILE * 2 ** z;
  const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
  return { x: ((lon + 180) / 360) * W, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * W };
}

function unproject(x, y, z) {
  const W = TILE * 2 ** z;
  const lon = (x / W) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / W;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lon };
}

export class MapView {
  constructor(canvas, { onSelect, interactive = true } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onSelect = onSelect;
    this.center = { lat: 20, lon: 0 };
    this.zoom = 2;
    this.markers = [];
    this.incidents = [];
    this.basemap = null;
    this.pointers = new Map();
    this._resize = () => this.resize();
    this.ro = new ResizeObserver(this._resize);
    this.ro.observe(canvas);
    if (interactive) this._bind();
    this.resize();
  }

  destroy() {
    this.ro.disconnect();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.w = Math.max(1, r.width);
    this.h = Math.max(1, r.height);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  setData({ markers = [], incidents = [] }) {
    this.markers = markers;
    this.incidents = incidents;
    this.draw();
  }

  setBasemap(b) {
    this.basemap = b;
    this.draw();
  }

  toScreen(lat, lon) {
    const c = project(this.center.lat, this.center.lon, this.zoom);
    const p = project(lat, lon, this.zoom);
    return { x: p.x - c.x + this.w / 2, y: p.y - c.y + this.h / 2 };
  }

  toLatLon(sx, sy) {
    const c = project(this.center.lat, this.center.lon, this.zoom);
    return unproject(c.x + sx - this.w / 2, c.y + sy - this.h / 2, this.zoom);
  }

  /** Zooms/pans to show all markers (or the basemap if there are none). */
  fit() {
    const pts = [...this.markers.map((m) => [m.lat, m.lon])];
    if (pts.length === 0 && this.basemap) pts.push([this.basemap.north, this.basemap.west], [this.basemap.south, this.basemap.east]);
    if (pts.length === 0) { this.center = { lat: 20, lon: 0 }; this.zoom = 2; this.draw(); return; }
    const lats = pts.map((p) => p[0]), lons = pts.map((p) => p[1]);
    const n = Math.max(...lats), s = Math.min(...lats), e = Math.max(...lons), wv = Math.min(...lons);
    this.center = { lat: (n + s) / 2, lon: (e + wv) / 2 };
    let z = 17;
    while (z > 1) {
      const a = project(n, wv, z), b = project(s, e, z);
      if (Math.abs(b.x - a.x) < this.w * 0.8 && Math.abs(b.y - a.y) < this.h * 0.8) break;
      z -= 0.5;
    }
    this.zoom = z;
    this.draw();
  }

  zoomBy(delta, sx = this.w / 2, sy = this.h / 2) {
    const before = this.toLatLon(sx, sy);
    this.zoom = Math.max(1, Math.min(19, this.zoom + delta));
    const after = this.toLatLon(sx, sy);
    this.center = { lat: this.center.lat + (before.lat - after.lat), lon: this.center.lon + (before.lon - after.lon) };
    this.draw();
  }

  _bind() {
    const cv = this.canvas;
    cv.style.touchAction = 'none';
    cv.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = cv.getBoundingClientRect();
      this.zoomBy(e.deltaY < 0 ? 0.5 : -0.5, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY });
      this.moved = false;
    });
    cv.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (this.pointers.size === 1) {
        const dx = e.clientX - p.x, dy = e.clientY - p.y;
        if (Math.abs(e.clientX - p.sx) + Math.abs(e.clientY - p.sy) > 4) this.moved = true;
        const c = project(this.center.lat, this.center.lon, this.zoom);
        this.center = unproject(c.x - dx, c.y - dy, this.zoom);
      } else if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const before = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        p.x = e.clientX; p.y = e.clientY;
        const pts2 = [...this.pointers.values()];
        const after = Math.hypot(pts2[0].x - pts2[1].x, pts2[0].y - pts2[1].y);
        if (before > 0 && after > 0) this.zoomBy(Math.log2(after / before));
        this.moved = true;
        return;
      }
      p.x = e.clientX; p.y = e.clientY;
      this.draw();
    });
    const end = (e) => {
      const had = this.pointers.has(e.pointerId);
      this.pointers.delete(e.pointerId);
      if (had && !this.moved && e.type === 'pointerup') {
        const r = cv.getBoundingClientRect();
        this._click(e.clientX - r.left, e.clientY - r.top);
      }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  }

  _clusters() {
    const out = [];
    for (const m of this.markers) {
      const s = this.toScreen(m.lat, m.lon);
      const near = out.find((c) => Math.hypot(c.x - s.x, c.y - s.y) < 26);
      if (near) { near.items.push(m); }
      else out.push({ x: s.x, y: s.y, items: [m] });
    }
    return out;
  }

  _click(x, y) {
    const hit = this._clusters().find((c) => Math.hypot(c.x - x, c.y - y) < 16);
    if (!hit) return;
    if (hit.items.length > 1 && this.zoom < 18) {
      const ll = this.toLatLon(hit.x, hit.y);
      this.center = ll;
      this.zoomBy(2);
      return;
    }
    this.onSelect?.(hit.items);
  }

  draw() {
    const g = this.ctx;
    if (!this.w) return;
    g.clearRect(0, 0, this.w, this.h);
    g.fillStyle = '#0b1424';
    g.fillRect(0, 0, this.w, this.h);

    if (this.basemap) {
      const a = this.toScreen(this.basemap.north, this.basemap.west);
      const b = this.toScreen(this.basemap.south, this.basemap.east);
      try { g.globalAlpha = 0.9; g.drawImage(this.basemap.image, a.x, a.y, b.x - a.x, b.y - a.y); } finally { g.globalAlpha = 1; }
    }
    this._grid();

    // Incident group halos
    for (const inc of this.incidents) {
      const s = this.toScreen(inc.lat, inc.lon);
      const r = 18 + Math.min(30, inc.count * 4);
      const col = inc.band === 'HIGH' ? '239,68,68' : inc.band === 'MEDIUM' ? '245,158,11' : '34,211,238';
      g.fillStyle = `rgba(${col},0.14)`;
      g.strokeStyle = `rgba(${col},0.8)`;
      g.setLineDash([4, 3]);
      g.beginPath(); g.arc(s.x, s.y, r, 0, Math.PI * 2); g.fill(); g.stroke();
      g.setLineDash([]);
    }

    // Accuracy circles
    const mpp = (lat) => (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** this.zoom;
    for (const m of this.markers) {
      if (!m.accuracyM) continue;
      const rad = m.accuracyM / mpp(m.lat);
      if (rad < 5 || rad > 2000) continue;
      const s = this.toScreen(m.lat, m.lon);
      g.fillStyle = 'rgba(148,163,184,0.08)';
      g.strokeStyle = 'rgba(148,163,184,0.35)';
      g.beginPath(); g.arc(s.x, s.y, rad, 0, Math.PI * 2); g.fill(); g.stroke();
    }

    for (const c of this._clusters()) {
      if (c.items.length > 1) {
        g.fillStyle = '#1e3a5f';
        g.strokeStyle = '#22d3ee';
        g.lineWidth = 2;
        g.beginPath(); g.arc(c.x, c.y, 14, 0, Math.PI * 2); g.fill(); g.stroke();
        g.fillStyle = '#e2e8f0';
        g.font = 'bold 12px system-ui, sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(c.items.length), c.x, c.y);
      } else {
        const m = c.items[0];
        g.fillStyle = m.color || '#22d3ee';
        g.strokeStyle = m.isDemo ? '#f59e0b' : '#0b1424';
        g.lineWidth = m.isDemo ? 2.5 : 2;
        g.beginPath(); g.arc(c.x, c.y, 8, 0, Math.PI * 2); g.fill(); g.stroke();
      }
      g.lineWidth = 1;
    }
    g.textAlign = 'start'; g.textBaseline = 'alphabetic';
  }

  _grid() {
    const g = this.ctx;
    const tl = this.toLatLon(0, 0), br = this.toLatLon(this.w, this.h);
    const degPerPx = (br.lon - tl.lon) / this.w;
    const want = degPerPx * 110;
    const step = GRID_STEPS.slice().reverse().find((s) => s >= want) || GRID_STEPS[0];
    const dec = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
    g.strokeStyle = 'rgba(56,189,248,0.12)';
    g.fillStyle = 'rgba(148,163,184,0.7)';
    g.font = '10px system-ui, sans-serif';
    g.lineWidth = 1;
    for (let lon = Math.floor(tl.lon / step) * step; lon <= br.lon; lon += step) {
      const x = this.toScreen(0, lon).x;
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, this.h); g.stroke();
      g.fillText(`${lon.toFixed(dec)}°`, x + 3, this.h - 4);
    }
    for (let lat = Math.floor(br.lat / step) * step; lat <= tl.lat; lat += step) {
      const y = this.toScreen(lat, this.center.lon).y;
      g.beginPath(); g.moveTo(0, y); g.lineTo(this.w, y); g.stroke();
      g.fillText(`${lat.toFixed(dec)}°`, 4, y - 3);
    }
  }
}
