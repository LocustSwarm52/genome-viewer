// Canvas renderer. The genome is shown as fixed-width lines of bases; only the
// visible lines are drawn and only nearby sequence is fetched, so a 3.1-billion-base
// string scrolls smoothly (a normal scroll bar could not span ~30 million lines).

const FONT = '14px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const LINE_HEIGHT = 20;
const GUTTER = 190; // left column that shows chromosome:position
const fmt = (n) => n.toLocaleString('en-US');
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class GenomeViewer {
  constructor({ canvas, overview, status, genome }) {
    this.canvas = canvas;
    this.overview = overview;
    this.status = status;
    this.genome = genome;
    this.ctx = canvas.getContext('2d');
    this.octx = overview.getContext('2d');
    this.top = 0; // genome position of the first visible line (a multiple of `cols`)
    this.cols = 100;
    this.rows = 30;
    this.charWidth = 8.4;
    this.dpr = 1;
    this.marked = null; // base outlined after a bookmark jump
    this.highlight = null; // { start, end } range shaded after a search hit
    this.buffer = { start: 0, text: '' };
    this.requestId = 0;
    this.#attachEvents();
    this.resize();
  }

  /** Jump so that genome position `pos` sits in the middle of the screen. */
  jumpTo(pos) {
    pos = Math.max(0, Math.min(this.genome.total - 1, Math.floor(pos)));
    this.marked = pos;
    this.top = this.#clampTop(pos - Math.floor(this.rows / 2) * this.cols);
    this.refresh();
  }

  /** Shade the genome range [start, end) and scroll so it sits mid-screen. */
  showMatch(start, end) {
    this.highlight = { start, end };
    this.marked = null;
    this.top = this.#clampTop(start - Math.floor(this.rows / 2) * this.cols);
    this.refresh();
  }

  scrollLines(lines) {
    this.top += lines * this.cols;
    this.refresh();
  }

  resize() {
    this.dpr = window.devicePixelRatio || 1;
    for (const c of [this.canvas, this.overview]) {
      c.width = Math.floor(c.clientWidth * this.dpr);
      c.height = Math.floor(c.clientHeight * this.dpr);
    }
    this.ctx.font = FONT;
    this.charWidth = this.ctx.measureText('M').width;
    this.rows = Math.ceil(this.canvas.clientHeight / LINE_HEIGHT);
    this.cols = Math.max(10, Math.floor((this.canvas.clientWidth - GUTTER - 12) / this.charWidth / 10) * 10);
    this.refresh();
  }

  refresh() {
    this.top = this.#clampTop(this.top);
    this.#draw();
    this.#drawOverview();
    const g = this.genome;
    const c = g.chromosomes[g.chromosomeIndexAt(this.top)];
    this.status.textContent =
      `Genome position ${fmt(this.top + 1)} of ${fmt(g.total)}  ·  ` +
      `${c.name}:${fmt(this.top - c.start + 1)}  ·  ${this.cols} bases per line`;
    this.#ensureData();
  }

  #clampTop(t) {
    const max = Math.floor((this.genome.total - 1) / this.cols) * this.cols;
    return Math.max(0, Math.min(max, Math.floor(t / this.cols) * this.cols));
  }

  async #ensureData() {
    const span = this.rows * this.cols;
    const visibleEnd = Math.min(this.genome.total, this.top + span);
    const b = this.buffer;
    if (this.top >= b.start && visibleEnd <= b.start + b.text.length) return;
    const from = Math.max(0, this.top - span * 2);
    const to = Math.min(this.genome.total, visibleEnd + span * 2);
    const id = ++this.requestId;
    const text = await this.genome.getSlice(from, to);
    if (id !== this.requestId) return; // a newer request replaced this one
    this.buffer = { start: from, text };
    this.#draw();
  }

  #draw() {
    const { ctx, genome, cols, rows, charWidth } = this;
    const w = this.canvas.clientWidth;
    const h = this.canvas.clientHeight;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    const dim = cssVar('--dim');
    const baseColor = { A: cssVar('--A'), C: cssVar('--C'), G: cssVar('--G'), T: cssVar('--T'), N: dim };
    const tint = cssVar('--tint');
    const startColor = cssVar('--start');
    const endColor = cssVar('--end');
    const textColor = cssVar('--text');
    const hitColor = cssVar('--hit');
    const hl = this.highlight;
    const chroms = genome.chromosomes;
    const last = chroms.length - 1;

    for (let r = 0; r < rows; r++) {
      const lineStart = this.top + r * cols;
      if (lineStart >= genome.total) break;
      const y = r * LINE_HEIGHT;
      let ci = genome.chromosomeIndexAt(lineStart);
      let chrom = chroms[ci];

      ctx.globalAlpha = 1;
      ctx.fillStyle = dim;
      ctx.textAlign = 'right';
      ctx.fillText(`${chrom.name}:${fmt(lineStart - chrom.start + 1)}`, GUTTER - 12, y + LINE_HEIGHT / 2);
      ctx.textAlign = 'left';

      const n = Math.min(cols, genome.total - lineStart);
      for (let c = 0; c < n; c++) {
        const pos = lineStart + c;
        while (pos >= chrom.end && ci < last) chrom = chroms[++ci];
        const x = GUTTER + c * charWidth;

        if (hl && pos >= hl.start && pos < hl.end) { ctx.fillStyle = hitColor; ctx.fillRect(x, y, charWidth, LINE_HEIGHT); }
        if (ci % 2) { ctx.fillStyle = tint; ctx.fillRect(x, y, charWidth, LINE_HEIGHT); }
        if (pos === chrom.start) { ctx.fillStyle = startColor; ctx.fillRect(x - 1, y, 3, LINE_HEIGHT); }
        if (pos === chrom.end - 1) { ctx.fillStyle = endColor; ctx.fillRect(x + charWidth - 2, y, 3, LINE_HEIGHT); }
        if (pos === this.marked) { ctx.strokeStyle = textColor; ctx.strokeRect(x, y + 1, charWidth, LINE_HEIGHT - 2); }

        const i = pos - this.buffer.start;
        if (i >= 0 && i < this.buffer.text.length) {
          const ch = this.buffer.text[i];
          const upper = ch.toUpperCase();
          ctx.globalAlpha = ch === upper ? 1 : 0.55; // lowercase = repeat
          ctx.fillStyle = baseColor[upper] || dim;
          ctx.fillText(ch, x, y + LINE_HEIGHT / 2);
          ctx.globalAlpha = 1;
        }
      }
    }
  }

  #drawOverview() {
    const { octx, genome } = this;
    const w = this.overview.clientWidth;
    const h = this.overview.clientHeight;
    octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    octx.clearRect(0, 0, w, h);
    octx.font = '11px system-ui, sans-serif';
    octx.textBaseline = 'middle';
    genome.chromosomes.forEach((c, i) => {
      const x0 = (c.start / genome.total) * w;
      const x1 = (c.end / genome.total) * w;
      octx.fillStyle = cssVar(i % 2 ? '--m1' : '--m2');
      octx.fillRect(x0, 0, Math.max(1, x1 - x0), h);
      if (x1 - x0 > 18) {
        octx.fillStyle = cssVar('--dim');
        octx.fillText(c.name.replace(/^chr/, ''), x0 + 3, h / 2);
      }
    });
    if (this.highlight) {
      octx.fillStyle = '#facc15';
      octx.fillRect((this.highlight.start / genome.total) * w - 1, h - 12, 3, 12);
    }
    octx.fillStyle = '#ef4444';
    octx.fillRect((this.top / genome.total) * w - 1, 0, 2, h);
  }

  #attachEvents() {
    this.canvas.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const lines = Math.sign(ev.deltaY) * Math.max(1, Math.round(Math.abs(ev.deltaY) / LINE_HEIGHT));
      this.scrollLines(lines * (ev.shiftKey ? 1000 : 1));
    }, { passive: false });

    let dragging = false;
    const scrub = (ev) => {
      const rect = this.overview.getBoundingClientRect();
      this.top = ((ev.clientX - rect.left) / rect.width) * this.genome.total;
      this.refresh();
    };
    this.overview.addEventListener('pointerdown', (ev) => {
      dragging = true;
      this.overview.setPointerCapture(ev.pointerId);
      scrub(ev);
    });
    this.overview.addEventListener('pointermove', (ev) => { if (dragging) scrub(ev); });
    this.overview.addEventListener('pointerup', () => { dragging = false; });

    window.addEventListener('keydown', (ev) => {
      if (ev.target instanceof HTMLInputElement) return;
      const steps = { PageDown: this.rows - 1, PageUp: -(this.rows - 1), ArrowDown: 1, ArrowUp: -1 };
      if (ev.key in steps) {
        ev.preventDefault();
        this.scrollLines(steps[ev.key] * (ev.shiftKey ? 1000 : 1));
      }
    });
    // Re-measure whenever the canvas changes size (window resize, layout settling, sidebar changes).
    new ResizeObserver(() => this.resize()).observe(this.canvas);
  }
}
