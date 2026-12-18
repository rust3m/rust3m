// config.json + data/github.json -> profile/cards/*.svg, README.md, README.tr.md ve profile/preview.html
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import subsetFont from 'subset-font';
import * as icons from 'simple-icons';

const here = p => new URL(p, import.meta.url);
const rawCfg = JSON.parse(await readFile(here('./config.json'), 'utf8'));

/* ---------- dil ---------- */
// config.json içindeki { "en": ..., "tr": ... } değerlerinden seçili dili alır.
const localize = (v, lang) => Array.isArray(v) ? v.map(x => localize(x, lang))
  : v && typeof v === 'object' ? ('en' in v && 'tr' in v ? v[lang] : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, localize(x, lang)]))) : v;
const UI = {
  en: { locale: 'en-US', file: 'README.md', about: 'About', stackDir: 'ls ~/tools', stack: 'Tools I use', odoo: 'modules', stats: 'Stats', units: ['commits', 'PRs', 'issues', 'stars', 'repos'], other: 'Other', langs: 'Languages', pct: n => `${n}%`,
    year: 'last 12 months', total: 'contributions', cur: 'current streak', best: 'longest streak', days: n => `${n} ${n === 1 ? 'day' : 'days'}`, projects: 'Projects', projectsDir: 'ls ~/projects' },
  tr: { locale: 'tr-TR', file: 'README.tr.md', about: 'Hakkımda', stackDir: 'ls ~/araclar', stack: 'Kullandığım araçlar', odoo: 'modülleri', stats: 'İstatistikler', units: ['commit', 'PR', 'issue', 'yıldız', 'repo'], other: 'Diğer', langs: 'Diller', pct: n => `%${n}`,
    year: 'son 1 yıl', total: 'toplam katkı', cur: 'güncel seri', best: 'en uzun seri', days: n => `${n} gün`, projects: 'Projeler', projectsDir: 'ls ~/projeler' },
};
let cfg = localize(rawCfg, 'en'), ui = UI.en;

/* ---------- veri ---------- */
function sampleData() {
  const days = [], start = new Date();
  start.setUTCDate(start.getUTCDate() - 364 - start.getUTCDay());
  for (let i = 0, d = start; d <= new Date(); i++, d = new Date(d.getTime() + 864e5)) {
    const count = Math.max(0, Math.round(Math.sin(i * 1.7) * 3 + Math.sin(i / 19) * 3));
    days.push({ date: d.toISOString().slice(0, 10), count, level: Math.min(4, count) });
  }
  return {
    stats: { commits: 240, prs: 18, issues: 9, stars: 12, repos: 8 }, languages: { HTML: 50, JavaScript: 30, CSS: 20 },
    totalContributions: days.reduce((s, d) => s + d.count, 0), days,
  };
}
let data, sample = false;
try { data = JSON.parse(await readFile(here('./data/github.json'), 'utf8')); }
catch (e) { if (e.code !== 'ENOENT') throw e; data = sampleData(); sample = true; }

/* ---------- tema ---------- */
const THEMES = {
  light: { card: '#F2FBF4', border: '#C5E6CD', text: '#06200E', sub: '#4C6B55', accent: '#0B8F37', hot: '#0B8F37', sq: ['#DDEFE1', '#A9E3B8', '#4FC470', '#0B8F37', '#05551F'],
    face: ['#03250E', '#05551F', '#0B8F37', '#5CCB7B', '#BDEBC8'], lang: ['#0B8F37', '#033D16', '#6FD68C', '#5E8F6C', '#A8C9B1'] },
  dark: { card: '#050D07', border: '#12331B', text: '#E6FFEC', sub: '#7FA68A', accent: '#00E03A', hot: '#3DFF6E', sq: ['#0B2012', '#07501C', '#05882B', '#00C736', '#3DFF6E'],
    face: ['#06300F', '#05882B', '#00C736', '#3DFF6E', '#C9FFD6'], lang: ['#00C736', '#B4FFC6', '#07601F', '#E6FFEC', '#5F9970'] },
};
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
function ramp(stops, t) {
  const x = t * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
  const a = hex(stops[i]), b = hex(stops[i + 1]);
  return '#' + a.map((v, k) => Math.round(v + (b[k] - v) * f).toString(16).padStart(2, '0')).join('');
}

/* ---------- yardımcılar ---------- */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n2 = v => +v.toFixed(2);
const hash = s => createHash('sha1').update(s).digest('hex');
const rand = seed => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const sqPath = (x, y, s, r) => {
  const l = n2(s - 2 * r);
  return `M${n2(x + r)} ${n2(y)}h${l}q${r} 0 ${r} ${r}v${l}q0 ${r} ${-r} ${r}h${-l}q${-r} 0 ${-r} ${-r}v${-l}q0 ${-r} ${r} ${-r}z`;
};

const require = createRequire(import.meta.url);
const fontFiles = {};
for (const w of [400, 700]) for (const s of ['latin', 'latin-ext']) {
  fontFiles[`${s}-${w}`] = await readFile(require.resolve(`@fontsource/jetbrains-mono/files/jetbrains-mono-${s}-${w}-normal.woff2`));
}

const LOOP = 12; // saniye
class Card {
  constructor(theme, w, h, title) {
    this.t = THEMES[theme]; this.theme = theme; this.w = w; this.h = h; this.title = title;
    this.body = []; this.css = ''; this.delays = new Set(); this.chars = { 400: new Set(), 700: new Set() };
  }
  add(...s) { this.body.push(...s); }
  // Gecikme sınıfı: kareler dalga dalga gelsin, dosya küçük kalsın.
  d(sec) { const k = Math.round(sec * 20); this.delays.add(k); return `d${k}`; }
  text(x, y, str, { size = 22, fill = this.t.text, bold = false, anchor = 'start', cls = '' } = {}) {
    for (const c of str) this.chars[bold ? 700 : 400].add(c);
    return `<text x="${n2(x)}" y="${n2(y)}" font-size="${size}" fill="${fill}"${bold ? ' font-weight="700"' : ''}${anchor !== 'start' ? ` text-anchor="${anchor}"` : ''}${cls ? ` class="${cls}"` : ''} xml:space="preserve">${esc(str)}</text>`;
  }
  heading(name, note = '') {
    this.add(`<rect x="40" y="35" width="16" height="16" rx="3" fill="${this.t.accent}"/>`, this.text(70, 51, name, { size: 24, bold: true }));
    if (note) this.add(this.text(70 + name.length * 14.4 + 18, 51, note, { size: 20, fill: this.t.sub }));
  }
  sampleLabel() { if (sample) this.add(this.text(this.w - 40, 51, 'Sample data', { size: 18, fill: this.t.sub, anchor: 'end' })); }
  icon(name, cx, cy, size, fill) {
    if (name.startsWith('text:')) {
      return `<rect x="${n2(cx - size / 2)}" y="${n2(cy - size / 2)}" width="${size}" height="${size}" rx="${n2(size / 6)}" fill="none" stroke="${fill}" stroke-width="${n2(size / 14)}"/>` +
        this.text(cx, cy + size * 0.18, name.slice(5), { size: n2(size * 0.5), bold: true, anchor: 'middle', fill });
    }
    const ic = icons['si' + name];
    if (!ic) throw new Error(`simple-icons içinde yok: ${name}`);
    return `<path transform="translate(${n2(cx - size / 2)} ${n2(cy - size / 2)}) scale(${n2(size / 24)})" fill="${fill}" d="${ic.path}"/>`;
  }
  async svg() {
    let faces = '';
    for (const w of [400, 700]) for (const [set, fam] of [['latin', 'J'], ['latin-ext', 'K']]) {
      const isExt = c => c !== 'ı' && c.codePointAt(0) > 0xff && c.codePointAt(0) < 0x250;
      const sub = [...this.chars[w]].filter(c => isExt(c) === (set === 'latin-ext')).join('');
      if (!sub) continue;
      const buf = await subsetFont(fontFiles[`${set}-${w}`], sub, { targetFormat: 'woff2' });
      faces += `@font-face{font-family:${fam};font-weight:${w};src:url(data:font/woff2;base64,${buf.toString('base64')}) format("woff2")}`;
    }
    const delays = [...this.delays].sort((a, b) => a - b).map(k => `.d${k}{animation-delay:${k / 20}s}`).join('');
    // Varsayılan hal bitmiş karttır; animasyon yalnızca hareket serbestse eklenir.
    const css = `${faces}text{font-family:J,K,monospace}.n{opacity:0}@media (prefers-reduced-motion:no-preference){` +
      `.p,.f,.n,.s,.l,.b,.t{animation:x ${LOOP}s both infinite}.p,.b,.t{transform-box:fill-box;transform-origin:center}` +
      `.p{animation-name:p}.f{animation-name:f}.n{animation-name:n}.b{animation-name:b}${delays}` +
      `@keyframes p{0%{opacity:0;transform:scale(0)}2.5%{opacity:1;transform:scale(1.15)}4%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:scale(0)}}` +
      `@keyframes f{0%{opacity:0}4%,88%{opacity:1}91%,100%{opacity:0}}` +
      `@keyframes n{0%{opacity:1}4%,88%{opacity:0}91%,100%{opacity:1}}` +
      `@keyframes b{0%{opacity:0;transform:translateY(-70px)}3%{opacity:1;transform:none}4%{transform:translateY(-5px)}5%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:none}}` +
      `${this.css}}`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${this.w} ${this.h}" width="${this.w}" height="${this.h}" role="img"><title>${esc(this.title)}</title><style>${css}</style>` +
      `<rect x="1" y="1" width="${this.w - 2}" height="${this.h - 2}" rx="18" fill="${this.t.card}" stroke="${this.t.border}" stroke-width="2"/>${this.body.join('')}</svg>`;
  }
}

/* ---------- fotoğraf -> 40x40 ---------- */
const N = 40;
async function faceGrid() {
  const { crop, mask } = cfg.avatar;
  const file = await readFile(here('./avatar.jpg')), meta = await sharp(file).metadata();
  const region = { left: crop.left, top: crop.top, width: crop.size, height: crop.size };
  const lum = await sharp(file).extract(region).resize(N, N, { kernel: 'lanczos3' }).greyscale().raw().toBuffer();
  const poly = `<svg xmlns="http://www.w3.org/2000/svg" width="${meta.width}" height="${meta.height}"><rect width="100%" height="100%" fill="#000"/><polygon fill="#fff" points="${mask.join(' ')}"/></svg>`;
  const full = await sharp(Buffer.from(poly)).png().toBuffer();
  const m = await sharp(full).extract(region).resize(N, N).greyscale().raw().toBuffer();
  const inside = i => m[i] > 127;
  const vals = [...lum].filter((_, i) => inside(i)).sort((a, b) => a - b);
  // Yarı histogram eşitleme: yüz hatları 7 tonda da seçilsin.
  const lo = vals[Math.floor(vals.length * 0.02)], hi = vals[Math.floor(vals.length * 0.97)];
  return [...lum].map((v, i) => {
    if (!inside(i)) return null;
    const lin = Math.min(1, Math.max(0, (v - lo) / (hi - lo)));
    const rank = vals.findIndex(x => x >= v) / vals.length;
    return Math.min(6, Math.floor((lin * 0.5 + rank * 0.5) * 7));
  });
}
const face = await faceGrid();

// 5x7 piksel yazı tipi
const FONT = {
  A: '01110 10001 10001 11111 10001 10001 10001', B: '11110 10001 10001 11110 10001 10001 11110', C: '01111 10000 10000 10000 10000 10000 01111',
  D: '11110 10001 10001 10001 10001 10001 11110', E: '11111 10000 10000 11110 10000 10000 11111', F: '11111 10000 10000 11110 10000 10000 10000',
  G: '01111 10000 10000 10011 10001 10001 01111', H: '10001 10001 10001 11111 10001 10001 10001', I: '11111 00100 00100 00100 00100 00100 11111',
  J: '00111 00010 00010 00010 00010 10010 01100', K: '10001 10010 10100 11000 10100 10010 10001', L: '10000 10000 10000 10000 10000 10000 11111',
  M: '10001 11011 10101 10101 10001 10001 10001', N: '10001 11001 10101 10011 10001 10001 10001', O: '01110 10001 10001 10001 10001 10001 01110',
  P: '11110 10001 10001 11110 10000 10000 10000', Q: '01110 10001 10001 10001 10101 10010 01101', R: '11110 10001 10001 11110 10100 10010 10001',
  S: '01111 10000 10000 01110 00001 00001 11110', T: '11111 00100 00100 00100 00100 00100 00100', U: '10001 10001 10001 10001 10001 10001 01110',
  V: '10001 10001 10001 10001 10001 01010 00100', W: '10001 10001 10001 10101 10101 11011 10001', X: '10001 01010 00100 00100 00100 01010 10001',
  Y: '10001 01010 00100 00100 00100 00100 00100', Z: '11111 00001 00010 00100 01000 10000 11111', 3: '11110 00001 00001 01110 00001 00001 11110',
};

/* ---------- kartlar ---------- */
const C = {};

C.header = theme => {
  const c = new Card(theme, 1280, 420, `${cfg.name} - ${cfg.role}`), { t } = c;
  const pitch = 8.8, s = 7.4, ox = 40, oy = 34;
  const shades = Array.from({ length: 7 }, (_, i) => ramp(t.face, i / 6));
  let empty = '';
  const groups = new Map();
  face.forEach((v, i) => {
    const x = i % N, y = (i / N) | 0, p = sqPath(ox + x * pitch, oy + y * pitch, s, 1.5);
    if (v === null) { empty += p; return; }
    const key = `${(x + (N - 1 - y)) >> 1}|${v}`;
    groups.set(key, (groups.get(key) ?? '') + p);
  });
  c.add(`<path d="${empty}" fill="${t.sq[0]}"/>`);
  for (const [key, p] of groups) {
    const [g, v] = key.split('|').map(Number);
    c.add(`<path class="f ${c.d(0.2 + g * 0.05)}" fill="${shades[v]}" d="${p}"/>`);
  }

  const name = cfg.name.toUpperCase(), cols = name.length * 6 + 1, rows = 9;
  const x0 = 440, np = Math.min(800 / cols, 26), ns = np * 0.84, y0 = 60 + (234 - rows * np) / 2;
  const lit = new Set();
  [...name].forEach((ch, k) => {
    if (!FONT[ch]) throw new Error(`Piksel yazı tipinde yok: ${ch}`);
    FONT[ch].split(' ').forEach((r, y) => [...r].forEach((b, x) => b === '1' && lit.add(`${1 + k * 6 + x},${y + 1}`)));
  });
  const rnd = rand(42), noise = [], on = [];
  let base = '', clip = '';
  for (let x = 0; x < cols; x++) for (let y = 0; y < rows; y++) {
    const p = sqPath(x0 + x * np, y0 + y * np, ns, 3), dl = c.d(1 + x * 0.05 + y * 0.015);
    base += p;
    const lv = rnd() < 0.45 ? 0 : 1 + Math.floor(rnd() * 3);
    if (lv) noise.push(`<path class="n ${dl}" fill="${t.sq[lv]}" d="${p}"/>`);
    if (lit.has(`${x},${y}`)) { clip += p; on.push(`<path class="p ${dl}" fill="${t.accent}" d="${p}"/>`); }
  }
  c.css += `.s{animation-name:s;animation-timing-function:ease-in-out}@keyframes s{0%,36%{transform:translateX(0)}52%,100%{transform:translateX(1120px)}}`;
  c.add(`<defs><clipPath id="c"><path d="${clip}"/></clipPath><linearGradient id="g"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient></defs>`,
    `<path d="${base}" fill="${t.sq[0]}"/>`, ...noise, ...on,
    `<g clip-path="url(#c)"><rect class="s" x="220" y="40" width="200" height="280" fill="url(#g)"/></g>`,
    c.text(x0, 336, cfg.role, { size: 28, bold: true }),
    `<rect x="${x0}" y="360" width="13" height="13" rx="3" fill="${t.accent}"/>`, c.text(x0 + 24, 374, cfg.location, { fill: t.sub }));
  return c;
};

C.about = theme => {
  const step = 52, top = 108, n = cfg.about.length, len = (n - 1) * step;
  const c = new Card(theme, 1280, top + n * step, `${ui.about}: ${cfg.about.map(a => a.message).join('; ')}`), { t } = c;
  c.heading('about', 'git log --graph');
  c.css += `.l{animation-name:l;animation-timing-function:linear;stroke-dasharray:${len}}@keyframes l{0%{stroke-dashoffset:${len}}${n2(n * 0.35 / LOOP * 100)}%,88%{stroke-dashoffset:0;opacity:1}91%,99%{stroke-dashoffset:0;opacity:0}100%{stroke-dashoffset:${len};opacity:0}}`;
  c.add(`<path class="l ${c.d(0.3)}" d="M52 ${top}v${len}" stroke="${t.accent}" stroke-width="3" fill="none"/>`);
  cfg.about.forEach((a, i) => {
    const y = top + i * step, cls = c.d(0.3 + i * 0.35), W = 13.2;
    let x = 88;
    c.add(`<rect class="p ${cls}" x="43" y="${y - 9}" width="18" height="18" rx="4" fill="${i ? t.accent : t.card}" stroke="${t.accent}" stroke-width="3"/>`);
    let row = c.text(x, y + 8, hash(a.message).slice(0, 7), { fill: t.sub });
    x += 8 * W;
    if (!i) { row += c.text(x, y + 8, '(HEAD -> main)', { fill: t.hot, bold: true }); x += 15 * W; }
    row += c.text(x, y + 8, a.message, { bold: !i }) + c.text(1240, y + 8, a.date, { size: 20, fill: t.sub, anchor: 'end' });
    c.add(`<g class="f ${cls}">${row}</g>`);
  });
  return c;
};

C.stack = theme => {
  const cols = 8, gap = 14, s = n2((1200 - gap * (cols - 1)) / cols), rows = Math.ceil(cfg.stack.length / cols);
  const c = new Card(theme, 1280, Math.round(84 + rows * (s + gap) + 22), `${ui.stack}: ${cfg.stack.map(x => x[0]).join(', ')}`), { t } = c;
  c.heading('stack', ui.stackDir);
  c.css += `.t{animation-name:t}@keyframes t{0%{opacity:0;transform:scaleX(0)}4%,88%{opacity:1;transform:none}91%,100%{opacity:0;transform:scaleX(0)}}`;
  cfg.stack.forEach(([label, icon], i) => {
    const x = n2(40 + (i % cols) * (s + gap)), y = n2(84 + ((i / cols) | 0) * (s + gap));
    const box = `<rect x="${x}" y="${y}" width="${s}" height="${s}" rx="14" fill="${t.sq[0]}"`;
    c.add(`${box}/><g class="t ${c.d(0.2 + i * 0.12)}">${box} stroke="${t.sq[1]}" stroke-width="2"/>` +
      c.icon(icon, x + s / 2, y + s * 0.4, 52, t.hot) + c.text(x + s / 2, y + s - 22, label, { size: 18, anchor: 'middle' }) + '</g>');
  });
  return c;
};

C.odoo = theme => {
  const { versions, modules } = cfg.odoo, gap = 16, w = (1200 - gap) / 2, h = 92, rows = Math.ceil(modules.length / 2);
  const c = new Card(theme, 1280, 84 + rows * (h + gap) + 20, `Odoo ${versions.join(', ')} ${ui.odoo}: ${modules.map(m => `${m.name} (${m.text})`).join('; ')}`), { t } = c;
  c.heading('odoo', 'ls ~/addons');
  versions.forEach((v, i) => {
    const x = 1240 - (versions.length - i) * 74 + 10;
    c.add(`<g class="p ${c.d(0.2 + i * 0.2)}"><rect x="${x}" y="26" width="64" height="34" rx="8" fill="${t.accent}"/>${c.text(x + 32, 50, v, { size: 20, bold: true, anchor: 'middle', fill: t.card })}</g>`);
  });
  modules.forEach((m, i) => {
    const x = 40 + (i % 2) * (w + gap), y = 84 + ((i / 2) | 0) * (h + gap);
    c.add(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="${t.sq[0]}"/>`);
    for (let k = 0; k < 3; k++) c.add(`<rect class="p ${c.d(0.3 + i * 0.2 + k * 0.1)}" x="${x + 20}" y="${y + 19 + k * 19}" width="15" height="15" rx="3" fill="${t.sq[k + 2]}"/>`);
    c.add(`<g class="f ${c.d(0.5 + i * 0.2)}">${c.text(x + 54, y + 38, m.name, { size: 22, bold: true })}${c.text(x + 54, y + 69, m.text, { size: 20, fill: t.sub })}${c.text(x + w - 20, y + 38, m.version, { size: 20, bold: true, fill: t.hot, anchor: 'end' })}</g>`);
  });
  return c;
};

C.stats = theme => {
  const items = ['commits', 'prs', 'issues', 'stars', 'repos'].map((k, i) => [ui.units[i], data.stats[k]]);
  const c = new Card(theme, 630, 440, `${ui.stats}: ${items.map(([k, v]) => `${v} ${k}`).join(', ')}`), { t } = c;
  c.heading('stats');
  c.sampleLabel();
  const MAX = 9, bw = 82, step = 29, floor = 376, gap = (550 - 5 * bw) / 4;
  const top = Math.log(Math.max(10, ...items.map(i => i[1])) + 1);
  items.forEach(([label, v], i) => {
    const x = n2(40 + i * (bw + gap)), k = v > 0 ? Math.max(1, Math.round(Math.log(v + 1) / top * MAX)) : 0;
    c.add(`<rect x="${x}" y="${floor}" width="${bw}" height="5" rx="2" fill="${t.sq[1]}"/>`);
    for (let b = 0; b < k; b++) c.add(`<rect class="b ${c.d(0.2 + i * 0.15 + b * 0.14)}" x="${x}" y="${floor - (b + 1) * step}" width="${bw}" height="24" rx="5" fill="${ramp(t.sq.slice(1), (b + 1) / MAX)}"/>`);
    c.add(c.text(x + bw / 2, floor - k * step - 14, v.toLocaleString(ui.locale), { size: 26, bold: true, anchor: 'middle', cls: `f ${c.d(0.4 + i * 0.15 + k * 0.14)}` }),
      c.text(x + bw / 2, floor + 34, label, { size: 19, fill: t.sub, anchor: 'middle' }));
  });
  return c;
};

C.languages = theme => {
  let list = Object.entries(data.languages).sort((a, b) => b[1] - a[1]);
  if (list.length > 5) list = [...list.slice(0, 4), [ui.other, list.slice(4).reduce((s, l) => s + l[1], 0)]];
  const total = list.reduce((s, l) => s + l[1], 0);
  // En büyük kalan yöntemi: kareler tam 100 etsin.
  const raw = list.map(([name, size]) => ({ name, pct: size / total * 100, n: Math.floor(size / total * 100) }));
  let left = total ? 100 - raw.reduce((s, l) => s + l.n, 0) : 0;
  for (const l of [...raw].sort((a, b) => (b.pct - b.n) - (a.pct - a.n))) if (left-- > 0) l.n++;
  const c = new Card(theme, 630, 440, `${ui.langs}: ${raw.map(l => `${l.name} ${ui.pct(l.n)}`).join(', ')}`), { t } = c;
  c.heading('languages');
  c.sampleLabel();
  let k = 0;
  raw.forEach((l, i) => {
    for (let j = 0; j < l.n; j++, k++) {
      const box = `x="${40 + (k % 10) * 32}" y="${84 + ((k / 10) | 0) * 32}" width="27" height="27" rx="5"`;
      c.add(`<rect ${box} fill="${t.sq[0]}"/><rect class="p ${c.d(0.2 + k * 0.025)}" ${box} fill="${t.lang[i]}"/>`);
    }
    const y = 108 + i * 58;
    c.add(`<g class="f ${c.d(0.4 + i * 0.4)}"><rect x="392" y="${y - 15}" width="18" height="18" rx="4" fill="${t.lang[i]}"/>${c.text(422, y, l.name, { size: 21, bold: true })}${c.text(422, y + 25, ui.pct(l.n), { size: 19, fill: t.sub })}</g>`);
  });
  return c;
};

const trDate = opts => d => new Intl.DateTimeFormat(ui.locale, { ...opts, timeZone: 'UTC' }).format(new Date(d));
const fmtDay = trDate({ day: 'numeric', month: 'short' }), fmtMonth = trDate({ month: 'short' });
C.streak = theme => {
  const { days } = data;
  let best = [0, -1], run = 0;
  days.forEach((d, i) => { run = d.count > 0 ? run + 1 : 0; if (run > best[0]) best = [run, i]; });
  // Bugün henüz katkı yoksa seri dünden sayılır.
  let end = days.length - 1;
  if (days[end].count === 0) end--;
  let cur = 0;
  while (end - cur >= 0 && days[end - cur].count > 0) cur++;
  const range = (n, i) => !n ? '' : n === 1 ? fmtDay(days[i].date) : `${fmtDay(days[i - n + 1].date)} - ${fmtDay(days[i].date)}`;
  const c = new Card(theme, 1280, 330, `${ui.year}: ${data.totalContributions} ${ui.total}, ${ui.cur} ${ui.days(cur)}, ${ui.best} ${ui.days(best[0])}`), { t } = c;
  c.heading('streak', ui.year);
  c.sampleLabel();
  const off = new Date(days[0].date).getUTCDay(), weeks = Math.ceil((days.length + off) / 7), p = 870 / weeks, s = p * 0.82, y0 = 126;
  const marks = [], byWeek = new Map();
  let month = -1, lastX = -99;
  days.forEach((d, i) => {
    const w = ((i + off) / 7) | 0, r = (i + off) % 7, x = 40 + w * p, y = y0 + r * p, m = new Date(d.date).getUTCMonth();
    if (m !== month) {
      if (month !== -1 && x - lastX > 48 && x < 880) { c.add(c.text(x, y0 - 14, fmtMonth(d.date), { size: 17, fill: t.sub })); lastX = x; }
      month = m;
    }
    const key = `${w}|${d.level}`;
    byWeek.set(key, (byWeek.get(key) ?? '') + sqPath(x, y, s, 2.5));
    if (i <= best[1] && i > best[1] - best[0]) marks.push([x, y]);
  });
  for (const [key, path] of byWeek) {
    const [w, l] = key.split('|').map(Number);
    c.add(`<path ${l ? `class="f ${c.d(0.1 + w * 0.03)}" ` : ''}fill="${t.sq[l]}" d="${path}"/>`);
  }
  const pace = Math.min(0.2, 2.5 / Math.max(1, marks.length));
  marks.forEach(([x, y], i) => c.add(`<path class="p ${c.d(2 + i * pace)}" d="${sqPath(x, y, s, 2.5)}" fill="${t.sq[4]}" stroke="${t.text}" stroke-width="2"/>`));
  [[data.totalContributions, ui.total, ''], [ui.days(cur), ui.cur, range(cur, end)], [ui.days(best[0]), ui.best, range(best[0], best[1])]].forEach(([v, label, note], i) => {
    const y = 108 + i * 78;
    c.add(`<g class="f ${c.d(0.5 + i * 0.4)}">${c.text(950, y, String(v), { size: 32, bold: true, fill: t.hot })}${c.text(950, y + 27, label + (note ? ` · ${note}` : ''), { size: 17, fill: t.sub })}</g>`);
  });
  return c;
};

C.projects = theme => {
  const c = new Card(theme, 1280, 86, ui.projects), rnd = rand(7);
  c.heading('projects', ui.projectsDir);
  for (let i = 0; i < 24; i++) c.add(`<rect class="p ${c.d(0.2 + i * 0.07)}" x="${752 + i * 20.5}" y="35" width="16" height="16" rx="3" fill="${c.t.sq[Math.floor(rnd() * 5)]}"/>`);
  return c;
};

function wrap(str, max) {
  const lines = [''];
  for (const word of str.split(' ')) {
    const next = `${lines.at(-1)} ${word}`.trim();
    if (next.length <= max) lines[lines.length - 1] = next; else lines.push(word);
  }
  return lines;
}
cfg.projects.forEach((_, i) => {
  C[`project-${i + 1}`] = theme => {
    const p = cfg.projects[i];
    const c = new Card(theme, 630, 270, `${p.name}: ${p.description}`), { t } = c, lines = wrap(p.description, 41);
    if (lines.length > 3) throw new Error(`Açıklama çok uzun: ${p.name}`);
    const bits = parseInt(hash(p.name).slice(0, 7), 16);
    for (let k = 0; k < 15; k++) c.add(`<rect class="p ${c.d(0.2 + i * 0.1 + k * 0.05)}" x="${518 + (k % 5) * 15}" y="${30 + ((k / 5) | 0) * 15}" width="12" height="12" rx="2.5" fill="${t.sq[(bits >> k) & 1 ? 3 : k % 3]}"/>`);
    const cls = k => `f ${c.d(0.3 + i * 0.1 + k * 0.25)}`;
    c.add(c.text(40, 60, p.name, { size: 28, bold: true, cls: cls(0) }));
    lines.forEach((l, k) => c.add(c.text(40, 108 + k * 31, l, { fill: t.sub, cls: cls(1 + k) })));
    let x = 40, foot = '';
    if (p.language) {
      foot += `<circle cx="48" cy="224" r="8" fill="${t.accent}"/>${c.text(66, 231, p.language, { size: 19 })}`;
      x = 66 + p.language.length * 11.4 + 24;
    }
    for (const tag of p.tags) {
      const w = tag.length * 10.8 + 24;
      foot += `<rect x="${n2(x)}" y="207" width="${n2(w)}" height="34" rx="8" fill="${t.sq[0]}" stroke="${t.border}"/>${c.text(x + 12, 230, tag, { size: 18, fill: t.sub })}`;
      x += w + 10;
    }
    c.add(`<g class="${cls(3)}">${foot}</g>`);
    return c;
  };
});

cfg.links.forEach((_, i) => {
  C[`link-${i + 1}`] = theme => {
    const l = cfg.links[i];
    const c = new Card(theme, 300, 88, l.name), w = 56 + l.name.length * 14.4, x = (300 - w) / 2;
    c.add(`<g class="p ${c.d(0.2 + i * 0.2)}">${c.icon(l.icon, x + 20, 44, 36, c.t.hot)}${c.text(x + 56, 52, l.name, { size: 24, bold: true })}</g>`);
    return c;
  };
});

C.footer = theme => {
  const c = new Card(theme, 1280, 190, 'git push origin main: Everything up-to-date'), { t } = c, n = 50;
  c.add(c.text(40, 58, '$', { size: 24, bold: true, fill: t.accent }), c.text(68, 58, 'git push origin main', { size: 24, bold: true }));
  for (let i = 0; i < n; i++) {
    const box = `x="${40 + i * 24}" y="84" width="19.5" height="19.5" rx="4"`;
    c.add(`<rect ${box} fill="${t.sq[0]}"/><rect class="p ${c.d(0.4 + i * 0.05)}" ${box} fill="${ramp(t.sq.slice(1), i / (n - 1))}"/>`);
  }
  c.add(c.text(40, 150, 'Everything up-to-date', { fill: t.sub, cls: `f ${c.d(3.1)}` }));
  return c;
};

/* ---------- yaz ---------- */
await rm(here('./cards/'), { recursive: true, force: true });
const link = (url, inner) => `<a href="${esc(url)}">${inner}</a>`;
let preview = '';
for (const lang of Object.keys(UI)) {
  ui = UI[lang];
  cfg = localize(rawCfg, lang);
  const dir = `profile/cards/${lang}/`, alt = {};
  await mkdir(here(`../${dir}`), { recursive: true });
  for (const [name, make] of Object.entries(C)) for (const theme of ['light', 'dark']) {
    const card = make(theme), svg = await card.svg();
    alt[name] = card.title;
    await sharp(Buffer.from(svg)).metadata(); // bozuk SVG burada hata verir
    await writeFile(here(`../${dir}${name}-${theme}.svg`), svg);
  }
  const pic = (n, w) => `<picture><source media="(prefers-color-scheme: dark)" srcset="${dir}${n}-dark.svg"><img src="${dir}${n}-light.svg" width="${w}" alt="${esc(alt[n])}"></picture>`;
  const projects = cfg.projects.map((p, i) => link(p.url, pic(`project-${i + 1}`, '49%')));
  const blocks = [pic('header', '100%'), pic('about', '100%'), pic('stack', '100%'), pic('odoo', '100%'), `${pic('stats', '49%')}\n${pic('languages', '49%')}`, pic('streak', '100%'), pic('projects', '100%')];
  for (let i = 0; i < projects.length; i += 2) blocks.push(projects.slice(i, i + 2).join('\n'));
  blocks.push(cfg.links.map((l, i) => link(l.url, pic(`link-${i + 1}`, '23%'))).join('\n'), pic('footer', '100%'));
  // README ziyaretçinin ülkesini bilemez; dil, üstteki linkle seçilir.
  const url = f => `https://github.com/${cfg.username}/${cfg.username}/blob/main/${f}`;
  const langs = lang === 'en' ? `<b>English</b> · ${link(url(UI.tr.file), 'Türkçe')}` : `${link(`https://github.com/${cfg.username}`, 'English')} · <b>Türkçe</b>`;
  const html = `<p align="right">${langs}</p>\n\n${blocks.map(b => `<p align="center">\n${b}\n</p>`).join('\n\n')}`;
  await writeFile(here(`../${ui.file}`), `<!-- Bu dosyayı profile/render.mjs üretir; değişiklik için profile/config.json dosyasını düzenle. -->\n\n${html}\n`);
  for (const theme of ['dark', 'light']) preview += `<section class="${theme}">${html.replace(/<source[^>]*>/g, '').replaceAll('-light.svg', `-${theme}.svg`).replaceAll('profile/cards/', 'cards/')}</section>`;
}
await writeFile(here('./preview.html'), `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>README önizleme</title><style>body{margin:0}section{padding:24px 12px}p{max-width:846px;margin:0 auto 16px;font:16px/1.5 system-ui}img{max-width:100%;vertical-align:middle}.dark{background:#0d1117;color:#f0f6fc}.dark a{color:#4493f8}.light{background:#fff}</style>${preview}</html>`);
console.log(`${Object.keys(C).length * 4} kart yazıldı${sample ? ' (Sample data)' : ''}.`);
