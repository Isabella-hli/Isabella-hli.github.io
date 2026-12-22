const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const chineseNumber = n => ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n - 1] ?? String(n);
const FIGURE_NOTE = /^\s*\[(?:几何图|图形无法辨认)\][^\n]*$/gmu;
const WORK_HEIGHT = { example: { 基础: 90, 中档: 120, 提升: 150 }, practice: { 基础: 115, 中档: 150, 提升: 190 } };
const KATEX_OPTIONS = { throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml', macros: { '\\arc': '\\overset{\\frown}{#1}', '\\pgram': '\\mathord{\\text{▱}}' } };

export const MATH_UNICODE = {
  '∠': '\\angle', '△': '\\triangle', '⊙': '\\odot', '▱': '\\pgram', '°': '^\\circ', '◦': '^\\circ', '√': '\\surd', 'π': '\\pi',
  '≌': '\\cong', '≅': '\\cong', '∽': '\\backsim', '∼': '\\sim', '⊥': '\\perp', '∥': '\\parallel', '≤': '\\le',
  '≥': '\\ge', '≠': '\\ne', '±': '\\pm', '×': '\\times', '÷': '\\div', '∵': '\\because', '∴': '\\therefore',
  '≈': '\\approx', '∈': '\\in', 'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'θ': '\\theta', '⌒': '\\frown', '−': '-',
};
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

export function normalizeMath(value) {
  return String(value).replace(/\\(?:[A-Za-z]+|[^])/gu, command => command === '\\parallelogram' ? '\\pgram' : command)
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/gu, digits => `^{${[...digits].map(char => SUPERSCRIPTS.indexOf(char)).join('')}}`)
    .replace(/[∠△⊙▱°◦√π≌≅∽∼⊥∥≤≥≠±×÷∵∴≈∈αβγθ⌒−]/gu, char => `${MATH_UNICODE[char]} `);
}

export function stemText(value) {
  return String(value ?? '').replace(/\r\n?/gu, '\n').replace(FIGURE_NOTE, '')
    .replace(/\[图[：:]\s*([^\]\n]*)\]/gu, (_, description) => `图：${description.trim()}`);
}

// Scan both row and cell boundaries without treating escaped or mathematical pipes as structure.
function splitTopLevel(text, delimiter, unescapePipes = false) {
  const parts = [];
  const starts = [0];
  let buffer = '';
  let math = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char === '\\' && i + 1 < text.length) {
      const next = text[++i];
      if (!math && (next === '(' || next === '[')) math = next === '(' ? '\\)' : '\\]';
      else if (math === `\\${next}`) math = '';
      buffer += next === '|' && !math && unescapePipes ? '|' : `\\${next}`;
    } else if (char === '$' && (!math || math === '$' || math === '$$')) {
      const token = text[i + 1] === '$' ? '$$' : '$';
      if (!math) math = token;
      else if (math === token) math = '';
      buffer += token;
      i += token.length - 1;
    } else {
      const width = !math ? delimiter(text, i) : 0;
      if (width) {
        parts.push(buffer);
        buffer = '';
        i += width - 1;
        starts.push(i + 1);
      } else buffer += char;
    }
  }
  if (math) return null;
  parts.push(buffer);
  return { parts, starts };
}

function pipeRow(line, enclosed = false) {
  const text = line.trim();
  const split = splitTopLevel(text, (source, i) => source[i] === '|' ? 1 : 0, true);
  if (!split || split.parts.length < 2) return null;
  const firstPipe = text.startsWith('|');
  const lastPipe = split.starts.at(-1) === text.length;
  if (enclosed && (!firstPipe || !lastPipe)) return null;
  const cells = split.parts.map(cell => cell.trim());
  if (firstPipe) cells.shift();
  if (lastPipe) cells.pop();
  return cells.length ? cells : null;
}

const isSeparator = cells => cells?.length > 0 && cells.every(cell => /^:?-{3,}:?$/u.test(cell));
const tableAlign = cells => cells.map(cell => cell.startsWith(':') && cell.endsWith(':') ? 'center' : cell.endsWith(':') ? 'right' : 'left');

function mergedTable(line) {
  const split = splitTopLevel(line, (source, i) => {
    const br = source[i] === '<' ? /^<br\s*\/?>/iu.exec(source.slice(i)) : null;
    if (br) return br[0].length;
    return (source[i] === '；' || source[i] === ';') && /^\s*\|/u.test(source.slice(i + 1)) ? 1 : 0;
  });
  if (!split || split.parts.length < 3) return null;
  const { parts, starts } = split;
  // At most one introductory segment; the inner table must have its own header and separator.
  const at = isSeparator(pipeRow(parts[1], true)) ? 0 : 1;
  const header = pipeRow(parts[at], true);
  const separator = pipeRow(parts[at + 1] ?? '', true);
  if (!header || separator?.length !== header.length || !isSeparator(separator)) return null;
  const blocks = [];
  let labelled = false;
  if (at) {
    const intro = pipeRow(parts[0]);
    if (intro) {
      if (!parts[0].trim().startsWith('|') || intro.length !== 2 || !intro.every(Boolean)) return null;
      blocks.push({ kind: 'labelled', label: intro[0], value: intro[1] });
      labelled = true;
    } else if (parts[0].trim()) blocks.push({ kind: 'text', value: parts[0] });
  }
  const rows = [];
  let end = at + 2;
  for (; end < parts.length; end += 1) {
    let row = pipeRow(parts[end], true);
    // Only an extra empty cell at the end of the known outer row can be its closing pipe.
    const finalRow = end === parts.length - 1 || !pipeRow(parts[end + 1], true);
    if (labelled && finalRow && row?.length === header.length + 1 && row.at(-1) === '') row = row.slice(0, -1);
    if (!row || row.length !== header.length || isSeparator(row)) break;
    rows.push(row);
  }
  if (!rows.length) return null;
  blocks.push({ kind: 'table', header, align: tableAlign(separator), rows });
  if (labelled && end === parts.length - 1 && parts[end].trim() === '|') end += 1;
  if (end < parts.length) blocks.push({ kind: 'text', value: line.slice(starts[end]) });
  return blocks;
}

export function splitStemBlocks(value) {
  const lines = String(value).replace(/\r\n?/gu, '\n').split('\n');
  const blocks = [];
  let text = [];
  const flush = () => { if (text.length) { blocks.push({ kind: 'text', value: text.join('\n') }); text = []; } };
  for (let i = 0; i < lines.length; i += 1) {
    const merged = mergedTable(lines[i]);
    if (merged) {
      flush();
      blocks.push(...merged);
      // A repeated outer label plus explicit empty continuation cells is structural evidence,
      // but only next to a recovered nested table, never for arbitrary pipe-delimited prose.
      const rows = [];
      for (let j = i + 1; j < lines.length; j += 1) {
        const row = pipeRow(lines[j], true);
        if (!row || row.length < 3 || isSeparator(row) || (rows.length && (row.length !== rows[0].length || (row[0] && row[0] !== rows[0][0])))) break;
        rows.push(row);
      }
      if (rows.length >= 2 && rows[0][0] && rows.some(row => row[0] === '')) {
        blocks.push({ kind: 'table', header: null, align: rows[0].map(() => 'left'), rows });
        i += rows.length;
      }
      continue;
    }
    const header = pipeRow(lines[i]);
    const separator = i + 1 < lines.length ? pipeRow(lines[i + 1]) : null;
    if (!header || separator?.length !== header.length || !isSeparator(separator)) {
      text.push(lines[i]);
      continue;
    }
    flush();
    const align = tableAlign(separator);
    const rows = [];
    i += 1;
    while (i + 1 < lines.length) {
      const row = pipeRow(lines[i + 1]);
      if (!row || row.length !== header.length) break;
      rows.push(row);
      i += 1;
    }
    blocks.push({ kind: 'table', header, align, rows });
  }
  flush();
  return blocks;
}

function splitMath(value) {
  const segments = [];
  let buffer = '';
  let i = 0;
  while (i < value.length) {
    const char = value[i];
    if (char === '\\' && value[i + 1] === '$') { buffer += '$'; i += 2; continue; }
    if (char !== '$') { buffer += char; i += 1; continue; }
    const display = value[i + 1] === '$';
    const open = display ? 2 : 1;
    const close = display ? value.indexOf('$$', i + 2) : value.indexOf('$', i + 1);
    if (close < 0) { buffer += value.slice(i); break; }
    if (buffer) segments.push({ kind: 'text', value: buffer });
    buffer = '';
    segments.push({ kind: display ? 'display' : 'math', value: value.slice(i + open, close) });
    i = close + open;
  }
  if (buffer) segments.push({ kind: 'text', value: buffer });
  return segments;
}

function createRenderer(katex) {
  const math = (tex, display = false) => {
    const normalized = normalizeMath(tex);
    const body = display && /\\\\|&/u.test(normalized) && !/\\begin\{/u.test(normalized) ? `\\begin{aligned}${normalized}\\end{aligned}` : normalized;
    try { return katex.renderToString(body, { ...KATEX_OPTIONS, displayMode: display }); }
    catch { return `<code class="math-error">${esc(tex)}</code>`; }
  };
  const rich = (value, { paragraphs = false, trim = true } = {}) => {
    const normalized = String(value ?? '').replace(/\r\n?/gu, '\n');
    return splitMath(trim ? normalized.trim() : normalized).map(segment => {
      if (segment.kind === 'text') return esc(segment.value).replace(/\n/gu, paragraphs ? '<br>' : ' ');
      if (segment.kind === 'math') return math(segment.value);
      return `<div class="h-display">${math(segment.value, true)}</div>`;
    }).join('');
  };
  return { math, rich };
}

export function renderRichText(value, katex, options) {
  return createRenderer(katex).rich(value, options);
}

const ANCHORS = {
  right: [7, 4, 'start'], 'above right': [5, -5, 'start'], above: [0, -7, 'middle'], 'above left': [-5, -5, 'end'],
  left: [-7, 4, 'end'], 'below left': [-5, 13, 'end'], below: [0, 15, 'middle'], 'below right': [5, 13, 'start'],
};

function anchorFor(dx, dy) {
  if (Math.hypot(dx, dy) < 1e-6) return 'above right';
  const sector = Math.round(((Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360 / 45) % 8;
  return ['right', 'above right', 'above', 'above left', 'left', 'below left', 'below', 'below right'][sector];
}

const GREEK = { alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', theta: 'θ', pi: 'π', angle: '∠', circ: '°', varphi: 'φ', phi: 'φ', omega: 'ω', lambda: 'λ', mu: 'μ' };
const plainMath = tex => String(tex).replace(/\^\s*\{?\\circ\}?/gu, '°').replace(/\\([A-Za-z]+)/gu, (_, word) => GREEK[word] ?? '').replace(/[{}\\]/gu, '').trim();

function pointLabel(name, x, y, anchor) {
  const m = /^([A-Za-z])_?([0-9]?)('*)$/u.exec(name);
  if (!m) return '';
  const [dx, dy, align] = ANCHORS[anchor] ?? ANCHORS['above right'];
  const sub = m[2] ? `<tspan dy="3" font-size="9">${m[2]}</tspan>` : '';
  return `<text x="${(x + dx).toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${align}" class="fig-label">${m[1]}${sub}${m[3] ? `<tspan${m[2] ? ' dy="-3"' : ''}>${m[3].replace(/'/gu, '′')}</tspan>` : ''}</text>`;
}

export function figureSvg(figure) {
  const points = Array.isArray(figure?.points) ? figure.points.filter(point => point && typeof point.name === 'string' && Number.isFinite(point.x) && Number.isFinite(point.y)) : [];
  if (!points.length) return '';
  const byName = new Map(points.map(point => [point.name, point]));
  const circles = (figure.circles || []).filter(circle => byName.has(circle?.center) && (byName.has(circle.through) || circle.radius > 0));
  const radiusOf = circle => (byName.has(circle.through)
    ? Math.hypot(byName.get(circle.through).x - byName.get(circle.center).x, byName.get(circle.through).y - byName.get(circle.center).y)
    : circle.radius);
  const xs = points.map(point => point.x);
  const ys = points.map(point => point.y);
  for (const circle of circles) {
    const c = byName.get(circle.center);
    const r = radiusOf(circle);
    xs.push(c.x - r, c.x + r);
    ys.push(c.y - r, c.y + r);
  }
  const axes = figure.axes && [figure.axes.xmin, figure.axes.xmax, figure.axes.ymin, figure.axes.ymax].every(Number.isFinite) ? figure.axes : null;
  if (axes) { xs.push(axes.xmin, axes.xmax); ys.push(axes.ymin, axes.ymax); }
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const size = Math.max(Math.max(...xs) - minX, maxY - Math.min(...ys), 0.5);
  const scale = Math.min(60, 190 / size);
  const pad = 26;
  const width = (Math.max(...xs) - minX) * scale + pad * 2;
  const height = (maxY - Math.min(...ys)) * scale + pad * 2;
  const X = x => (x - minX) * scale + pad;
  const Y = y => (maxY - y) * scale + pad;
  const parts = [];
  if (axes) {
    if (axes.grid) {
      for (let x = Math.ceil(axes.xmin); x <= axes.xmax; x += 1) parts.push(`<line x1="${X(x)}" y1="${Y(axes.ymin)}" x2="${X(x)}" y2="${Y(axes.ymax)}" class="fig-grid"/>`);
      for (let y = Math.ceil(axes.ymin); y <= axes.ymax; y += 1) parts.push(`<line x1="${X(axes.xmin)}" y1="${Y(y)}" x2="${X(axes.xmax)}" y2="${Y(y)}" class="fig-grid"/>`);
    }
    const ex = X(axes.xmax) + 10;
    const ey = Y(axes.ymax) - 10;
    parts.push(`<line x1="${X(axes.xmin) - 10}" y1="${Y(0)}" x2="${ex}" y2="${Y(0)}" class="fig-line"/><polygon points="${ex},${Y(0)} ${ex - 7},${Y(0) - 3} ${ex - 7},${Y(0) + 3}" class="fig-fill"/><text x="${ex + 4}" y="${Y(0) + 4}" class="fig-label">x</text>`);
    parts.push(`<line x1="${X(0)}" y1="${Y(axes.ymin) + 10}" x2="${X(0)}" y2="${ey}" class="fig-line"/><polygon points="${X(0)},${ey} ${X(0) - 3},${ey + 7} ${X(0) + 3},${ey + 7}" class="fig-fill"/><text x="${X(0) + 6}" y="${ey + 4}" class="fig-label">y</text>`);
  }
  for (const circle of circles) {
    const c = byName.get(circle.center);
    parts.push(`<circle cx="${X(c.x).toFixed(1)}" cy="${Y(c.y).toFixed(1)}" r="${(radiusOf(circle) * scale).toFixed(1)}" class="fig-line"/>`);
  }
  for (const segment of figure.segments || []) {
    const a = byName.get(segment?.from);
    const b = byName.get(segment?.to);
    if (a && b) parts.push(`<line x1="${X(a.x).toFixed(1)}" y1="${Y(a.y).toFixed(1)}" x2="${X(b.x).toFixed(1)}" y2="${Y(b.y).toFixed(1)}" class="${segment.style === 'dashed' || segment.dashed ? 'fig-aux' : 'fig-line'}"/>`);
  }
  const unit = (from, to) => {
    const dx = X(to.x) - X(from.x);
    const dy = Y(to.y) - Y(from.y);
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
  };
  for (const mark of figure.rightAngles || []) {
    const o = byName.get(mark?.at);
    const a = byName.get(mark?.from);
    const b = byName.get(mark?.to);
    if (!o || !a || !b) continue;
    const u = unit(o, a);
    const v = unit(o, b);
    const ox = X(o.x);
    const oy = Y(o.y);
    parts.push(`<polyline points="${ox + u.x * 8},${oy + u.y * 8} ${ox + (u.x + v.x) * 8},${oy + (u.y + v.y) * 8} ${ox + v.x * 8},${oy + v.y * 8}" class="fig-thin"/>`);
  }
  for (const mark of figure.angles || []) {
    const o = byName.get(mark?.at);
    const a = byName.get(mark?.from);
    const b = byName.get(mark?.to);
    if (!o || !a || !b) continue;
    const ox = X(o.x);
    const oy = Y(o.y);
    let start = Math.atan2(Y(a.y) - oy, X(a.x) - ox);
    let sweep = ((Math.atan2(Y(b.y) - oy, X(b.x) - ox) - start) + 4 * Math.PI) % (2 * Math.PI);
    if (sweep > Math.PI) { start += sweep; sweep = 2 * Math.PI - sweep; }
    const r = 13;
    const end = start + sweep;
    parts.push(`<path d="M${(ox + Math.cos(start) * r).toFixed(1)},${(oy + Math.sin(start) * r).toFixed(1)} A${r},${r} 0 0 1 ${(ox + Math.cos(end) * r).toFixed(1)},${(oy + Math.sin(end) * r).toFixed(1)}" class="fig-thin"/>`);
    if (mark.label) {
      const mid = start + sweep / 2;
      parts.push(`<text x="${(ox + Math.cos(mid) * 25).toFixed(1)}" y="${(oy + Math.sin(mid) * 25 + 4).toFixed(1)}" text-anchor="middle" class="fig-small">${esc(plainMath(mark.label))}</text>`);
    }
  }
  const cx = points.reduce((sum, point) => sum + point.x, 0) / points.length;
  const cy = points.reduce((sum, point) => sum + point.y, 0) / points.length;
  for (const point of points) {
    if (point.dot) parts.push(`<circle cx="${X(point.x).toFixed(1)}" cy="${Y(point.y).toFixed(1)}" r="2.2" class="fig-fill"/>`);
    if (point.label === false) continue;
    let pos = point.pos;
    if (!ANCHORS[pos]) {
      const circle = circles.find(item => item.center !== point.name && Math.abs(Math.hypot(point.x - byName.get(item.center).x, point.y - byName.get(item.center).y) - radiusOf(item)) < 0.05 * radiusOf(item));
      const origin = circle ? byName.get(circle.center) : { x: cx, y: cy };
      pos = anchorFor(point.x - origin.x, point.y - origin.y);
    }
    parts.push(pointLabel(point.name, X(point.x), Y(point.y), pos));
  }
  return `<svg class="h-figure-svg" viewBox="0 0 ${width.toFixed(1)} ${height.toFixed(1)}" width="${width.toFixed(0)}" height="${height.toFixed(0)}" role="img" aria-label="几何示意图（按识别坐标重绘）">${parts.join('')}</svg>`;
}

function knowledgeBlocks(blocks, r) {
  const out = [];
  let items = [];
  const flush = () => { if (items.length) { out.push(`<ul class="h-points">${items.join('')}</ul>`); items = []; } };
  for (const block of Array.isArray(blocks) ? blocks : []) {
    if (!block || typeof block !== 'object') continue;
    if (block.type === 'defn') {
      const conditions = (block.conditions || []).map(item => `<li>${r.rich(item)}</li>`).join('');
      items.push(`<li><strong>${r.rich(block.name)}：</strong>${r.rich(block.body)}${conditions ? `<ul class="h-conditions">${conditions}</ul>` : ''}</li>`);
    } else if (block.type === 'thm' || block.type === 'prop') {
      const proof = (block.proof || []).map(item => `<li>${r.rich(item)}</li>`).join('');
      items.push(`<li><strong>${r.rich(block.name)}：</strong>${r.rich(block.body)}${block.idea ? `<p><span class="h-tag green">思路</span>${r.rich(block.idea)}</p>` : ''}${proof ? `<ol class="h-steps">${proof}</ol>` : ''}</li>`);
    } else if (block.type === 'list') {
      for (const item of block.items || []) items.push(`<li>${r.rich(item)}</li>`);
    } else {
      flush();
      if (block.type === 'formula') {
        out.push(`<div class="h-formula">${block.name ? `<div class="h-formula-name">${r.rich(block.name)}</div>` : ''}<div class="h-display">${r.math(String(block.latex ?? ''), true)}</div>${block.condition ? `<div class="h-formula-condition">适用条件　${r.rich(block.condition)}</div>` : ''}</div>`);
      } else if (block.type === 'note') {
        out.push(`<p><span class="h-tag orange">易错提醒</span>${r.rich(block.text)}</p>`);
      } else if (block.type === 'table') {
        const header = (block.header || []).map((cell, index) => `<th scope="col" class="h-table-${block.align?.[index] ?? 'left'}">${r.rich(cell)}</th>`).join('');
        const rows = (block.rows || []).map(row => `<tr>${row.map((cell, index) => `<td class="h-table-${block.align?.[index] ?? 'left'}">${r.rich(cell)}</td>`).join('')}</tr>`).join('');
        out.push(`<div class="h-knowledge-table">${block.name ? `<div class="h-formula-name">${r.rich(block.name)}</div>` : ''}<table class="h-table"><thead><tr>${header}</tr></thead><tbody>${rows}</tbody></table></div>`);
      } else {
        out.push(`<p>${r.rich(block.text, { paragraphs: true })}</p>`);
      }
    }
  }
  flush();
  return out.join('');
}

function sourceLine(problem) {
  if (problem.manual) return '来源：老师手动补充';
  const page = problem.page ? ` · 第 ${problem.page} 页` : '';
  return `出处：${problem.sourceName || '资料'}${page}${problem.revised ? ' · 老师修订题面' : ' · 原文引用'}`;
}

const IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/gif']);
const FIGURE_MARKER = /\[(图\d{1,3})\]/gu;

function imageTag(image, className) {
  if (!image || !IMAGE_MIMES.has(image.mime) || typeof image.data !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/u.test(image.data)) return '';
  const width = Number.isInteger(image.width) && image.width > 0 ? ` style="max-width:min(100%,${Math.min(image.width, 600)}px)"` : '';
  return `<img class="${className}" src="data:${image.mime};base64,${image.data}" alt="原题插图"${width}>`;
}

export function stemHtml(problem, r) {
  const images = new Map((Array.isArray(problem.images) ? problem.images : []).map(image => [image?.id, image]));
  const side = [];
  const kept = [];
  for (const line of stemText(problem.stem).split('\n')) {
    const ids = [...line.matchAll(FIGURE_MARKER)].map(match => match[1]);
    if (ids.length && !line.replace(FIGURE_MARKER, '').trim()) side.push(...ids);
    else kept.push(line);
  }
  const cellHtml = value => value.split(/(\[图\d{1,3}\])/u).map(part => {
    const marker = /^\[(图\d{1,3})\]$/u.exec(part);
    return marker ? imageTag(images.get(marker[1]), 'h-inline-figure') : r.rich(part, { paragraphs: true, trim: false });
  }).join('');
  const text = splitStemBlocks(kept.join('\n').trim()).map(block => {
    if (block.kind === 'text') return cellHtml(block.value);
    if (block.kind === 'labelled') return `<p><strong>${cellHtml(block.label)}：</strong>${cellHtml(block.value)}</p>`;
    const rowHtml = (cells, tag) => `<tr>${cells.map((cell, index) => `<${tag}${tag === 'th' ? ' scope="col"' : ''} class="h-table-${block.align[index]}">${cellHtml(cell)}</${tag}>`).join('')}</tr>`;
    const head = block.header ? `<thead>${rowHtml(block.header, 'th')}</thead>` : '';
    return `<table class="h-table">${head}<tbody>${block.rows.map(row => rowHtml(row, 'td')).join('')}</tbody></table>`;
  }).join('');
  const svg = problem.figure ? figureSvg(problem.figure) : '';
  const graphics = svg || side.map(id => imageTag(images.get(id), 'h-figure-img')).join('');
  return `<div class="h-stem">${text}</div>${graphics ? `<div class="h-figure">${graphics}</div>` : ''}`;
}

export function renderStemHtml(problem, katex) {
  return stemHtml(problem, createRenderer(katex));
}

function problemHtml(problem, num, teacher, r) {
  const title = teacher && typeof problem.solution?.title === 'string' ? problem.solution.title.trim() : '';
  const labelText = title || (problem.label && !/^(?:例题?|练习?|题目)$/u.test(problem.label) ? problem.label : '');
  const label = labelText ? `<span class="h-qlabel">${r.rich(labelText)}</span>` : '';
  const parts = [`<div class="h-qhead"><span class="h-qnum">${num}</span>${label}<span class="h-level">${esc(problem.level)}</span></div>`, `<div class="h-qbody">${stemHtml(problem, r)}</div>`];
  if (!teacher) {
    parts.push(`<div class="h-work h-work-${WORK_HEIGHT[problem.role]?.[problem.level] ?? 120}" aria-hidden="true"></div>`);
  } else {
    parts.push(`<div class="h-source">${esc(sourceLine(problem))}</div>`);
    const s = problem.solution;
    const solLabel = s?.origin === 'review' ? 'AI 复核重写 · 请核对' : s?.origin === 'resolved-ai' ? 'AI 独立重解 · 已采纳' : 'AI 草稿 · 请核对';
    if (s && (s.steps?.length || s.intro || s.answer)) {
      if (s.analysis) parts.push(`<p><span class="h-tag orange">分析</span>${r.rich(s.analysis)}</p>`);
      parts.push(`<div class="h-solution"><div class="h-solution-head"><strong>解答</strong><span>${solLabel}</span></div>${s.intro ? `<p class="h-solution-intro">${r.rich(s.intro)}</p>` : ''}${s.steps?.length ? `<ol class="h-steps">${s.steps.map(step => `<li>${r.rich(step)}</li>`).join('')}</ol>` : ''}${s.answer ? `<p><strong>答案</strong>　${r.rich(s.answer)}</p>` : ''}</div>`);
      if (s.summary) parts.push(`<p><span class="h-tag blue">方法小结</span>${r.rich(s.summary)}</p>`);
      for (const caution of s.cautions || []) parts.push(`<p><span class="h-tag orange">易错提醒</span>${r.rich(caution)}</p>`);
    } else if (problem.sourceSolution) {
      parts.push(`<div class="h-solution"><div class="h-solution-head"><strong>解答</strong><span>资料原解答</span></div><p>${r.rich(problem.sourceSolution.replace(FIGURE_MARKER, ''), { paragraphs: true })}</p></div>`);
    }
    const review = problem.review;
    if (review && (review.status === 'conflict' || review.status === 'resolved-source')) {
      const title = review.status === 'conflict' ? '答案冲突 · 请老师裁决' : '复核记录 · 已采用原答案';
      const source = review.sourceAnswer ? r.rich(review.sourceAnswer) : '（无）';
      const independent = review.independentAnswer ? r.rich(review.independentAnswer) : '（无）';
      const note = review.note ? r.rich(review.note) : (review.status === 'conflict' ? '模型独立重解与原答案不一致，请核对后再采用。' : '已保留原答案，未采纳 AI 独立重解。');
      parts.push(`<div class="h-conflict${review.status === 'resolved-source' ? ' h-conflict-resolved' : ''}"><div class="h-conflict-head">${title}</div><p><span>原答案</span>${source}</p><p><span>AI 独立重解</span>${independent}</p><p class="h-conflict-note">${note}</p></div>`);
    } else if (review?.note) {
      parts.push(`<p class="h-reviewnote"><strong>复核</strong>　${r.rich(review.note)}</p>`);
    }
  }
  return `<section class="h-problem" data-problem="${esc(problem.id)}">${parts.join('')}</section>`;
}

export function renderHandoutHtml(doc, version, katex) {
  const teacher = version === 'teacher';
  const r = createRenderer(katex);
  const lessons = Array.isArray(doc?.lessons) ? doc.lessons : [];
  const out = [`<header class="h-title"><h1>${r.rich(doc.topic)}</h1><p class="h-subtitle">${lessons.length}课时讲义</p><p class="h-meta">${esc(doc.author || '栗子老师')} 编写　${teacher ? '教师版 · AI 草稿待核对' : '学生版'}</p><p class="h-meta">知识讲解 · 例题示范 · 分层练习</p></header>`];
  if (teacher) {
    out.push(`<p class="h-draft"><strong>AI 草稿说明</strong>　题目引用自资料原文（老师修订处已标注）；知识讲解与解答由${esc(doc.model || '模型')}整理，数学正确性与图形对应关系须逐题核对后再使用。</p>`);
    if (doc.warnings?.length) out.push(`<div class="h-warnings"><strong>生成提示</strong><ul>${doc.warnings.map(item => `<li>${r.rich(item)}</li>`).join('')}</ul></div>`);
  }
  let exampleNo = 0;
  let practiceNo = 0;
  const byRole = items => [...items.filter(problem => problem.role === 'example'), ...items.filter(problem => problem.role === 'practice')];
  const emit = problem => problemHtml(problem, problem.role === 'example' ? `例${++exampleNo}` : `练${++practiceNo}`, teacher, r);
  lessons.forEach((lesson, lessonIndex) => {
    out.push(`<h2 class="h-lesson">第${chineseNumber(lessonIndex + 1)}课时　${r.rich(lesson.title)}</h2>`);
    if (lesson.goal) out.push(`<p><span class="h-tag green">本课目标</span>${r.rich(lesson.goal)}</p>`);
    if (teacher && lesson.duration) out.push(`<p class="h-muted">课时时长　${esc(lesson.duration)} 分钟</p>`);
    const sections = Array.isArray(lesson.sections) ? lesson.sections : [];
    const problems = Array.isArray(lesson.problems) ? lesson.problems : [];
    let topicNo = 0;
    sections.forEach((section, sectionIndex) => {
      topicNo += 1;
      out.push(`<h3 class="h-topic">${chineseNumber(topicNo)}、${r.rich(section.title)}</h3>`);
      if (section.intro) out.push(`<p><span class="h-tag green">这一节学什么</span>${r.rich(section.intro)}</p>`);
      out.push(`<div class="h-zhishi">知识讲解</div>${knowledgeBlocks(section.blocks, r)}`);
      for (const problem of byRole(problems.filter(item => item.topic === sectionIndex))) out.push(emit(problem));
    });
    const loose = problems.filter(problem => !Number.isInteger(problem.topic) || problem.topic < 0 || problem.topic >= sections.length);
    for (const [role, heading] of [['example', '例题示范'], ['practice', '分层练习']]) {
      const items = loose.filter(problem => problem.role === role);
      if (!items.length) continue;
      topicNo += 1;
      out.push(`<h3 class="h-topic">${chineseNumber(topicNo)}、${heading}</h3>`);
      for (const problem of items) out.push(emit(problem));
    }
    topicNo += 1;
    out.push(`<h3 class="h-topic">${chineseNumber(topicNo)}、本课时小结</h3><ul class="h-points">${(lesson.summary || []).map(item => `<li>${r.rich(item)}</li>`).join('')}</ul>`);
  });
  return `<article class="h-paper ${teacher ? 'teacher' : 'student'}"><div class="h-running"><span>${r.rich(doc.topic)}　${esc(doc.author || '栗子老师')}</span><span>${teacher ? '教师版 · AI 草稿待核对' : '学生版'}</span></div><div class="h-columns"><div class="h-main">${out.join('')}</div><aside class="h-notes" aria-label="笔记与订正"><span>笔记与订正</span></aside></div></article>`;
}

