# 🧬 Genome Viewer

View the **entire human genome as one continuous string**, with bookmarks that jump to the **start and end of every chromosome**. It runs completely in your browser: there is nothing to install, nothing is uploaded, and the genome file is read in small slices, so the full ~3.1-billion-base genome never has to fit in memory.

**Live demo:** https://locustswarm52.github.io/genome-viewer/ *(after you enable GitHub Pages; see "Deploying" below)*

![Screenshot of the viewer on the synthetic demo genome](docs/screenshot.png)

## Features

- The whole genome as a single scrollable string (chr1 → chr22, X, Y, M).
- **Start / End bookmarks** for each chromosome. A blue bar marks the first base and a pink bar the last; alternating shading shows where one chromosome ends and the next begins.
- A to-scale overview strip of the whole genome: click or drag to jump anywhere.
- **Find (Ctrl+F) for any sequence**: type any run of A, C, G, T of any length (up to 1,000,000 bases), press Enter for the next match and Shift+Enter for the previous one. It searches both strands by default, wraps around the genome, and highlights the match.
- A go-to box that accepts `chr7:55,000,000`, `chrX`, or an absolute position.
- Bases are colour-coded. `N` (unknown base) is grey and lowercase letters (soft-masked repeats) are dimmer.
- Light and dark themes (follows your system setting).

## Using it

1. Open the page and click **Try the demo** to explore with a small *synthetic* genome (random bases, not real DNA), or:
2. Download the human reference genome in 2bit format (about 800 MB) from UCSC:
   `https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/hg38.2bit`
3. Choose or drag that file onto the page. Indexing takes a few seconds.

### Searching

Press **Ctrl+F** (⌘F on Mac) or click the search box. Case, spaces and line breaks are ignored, and a pasted FASTA header is skipped. Matches never span two chromosomes, and `N` (unknown) positions never match. Without a hit nearby, a search has to read the whole file, which takes from tens of seconds to a couple of minutes on the full genome; a progress bar shows how far it is and **Stop** (or Esc) cancels it.

Controls: mouse wheel, PgUp/PgDn and arrow keys scroll; hold **Shift** to go 1000× faster.

The genome file is **not** part of this repository and is never uploaded: your browser reads it directly from your disk.

## How it works

- `js/twobit.js` reads the UCSC `.2bit` format. Each base takes 2 bits, so the position of any base in the file can be computed directly and read with a byte-range slice. Separate lists mark runs of `N` and lowercase repeats.
- `js/viewer.js` draws only the visible lines on a `<canvas>` and fetches nearby sequence on demand. A normal scrollbar can't span 3.1 billion bases (about 30 million lines is more than a browser can lay out), so scrolling is handled by the viewer itself.
- `js/search.js` scans the genome in chunks, overlapping each chunk by the pattern length so matches that straddle a chunk edge are found, and searches the reverse complement too.
- `js/main.js` wires up the file picker, demo, bookmarks, go-to box and search.

Only chr1–22, X, Y and M are shown; alternate and unplaced contigs in the file are skipped.

## Development

Requires Node 20+ for the tests. The site itself is plain HTML/CSS/JavaScript with no build step.

```bash
npm test          # unit tests for the 2bit reader
npm run demo      # regenerate demo/demo.2bit
npm run serve     # serve the site at http://localhost:8000
```

The tests build small `.2bit` files (both byte orders) and check that every base, `N` run and lowercase run is read back exactly, including across chromosome boundaries, and that search finds matches across chunk edges, on the reverse strand, backward, and with wrap-around, and never across chromosomes.

## Deploying (GitHub Pages)

Repository **Settings → Pages → Build and deployment**: set *Source* to "Deploy from a branch", choose branch `main` and folder `/ (root)`, then save. The site appears at `https://<your-username>.github.io/<repo-name>/` within a minute or two.

## Data and attribution

The human reference genome (GRCh38/hg38) is distributed by the [UCSC Genome Browser](https://hgdownload.soe.ucsc.edu/goldenPath/hg38/bigZips/). The 2bit format is described in the [UCSC format FAQ](https://genome.ucsc.edu/FAQ/FAQformat.html#format7).

## Roadmap

Layers planned on top of this viewer: gene annotations (what each gene codes for), then a worked example around eye-colour variants.

## License

MIT, see [LICENSE](LICENSE).
