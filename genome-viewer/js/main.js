import { TwoBitGenome } from './twobit.js';
import { GenomeViewer } from './viewer.js';
import { findMatch, parsePattern } from './search.js';

const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');

/** Turn "chr7:55,000,000", "chrX" or "1234567" into a genome position (or null). */
function parsePosition(genome, text) {
  const t = text.trim().replace(/,/g, '');
  const m = t.match(/^(chr\w+)(?::(\d+))?$/i);
  if (m) {
    const chrom = genome.chromosomes.find((c) => c.name.toLowerCase() === m[1].toLowerCase());
    return chrom ? chrom.start + (m[2] ? Number(m[2]) - 1 : 0) : null;
  }
  return /^\d+$/.test(t) ? Number(t) - 1 : null;
}

function buildBookmarks(genome, viewer) {
  const list = $('bookmarks');
  list.replaceChildren();
  for (const c of genome.chromosomes) {
    const row = document.createElement('div');
    row.className = 'row';
    row.title = `${fmt(c.end - c.start)} bases`;
    const label = document.createElement('span');
    label.textContent = c.name;
    const start = document.createElement('button');
    start.textContent = 'Start';
    start.className = 'start';
    start.onclick = () => viewer.jumpTo(c.start);
    const end = document.createElement('button');
    end.textContent = 'End';
    end.className = 'end';
    end.onclick = () => viewer.jumpTo(c.end - 1);
    row.append(label, start, end);
    list.append(row);
  }
}

function setupFind(genome, viewer) {
  const input = $('find');
  const status = $('findStatus');
  const progress = $('findProgress');
  const stop = $('findStop');
  let controller = null;
  let last = null; // the match we are currently on

  async function run(backward) {
    const parsed = parsePattern(input.value);
    if (!parsed.ok) { status.textContent = parsed.error; return; }
    const both = $('both').checked;
    const key = `${parsed.pattern}|${both}`;
    const shown = parsed.pattern.length > 24 ? `${parsed.pattern.slice(0, 24)}… (${fmt(parsed.pattern.length)} bases)` : parsed.pattern;
    // Same query as last time: continue from the current match. New query: start at the top of the screen.
    let from = viewer.top;
    if (last && last.key === key) from = backward ? last.start : last.start + 1;

    controller?.abort();
    const mine = (controller = new AbortController());
    progress.value = 0;
    progress.hidden = false;
    stop.hidden = false;
    status.textContent = 'Searching…';
    try {
      const hit = await findMatch(genome, parsed.pattern, {
        from, backward, bothStrands: both, signal: mine.signal, onProgress: (f) => { progress.value = f; },
      });
      if (mine !== controller) return;
      if (!hit) {
        last = null;
        status.textContent = `No match for ${shown} in the whole genome.`;
        return;
      }
      last = { key, start: hit.start };
      viewer.showMatch(hit.start, hit.end);
      const c = genome.chromosomes[genome.chromosomeIndexAt(hit.start)];
      status.textContent =
        `${c.name}:${fmt(hit.start - c.start + 1)}–${fmt(hit.end - c.start)}` +
        (hit.strand === '-' ? ' (reverse strand)' : '') + (hit.wrapped ? ' · wrapped around the genome' : '');
    } catch (err) {
      if (mine !== controller) return;
      status.textContent = err.name === 'AbortError' ? 'Search stopped.' : `Search failed: ${err.message}`;
    } finally {
      if (mine === controller) { progress.hidden = true; stop.hidden = true; }
    }
  }

  $('findNext').onclick = () => run(false);
  $('findPrev').onclick = () => run(true);
  stop.onclick = () => controller?.abort();
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); run(ev.shiftKey); }
    if (ev.key === 'Escape') controller?.abort();
  });
  window.addEventListener('keydown', (ev) => { // Ctrl/Cmd+F opens this search instead of the browser's
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'f') {
      ev.preventDefault();
      input.focus();
      input.select();
    }
  });
}

function showViewer(genome, label) {
  $('welcome').hidden = true;
  $('app').hidden = false;
  $('source').textContent = label;
  const viewer = new GenomeViewer({
    canvas: $('view'), overview: $('overview'), status: $('status'), genome,
  });
  buildBookmarks(genome, viewer);
  const go = () => {
    const pos = parsePosition(genome, $('goto').value);
    if (pos !== null) viewer.jumpTo(pos);
  };
  $('go').onclick = go;
  $('goto').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(); });
  setupFind(genome, viewer);
}

async function openFile(file) {
  if (!file) return;
  const message = $('message');
  try {
    const genome = await TwoBitGenome.open(file, (t) => { message.textContent = t; });
    showViewer(genome, file.name);
  } catch (err) {
    message.textContent = `Could not open file: ${err.message}`;
  }
}

$('file').addEventListener('change', (ev) => openFile(ev.target.files[0]));

$('demo').addEventListener('click', async () => {
  try {
    const res = await fetch('demo/demo.2bit');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    openFile(new File([await res.blob()], 'demo.2bit (synthetic)'));
  } catch (err) {
    $('message').textContent = `Could not load the demo: ${err.message}`;
  }
});

const welcome = $('welcome');
window.addEventListener('dragover', (ev) => { ev.preventDefault(); welcome.classList.add('hover'); });
window.addEventListener('dragleave', () => welcome.classList.remove('hover'));
window.addEventListener('drop', (ev) => {
  ev.preventDefault();
  welcome.classList.remove('hover');
  openFile(ev.dataTransfer.files[0]);
});
