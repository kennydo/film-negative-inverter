const $ = (s) => document.querySelector(s);
const MAX_SIDE = 2400; // keeps slider response quick on phones

const view = $('#view');
const ctx = view.getContext('2d');
let source = document.createElement('canvas'); // the negative as photographed
let pixels, levels, base = null;
let mode = 'color', picking = false, showNegative = false, queued = false;

const luma = (r, g, b) => Math.round(0.299 * r + 0.587 * g + 0.114 * b);
const say = (text) => { $('#status').textContent = text; };

function load(file) {
  say('Opening photo…');
  const img = new Image();
  const url = URL.createObjectURL(file);
  img.onload = () => {
    const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    source.width = Math.round(img.width * scale);
    source.height = Math.round(img.height * scale);
    source.getContext('2d').drawImage(img, 0, 0, source.width, source.height);
    URL.revokeObjectURL(url);
    base = null;
    $('#intro').hidden = true;
    $('#editor').hidden = false;
    say('');
    refresh();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    say('This file could not be opened. Try a JPEG or PNG photo.');
  };
  img.src = url;
}

// Re-read the source after it changes, then measure its tonal range.
function refresh() {
  view.width = source.width;
  view.height = source.height;
  pixels = source.getContext('2d').getImageData(0, 0, source.width, source.height);
  measure();
  render();
}

// Find the darkest and lightest values per channel, ignoring the outer 15%
// (usually backlight, sprocket holes or fingers) and 0.5% outliers.
function measure() {
  const { width: w, height: h, data } = pixels;
  const hist = [0, 1, 2, 3].map(() => new Uint32Array(256)); // r, g, b, luma
  let count = 0;
  for (let y = Math.floor(h * 0.15); y < h * 0.85; y += 2) {
    for (let x = Math.floor(w * 0.15); x < w * 0.85; x += 2) {
      const i = (y * w + x) * 4;
      const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
      hist[0][r]++; hist[1][g]++; hist[2][b]++; hist[3][luma(r, g, b)]++;
      count++;
    }
  }
  const percentile = (bins, p) => {
    let total = 0;
    for (let v = 0; v < 256; v++) {
      total += bins[v];
      if (total >= count * p) return v;
    }
    return 255;
  };
  levels = hist.map((bins) => [percentile(bins, 0.005), percentile(bins, 0.995)]);
}

function makeTable(channel) {
  const gamma = 2 ** -Number($('#bright').value);
  let [lo, hi] = mode === 'simple' ? [0, 255] : levels[channel];
  // A sampled film edge is the negative's clearest point, so it becomes black.
  if (base && mode !== 'simple') hi = base[channel];
  const range = Math.max(1, hi - lo);
  return Uint8ClampedArray.from({ length: 256 }, (_, v) =>
    255 * Math.min(1, Math.max(0, (hi - v) / range)) ** gamma);
}

function render() {
  if (showNegative || picking) return ctx.putImageData(pixels, 0, 0);
  const out = ctx.createImageData(pixels.width, pixels.height);
  const src = pixels.data, dst = out.data;
  const tables = (mode === 'bw' ? [3, 3, 3] : [0, 1, 2]).map(makeTable);
  for (let i = 0; i < src.length; i += 4) {
    const grey = mode === 'bw' ? luma(src[i], src[i + 1], src[i + 2]) : null;
    for (let c = 0; c < 3; c++) dst[i + c] = tables[c][grey ?? src[i + c]];
    dst[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
}

function schedule() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}

function transform(rotate) {
  const next = document.createElement('canvas');
  next.width = rotate ? source.height : source.width;
  next.height = rotate ? source.width : source.height;
  const c = next.getContext('2d');
  if (rotate) { c.translate(next.width, 0); c.rotate(Math.PI / 2); }
  else { c.translate(next.width, 0); c.scale(-1, 1); }
  c.drawImage(source, 0, 0);
  source = next;
  refresh();
}

function setPicking(on) {
  picking = on;
  $('#pick').setAttribute('aria-pressed', on);
  say(on ? 'Tap the blank film between or beside frames.' : '');
  render();
}

view.addEventListener('click', (e) => {
  if (!picking) return;
  const box = view.getBoundingClientRect();
  const x = Math.round((e.clientX - box.left) * view.width / box.width);
  const y = Math.round((e.clientY - box.top) * view.height / box.height);
  const patch = source.getContext('2d')
    .getImageData(Math.max(0, x - 4), Math.max(0, y - 4), 9, 9).data;
  const sum = [0, 0, 0];
  let n = 0;
  for (let i = 0; i < patch.length; i += 4) {
    if (!patch[i + 3]) continue; // outside the image
    for (let c = 0; c < 3; c++) sum[c] += patch[i + c];
    n++;
  }
  const rgb = sum.map((s) => s / n);
  base = [...rgb, luma(...rgb)];
  setPicking(false);
});

document.querySelectorAll('input[type=file]').forEach((input) =>
  input.addEventListener('change', () => {
    if (input.files[0]) load(input.files[0]);
    input.value = ''; // allow picking the same file again
  }));

$('#modes').addEventListener('click', (e) => {
  if (!e.target.dataset.mode) return;
  mode = e.target.dataset.mode;
  for (const b of $('#modes').children) b.setAttribute('aria-pressed', b === e.target);
  render();
});

$('#bright').addEventListener('input', schedule);
$('#rotate').addEventListener('click', () => transform(true));
$('#flip').addEventListener('click', () => transform(false));
$('#pick').addEventListener('click', () => setPicking(!picking));
$('#compare').addEventListener('click', () => {
  showNegative = !showNegative;
  $('#compare').setAttribute('aria-pressed', showNegative);
  render();
});

$('#save').addEventListener('click', () => {
  // Always export the positive, whatever is on screen.
  const wasNegative = showNegative;
  showNegative = picking = false;
  $('#pick').setAttribute('aria-pressed', false);
  $('#compare').setAttribute('aria-pressed', false);
  if (wasNegative) say('');
  render();
  view.toBlob(async (blob) => {
    const file = new File([blob], `positive-${Date.now()}.jpg`, { type: 'image/jpeg' });
    if (navigator.canShare?.({ files: [file] })) {
      try { return await navigator.share({ files: [file] }); }
      catch (err) { if (err.name === 'AbortError') return; } // otherwise download
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }, 'image/jpeg', 0.92);
});
