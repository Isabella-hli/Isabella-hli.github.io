const MAX_BLOCK_TEXT = 1500;
const MAX_SOLUTION_TEXT = 4000;
const MAX_KNOWLEDGE_TEXT = 4000;
const MAX_BLOCKS_PER_SOURCE = 150;
const MAX_BLOCKS = 500;
export const DIGEST_LIMIT = 80000;

const markerPattern = /^\s*(?:【|\[)?\s*(典例|即学即练|例题?|练习(?:题)?|习题|变式(?:题)?|题目|练)\s*(?:[0-9一二三四五六七八九十]+\s*(?:】|\])?\s*[:：.、]?|(?:】|\])?\s*[:：.、])\s*/u;
const solutionPattern = /^\s*(?:【\s*(?:解答|解析|详解|点睛|分析|答案|解)\s*】|\[?\s*(?:解答|解析|详解|点睛|分析|答案|解)\s*\]?\s*(?:[:：]|\s+|$))/u;
const bracketSolution = /^\s*【(?:解答|解析|详解|点睛|分析|答案|解)】/u;
const numberedPattern = /^\s*(\d{1,2})\s*[．.]\s*(?!\d)/u;
const pagePattern = /^\s*\[第\s*(\d+)\s*页\]\s*$/u;
const topicHeading = /^\s*(?:知识点|题型|考点)\s*[0-9０-９一二三四五六七八九十]+\s*\S/u;
const drillHeading = /^\s*[一二三四五六七八九十]+、\s*[^\s，。；]{0,8}题\s*$/u;
const sectionPattern = /^\s*(?:知识讲解|知识梳理|知识回顾|知识点|[一二三四五六七八九十]+\s*[、．.])/u;
const figureLine = /^\s*\[图\d+\]\s*$/u;
const originPattern = /^（[^（）\n]{2,40}[·・][^（）\n]{1,40}）\s*/u;
const originStartPattern = /^\s*（[^（）\n]{2,40}[·・•][^（）\n]{1,40}）/u;
const tagPattern = /^\s*【\s*(章节|题目|答案|续|知识)\s*(\d{1,3})?\s*】\s*/u;
const taggedSource = text => /^\s*【\s*(?:题目|答案)\s*\d{1,3}\s*】/mu.test(text);
const subsectionPattern = /^\s*(?:[一二三四五六七八九十]+\s*[、.．]|[（(][一二三四五六七八九十]+[)）]|(?:题型|考点|知识点|类型|方法)\s*[0-9０-９一二三四五六七八九十]+)|(?:选择|填空|解答|判断|计算)题/u;
const answerHeading = /^\s*(?:【\s*)?(?:参考答案(?:\s*(?:与|及|和)\s*试题解析)?|试题解析|参考解析|答案(?:与解析|解析|详解|及解析)?|答案与试题解析)(?:\s*】)?\s*[:：]?\s*$/u;
const answerGroupHeading = /^\s*[一二三四五六七八九十]+\s*[．.、]\s*[^。；，\n]{0,30}?（共\s*\d+\s*小题）\s*$/u;
const answerNumberPattern = /^\s*(\d{1,2})\s*[．.、]\s*(?!\d)/u;

const compact = value => String(value ?? '').replace(/\s+/gu, '');
const dedupeKey = text => compact(text.replace(originPattern, '').replace(/\[图\d+\]/gu, ''));
const titleKey = title => compact(title).replace(/[\p{P}\p{S}]/gu, '');

export function isAnswerFilename(value) {
  const name = String(value ?? '').split(/[\\/]/u).at(-1).replace(/\.[^.]+$/u, '');
  if (/(?:含|附|带).*(?:答案|解析)|(?:试题|题目|习题|试卷|讲义).*(?:与|及|和).*(?:答案|解析)|教师版|学生版|解析几何|答案统计/u.test(name)) return false;
  return /(?:参考答案|参考解答|答案(?:与解析|解析|详解|及解析)?|详解|(?:^|[-_（(\s])解析)(?=$|[-_）（）()\s\d])|(?:^|[-_（(\s])(?:answers?|keys?|ans)(?=$|[-_）()\s\d])/u.test(name);
}

function bigrams(text) {
  const set = new Set();
  for (let index = 0; index < text.length - 1; index += 1) set.add(text.slice(index, index + 2));
  return set;
}

function similarity(a, b) {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.size || !y.size) return a === b ? 1 : 0;
  let shared = 0;
  for (const item of x) if (y.has(item)) shared += 1;
  return shared / (x.size + y.size - shared);
}

function labelOf(raw) {
  if (/^典例/u.test(raw)) return '例题';
  if (/^例/u.test(raw)) return '例题';
  if (/^(?:练习|习题|练)/u.test(raw)) return '练习';
  if (/^变式/u.test(raw)) return '变式';
  return '题目';
}

function countLines(lines) {
  const counts = new Map();
  for (const line of lines) {
    const norm = line.trim();
    if (!norm || pagePattern.test(norm)) continue;
    counts.set(norm, (counts.get(norm) || 0) + 1);
  }
  return counts;
}

function isDecoration(line, counts) {
  const norm = line.trim();
  if (!norm || norm.startsWith('|')) return false;
  if (solutionPattern.test(norm) || markerPattern.test(norm) || figureLine.test(norm)) return false;
  if (/^\d{1,3}$/u.test(norm)) return true;
  if (/^笔记与订正$/u.test(norm)) return true;
  if (norm.length <= 12 && /^[A-Za-zΑ-Ωα-ω](?:\s+[A-Za-zΑ-Ωα-ω])*$/u.test(norm)) return true;
  return (counts.get(norm) || 0) >= 3 && norm.length <= 40 && !/[。；：，、？！!?．]/u.test(norm);
}

const trailingFigurePattern = /([。？！])\s{2,}[A-Za-zΑ-Ωα-ω](?:\s+[A-Za-zΑ-Ωα-ω])*\s*$/u;
const trimFigureLabels = line => line.replace(trailingFigurePattern, '$1');

function normalizeText(value) {
  return String(value ?? '')
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map(line => line.trim())
    .filter((line, index, lines) => line || (index > 0 && lines[index - 1]))
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();
}

function splitLongText(text) {
  if (text.length <= MAX_BLOCK_TEXT) return [text];
  const chunks = [];
  let rest = text;
  while (rest.length > MAX_BLOCK_TEXT) {
    const window = rest.slice(0, MAX_BLOCK_TEXT);
    const cut = Math.max(window.lastIndexOf('。'), window.lastIndexOf('；'), window.lastIndexOf('\n'));
    const index = cut >= 300 ? cut + 1 : MAX_BLOCK_TEXT;
    chunks.push(rest.slice(0, index).trim());
    rest = rest.slice(index).trim();
  }
  if (rest) chunks.push(rest);
  return chunks.filter(Boolean);
}

function hashText(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function finishBlock(target, block, section) {
  let text = normalizeText(block.text);
  const origin = originPattern.exec(text)?.[0].trim() ?? '';
  if (origin) text = text.slice(origin.length).trim();
  if (text.replace(/\[图\d+\]/gu, '').trim().length < 5) return;
  const solutionText = normalizeText(block.solutionText).slice(0, MAX_SOLUTION_TEXT);
  const chunks = splitLongText(text);
  chunks.forEach(chunk => {
    target.push({
      label: chunks.length > 1 ? `${block.label}（分段）` : block.label,
      kind: block.kind,
      text: chunk,
      origin,
      solutionText,
      page: block.page,
      pageEnd: block.pageEnd,
      number: block.number,
      section,
    });
  });
}

function parseTagged(source, previous) {
  const answerFile = isAnswerFilename(source.name);
  const lines = String(source.text).replace(/\r\n?/gu, '\n').split('\n');
  const firstItem = lines.find(line => /^\s*【\s*(?:题目|答案)\s*\d{1,3}\s*】/u.test(line));
  const startsAnswer = /^\s*【\s*答案/u.test(firstItem ?? '');
  const inherited = ((answerFile || startsAnswer) && previous?.current?.type === 'answer') || /^\s*【续】/u.test(source.text.trim()) ? previous : null;
  const sections = [{ title: inherited?.sectionTitle ?? '', chapter: inherited?.chapter ?? '', knowledge: [] }];
  let answerSection = answerFile;
  const raw = [];
  const answers = [];
  let current = null;
  let page;
  let leading = true;
  let chapter = inherited?.chapter ?? '';
  let carry = inherited?.current ?? null;
  const section = () => sections.length - 1;
  const close = () => {
    if (!current) return;
    current.text = normalizeText(current.text);
    if (current.type === 'problem') raw.push(current);
    if (current.type === 'answer') answers.push(current);
    if (current.type === 'knowledge') sections[current.section].knowledge.push(current.text);
    carry = current.type === 'knowledge' ? null : current;
    current = null;
  };
  const add = line => {
    if (!line.trim()) return;
    if (current) {
      current.text += (current.text ? '\n' : '') + line.trim();
      if (current.type === 'problem') current.pageEnd = page ?? current.pageEnd;
    } else if (leading && carry) {
      carry.text += (carry.text ? '\n' : '') + line.trim();
    }
  };
  for (const line of lines) {
    const pageMatch = pagePattern.exec(line);
    if (pageMatch) { page = Number(pageMatch[1]); continue; }
    const tag = tagPattern.exec(line);
    if (!tag) {
      if (answerHeading.test(line)) { close(); answerSection = true; continue; }
      add(line);
      continue;
    }
    const rest = line.slice(tag[0].length).replace(/^[:：]\s*/u, '');
    if (tag[1] === '续') { add(rest); continue; }
    close();
    leading = false;
    if (tag[1] === '章节') {
      const title = rest.trim();
      if (answerHeading.test(title)) { answerSection = true; continue; }
      answerSection = answerFile;
      if (!subsectionPattern.test(title)) chapter = title;
      sections.push({ title, chapter, knowledge: [] });
    } else if (tag[1] === '知识') {
      current = { type: 'knowledge', text: rest, section: section() };
    } else if (tag[2]) {
      const isAnswer = tag[1] === '答案' || answerSection;
      current = { type: isAnswer ? 'answer' : 'problem', tagged: isAnswer, number: Number(tag[2]), label: `题目 ${Number(tag[2])}`, kind: '题目', text: rest, solutionText: '', page, pageEnd: page, section: section(), sectionTitle: sections[section()].title, chapter, sourceId: source.id };
    }
  }
  close();
  for (const item of raw) {
    const origin = originPattern.exec(item.text)?.[0].trim() ?? '';
    item.origin = origin;
    if (origin) item.text = item.text.slice(origin.length).trim();
  }
  return { raw, answers, sections: sections.map(item => ({ ...item, knowledge: item.knowledge.join('\n'), full: false })), paragraphs: false, carry: { current: carry, chapter, sectionTitle: sections[section()].title } };
}

function parseMarked(source) {
  const lines = String(source.text).replace(/\r\n?/gu, '\n').split('\n');
  const counts = countLines(lines);
  const plainNumbered = !lines.some(line => markerPattern.test(line));
  const hasAnswerSection = lines.some(line => answerHeading.test(line));
  const blocks = [];
  const answers = [];
  const sections = [{ title: '', knowledge: [] }];
  let page;
  let current = null;
  let inSolution = false;
  let numbered = false;
  let nextNumber = 1;
  let marked = 0;
  let blank = false;
  let answerMode = false;
  let nextAnswer = 1;
  let currentAnswer = null;
  let answerGroup = '';
  let answerGroupReset = false;
  const section = () => sections.length - 1;

  const close = () => {
    if (!current) return;
    finishBlock(blocks, current, section());
    current = null;
    inSolution = false;
  };
  const closeAnswer = () => {
    if (!currentAnswer) return;
    currentAnswer.text = normalizeText(currentAnswer.text);
    if (currentAnswer.text) answers.push(currentAnswer);
    currentAnswer = null;
  };
  const open = (label, kind, rest) => {
    close();
    marked += 1;
    current = { label, kind, page, text: trimFigureLabels(rest), solutionText: '' };
  };
  const startSection = title => {
    close();
    sections.push({ title: title.trim(), knowledge: [] });
  };

  for (const raw of lines) {
    let line = raw;
    const afterBlank = blank;
    blank = !raw.trim();
    const pageMatch = pagePattern.exec(line);
    if (pageMatch) { page = Number(pageMatch[1]); continue; }
    if (!answerMode && answerHeading.test(line)) {
      close();
      answerMode = true;
      answerGroup = '';
      nextAnswer = 1;
      closeAnswer();
      continue;
    }
    if (answerMode) {
      if (answerGroupHeading.test(line)) { answerGroup = line.trim(); answerGroupReset = true; continue; }
      const answerNumber = answerNumberPattern.exec(line);
      const value = answerNumber ? Number(answerNumber[1]) : Number.NaN;
      const rest = answerNumber ? line.slice(answerNumber[0].length).trim() : '';
      if (answerNumber && rest && (value === nextAnswer || value === 1 && answerGroupReset || (!answers.length && !currentAnswer))) {
        closeAnswer();
        currentAnswer = { type: 'answer', tagged: true, number: value, label: `题目 ${value}`, kind: '题目', text: rest, solutionText: '', section: section(), sectionTitle: answerGroup, chapter: '', sourceId: source.id };
        nextAnswer = value + 1;
        answerGroupReset = false;
        continue;
      }
      if (!currentAnswer) continue;
      const text = line.trim();
      if (text) currentAnswer.text += (currentAnswer.text ? '\n' : '') + text;
      continue;
    }
    if (topicHeading.test(line)) { startSection(line); numbered = false; continue; }
    if (drillHeading.test(line)) {
      startSection(line);
      if (!numbered) nextNumber = 1;
      numbered = true;
      continue;
    }
    const marker = markerPattern.exec(line);
    if (marker) {
      if (marker[1] === '即学即练') {
        close();
        numbered = true;
        nextNumber = 1;
        line = line.slice(marker[0].length);
        if (!line.trim()) continue;
      } else {
        numbered = false;
        open(labelOf(marker[1]), marker[1].replace(/题$/u, ''), line.slice(marker[0].length));
        continue;
      }
    }
    if (plainNumbered && !numbered && afterBlank && nextNumber > 1 && originStartPattern.test(line)) {
      open(`题目 ${nextNumber}`, '题目', line);
      current.number = nextNumber;
      nextNumber += 1;
      continue;
    }
    const number = numberedPattern.exec(line);
    const numberValue = number ? Number(number[1]) : Number.NaN;
    if (number && (numbered || plainNumbered) && (numberValue === nextNumber || numberValue === 1 || (plainNumbered && !numbered && numberValue > nextNumber))) {
      nextNumber = numberValue + 1;
      open(numbered ? '练习' : `题目 ${number[1]}`, numbered ? (sections[section()].title && drillHeading.test(sections[section()].title) ? '强化训练' : '即学即练') : '题目', line.slice(number[0].length));
      current.number = numberValue;
      continue;
    }
    if (isDecoration(line, counts)) continue;
    if (!current) {
      if (sectionPattern.test(line) && !figureLine.test(line)) { startSection(line); numbered = false; continue; }
      const text = line.trim();
      if (text && !figureLine.test(text)) sections[section()].knowledge.push(text);
      continue;
    }
    if (sectionPattern.test(line) && !bracketSolution.test(line)) { startSection(line); numbered = false; continue; }
    if (afterBlank && figureLine.test(line)) continue;
    const solution = hasAnswerSection ? null : solutionPattern.exec(line);
    if (solution) {
      inSolution = true;
      const bracketed = bracketSolution.test(line);
      const rest = bracketed ? line.trim() : line.slice(solution[0].length).replace(/^\s+/u, '');
      if (rest) current.solutionText += (current.solutionText ? '\n' : '') + trimFigureLabels(rest);
      continue;
    }
    const content = trimFigureLabels(line);
    if (inSolution) current.solutionText += `\n${content}`;
    else {
      current.text += (current.text ? '\n' : '') + content;
      current.pageEnd = page ?? current.pageEnd;
    }
  }
  close();
  closeAnswer();
  return { blocks: marked ? blocks : [], sections, answers };
}

function parseParagraphs(source) {
  const blocks = [];
  let page;
  const paragraphs = String(source.text).replace(/\r\n?/gu, '\n').split(/\n{2,}/u);
  for (const paragraph of paragraphs) {
    const pageMatches = [...paragraph.matchAll(/\[第\s*(\d+)\s*页\]/gu)];
    if (pageMatches.length) page = Number(pageMatches.at(-1)[1]);
    const body = normalizeText(paragraph.replace(/\[第\s*\d+\s*页\]\s*/gu, ''));
    if (body.length < 20) continue;
    for (const chunk of splitLongText(body)) {
      blocks.push({ label: '资料原文', kind: '段落', text: chunk, origin: '', solutionText: '', page, section: 0 });
    }
  }
  return blocks;
}

function parseSource(source, previous) {
  if (isAnswerFilename(source.name)) {
    const text = taggedSource(source.text) ? source.text : source.text.replace(/^\s*(\d{1,3})\s*[．.、]\s*(?!\d)/gmu, '【答案 $1】');
    return parseTagged({ ...source, text }, previous);
  }
  if (taggedSource(source.text) || (previous && /^\s*【续】/mu.test(source.text))) return parseTagged(source, previous);
  const marked = parseMarked(source);
  const answersOnly = !marked.blocks.length && marked.answers.length > 0;
  const raw = marked.blocks.length ? marked.blocks : answersOnly ? [] : parseParagraphs(source);
  return {
    raw,
    answers: marked.answers,
    sections: marked.sections.map(item => ({ title: item.title, knowledge: marked.blocks.length ? item.knowledge.join('\n').slice(0, MAX_KNOWLEDGE_TEXT) : item.knowledge.join('\n'), full: !marked.blocks.length })),
    paragraphs: !marked.blocks.length && !answersOnly,
    warning: !marked.blocks.length
      ? (raw.length ? '未识别到“例／练习”等题号标记，已按段落切分；可在选题区手动补题。' : '没有识别到可用题目，请手动添加，或返回粘贴带题号的原文。')
      : '',
  };
}

const figureIds = text => [...new Set([...text.matchAll(/\[(图\d+)\]/gu)].map(match => match[1]))];

export function parseProblemBlocks(sources) {
  if (!Array.isArray(sources)) return { blocks: [], sections: [], warnings: [] };
  const entries = [];
  const sections = [];
  const warnings = [];
  const seen = new Map();
  const answers = [];
  let carry;
  let answerCarry;
  sources.forEach((source, sourceIndex) => {
    if (!source || typeof source.text !== 'string' || !source.text.trim()) return;
    const parsed = parseSource(source, isAnswerFilename(source.name) ? answerCarry : carry);
    carry = parsed.carry;
    if (carry?.current?.type === 'answer') answerCarry = carry;
    answers.push(...(parsed.answers ?? []));
    if (parsed.warning) warnings.push(`${source.name}：${parsed.warning}`);
    const sectionIds = parsed.sections.map((item, index) => {
      const id = `${source.id}#${index}`;
      sections.push({ id, sourceId: source.id, sourceName: source.name, title: item.title, chapter: item.chapter, knowledge: item.knowledge, full: item.full });
      return id;
    });
    let count = 0;
    for (const block of parsed.raw) {
      if (count >= MAX_BLOCKS_PER_SOURCE) break;
      const key = dedupeKey(block.text);
      if (key.length < 5) continue;
      const parsedSection = parsed.sections[block.section];
      const sceneKey = block.number === undefined ? key : `${key}\u0000${block.number}`;
      const entry = {
        ...block,
        chapter: block.chapter ?? parsedSection?.chapter ?? '',
        sectionTitle: block.sectionTitle ?? parsedSection?.title ?? '',
        rawBlock: parsed.carry ? block : null,
        sourceId: source.id,
        sourceName: source.name,
        sourceNumber: sourceIndex + 1,
        sectionId: sectionIds[block.section] ?? sectionIds[0],
      };
      const previous = seen.get(sceneKey) ?? (key.length >= 80 ? entries.find(item => {
        const other = dedupeKey(item.text);
        return item.sourceId !== source.id && other.length >= 80
          && (item.number === undefined || block.number === undefined || item.number === block.number)
          && Math.min(key.length, other.length) / Math.max(key.length, other.length) >= 0.9
          && JSON.stringify(key.match(/\d+(?:\.\d+)?/gu)) === JSON.stringify(other.match(/\d+(?:\.\d+)?/gu))
          && similarity(key, other) >= 0.9;
      }) : null);
      if (previous) {
        if (!previous.solutionText && entry.solutionText) Object.assign(previous, entry);
        continue;
      }
      seen.set(sceneKey, entry);
      entries.push(entry);
      count += 1;
    }
  });
  for (const entry of entries) {
    if (entry.rawBlock) {
      entry.text = normalizeText(entry.rawBlock.text);
      entry.pageEnd = entry.rawBlock.pageEnd;
    }
    if (entry.text.length > MAX_BLOCK_TEXT && entry.kind === '题目') warnings.push(`${entry.sourceName}：${entry.label} 超过 ${MAX_BLOCK_TEXT} 字符，未拆成多道题，请在选题区核对完整题面。`);
  }
  let unmatched = 0;
  for (const answer of answers) {
    let candidates = entries.filter(entry => entry.number === answer.number);
    const chapter = titleKey(answer.chapter);
    const title = titleKey(answer.sectionTitle);
    if (chapter) candidates = candidates.filter(entry => titleKey(entry.chapter) === chapter);
    if (title && title !== chapter) {
      const byTitle = candidates.filter(entry => titleKey(entry.sectionTitle) === title);
      if (byTitle.length) candidates = byTitle;
    }
    if (candidates.length !== 1 || !answer.text.trim()) { unmatched += 1; continue; }
    const block = candidates[0];
    if (block.solutionText && compact(block.solutionText) !== compact(answer.text)) {
      warnings.push(`题目 ${answer.number} 有多份不同答案，未覆盖已有解答，请核对资料。`);
      continue;
    }
    block.solutionText = answer.text.trim();
    block.solutionSourceId = answer.sourceId;
    block.solutionTagged = answer.tagged === true;
  }
  if (unmatched) warnings.push(`${unmatched} 份答案没有唯一对应的题目，未自动配入；请核对章节、题号与资料范围。`);
  const perSource = new Map();
  const blocks = entries.slice(0, MAX_BLOCKS).map(entry => {
    const index = (perSource.get(entry.sourceId) || 0) + 1;
    perSource.set(entry.sourceId, index);
    const section = sections.find(item => item.id === entry.sectionId);
    return {
      id: `block-${entry.sourceId}-${index}-${hashText(compact(entry.text))}`,
      ref: `S${entry.sourceNumber}-${index}`,
      sourceId: entry.sourceId,
      sourceName: entry.sourceName,
      label: entry.label,
      kind: entry.kind,
      section: section?.title ?? '',
      sectionId: entry.sectionId,
      text: entry.text,
      origin: entry.origin,
      solutionText: entry.solutionText,
      solutionSourceId: entry.solutionSourceId,
      solutionTagged: entry.solutionTagged === true,
      number: entry.number,
      figures: figureIds(entry.text),
      page: entry.page,
      pageEnd: entry.pageEnd,
    };
  });
  return { blocks, sections, warnings };
}

function preview(text, max) {
  const flat = text.replace(/\n+/gu, ' ').trim();
  if (flat.length <= max) return flat;
  let cut = flat.slice(0, max);
  if ((cut.match(/\$/gu) || []).length % 2) cut = cut.slice(0, cut.lastIndexOf('$'));
  return `${cut.trim()}…`;
}

function digestAt(material, previewChars, knowledgeChars) {
  const bySection = new Map();
  for (const block of material.blocks) {
    if (block.kind === '段落') continue;
    if (!bySection.has(block.sectionId)) bySection.set(block.sectionId, []);
    bySection.get(block.sectionId).push(block);
  }
  const seenKnowledge = new Set();
  const out = new Map();
  for (const section of material.sections) {
    const problems = bySection.get(section.id) || [];
    const knowledgeKey = compact(section.knowledge);
    const duplicate = knowledgeKey && seenKnowledge.has(knowledgeKey);
    if (knowledgeKey) seenKnowledge.add(knowledgeKey);
    if (!problems.length && (!knowledgeKey || duplicate)) continue;
    const lines = [];
    if (section.title) lines.push(`## ${section.title}`);
    if (knowledgeKey && !duplicate) lines.push(section.full ? section.knowledge : section.knowledge.slice(0, knowledgeChars));
    for (const block of problems) {
      const tags = [block.kind || block.label, block.solutionText ? '有解答' : '无解答', block.figures.length || /\[图[：:]/u.test(block.text) ? '含图' : ''].filter(Boolean).join('｜');
      lines.push(`〔${block.ref}｜${tags}〕${preview(block.text, previewChars)}`);
    }
    if (!out.has(section.sourceId)) out.set(section.sourceId, { id: section.sourceId, name: section.sourceName, parts: [] });
    out.get(section.sourceId).parts.push(lines.join('\n'));
  }
  return [...out.values()].map(item => ({ id: item.id, name: item.name, text: item.parts.join('\n\n') }));
}

export function materialDigest(material, limit = DIGEST_LIMIT) {
  for (const [previewChars, knowledgeChars] of [[600, 4000], [140, 4000], [90, 2500], [60, 1500], [40, 800]]) {
    const digest = digestAt(material, previewChars, knowledgeChars);
    if (digest.reduce((sum, item) => sum + item.text.length, 0) <= limit) return digest;
  }
  return null;
}
