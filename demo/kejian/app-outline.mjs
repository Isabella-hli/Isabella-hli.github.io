import katex from './vendor/katex/katex.mjs';
import { parseProblemBlocks } from './problem-blocks.mjs';
import { renderRichText, renderStemHtml } from './handout-html.mjs';
import { $, apiPost, dataUrlBytes, dataUrlFromBlob, downloadText, escapeHtml, icon, initialState, markFeedbackStale, markHandoutStale, newId, pdfPageImage, render, renderStepper, runtime, service, showErrors, state, syncSelectAll, toast } from './app.js';
import { collectSources, validateRequirements } from './app-sources.mjs';

let manualBlockId = 1;
let selectionOrder = 1;

const figureHint = (text) => /如图|图中|右图|左图|下图|上图|示意图|图\s*[1-9]|\[图[：:]/u.test(text);

export function resetProblemAssignments() {
  state.problemSelections = {};
  state.blockLesson = 0;
  state.handoutSetup = true;
}

export function refreshProblemBank() {
  const { blocks, warnings } = parseProblemBlocks(collectSources());
  const manual = state.problemBank.filter(block => block.manual);
  state.problemBank = [
    ...blocks.map(block => ({ ...block, hasFigure: block.figures.length > 0 || figureHint(block.text) })),
    ...manual,
  ];
  const ids = new Set(state.problemBank.map(block => block.id));
  let dropped = false;
  for (const id of Object.keys(state.problemSelections)) {
    if (!ids.has(id)) { delete state.problemSelections[id]; dropped = true; }
  }
  for (const key of ['figures', 'figureNotes', 'figurePreviews', 'attachedImages', 'revisions', 'blockPages']) {
    for (const id of Object.keys(state[key])) if (!ids.has(id)) delete state[key][id];
  }
  state.blockNotice = warnings.join('；');
  state.blockLesson = Math.min(Math.max(state.blockLesson, 0), Math.max(0, state.outline.length - 1));
  if (blocks.length || dropped) markHandoutStale();
}

export function blockSourceFile(block) {
  if (block.manual) return null;
  const number = Number(/^source-(\d+)$/u.exec(block.sourceId || '')?.[1]);
  if (!number) return null;
  return state.files.filter(file => !file.sample && typeof file.text === 'string' && file.text.trim())[number - 1] || null;
}

export const LIMITS = { lesson: 16, topic: 3, example: 8, practice: 8 };

export function lessonTopics(index) {
  return (state.outline[index]?.topics || []).filter(topic => topic.enabled && topic.title.trim());
}

function lessonProblemIds(index) {
  const topics = new Set(lessonTopics(index).map(topic => topic.id));
  return Object.entries(state.problemSelections)
    .filter(([, selection]) => selection.lessonIndex === index && topics.has(selection.topicId))
    .sort((a, b) => a[1].order - b[1].order)
    .map(([id]) => id)
    .filter(id => state.problemBank.some(block => block.id === id));
}

export function lessonProblems(index) {
  const order = new Map(lessonTopics(index).map((topic, position) => [topic.id, position]));
  return lessonProblemIds(index).map(id => {
    const block = state.problemBank.find(item => item.id === id);
    const selection = state.problemSelections[id];
    return { ...block, selection, topicIndex: order.get(selection.topicId) };
  }).sort((a, b) => a.topicIndex - b.topicIndex || (a.selection.role === b.selection.role ? a.selection.order - b.selection.order : a.selection.role === 'example' ? -1 : 1));
}

export function problemCounts(index) {
  const blocks = lessonProblems(index);
  return {
    total: blocks.length,
    example: blocks.filter(block => block.selection.role === 'example').length,
    practice: blocks.filter(block => block.selection.role === 'practice').length,
  };
}

function addLimit(lessonIndex, topicId, role, ignoreId = '') {
  const problems = lessonProblems(lessonIndex).filter(problem => problem.id !== ignoreId);
  if (problems.length >= LIMITS.lesson) return `每个课时最多 ${LIMITS.lesson} 道题。`;
  if (problems.filter(problem => problem.selection.topicId === topicId).length >= LIMITS.topic) return `每个知识点最多配 ${LIMITS.topic} 道题。`;
  if (problems.filter(problem => problem.selection.role === role).length >= LIMITS[role]) return `每个课时最多 ${LIMITS[role]} 道${roleLabel(role)}。`;
  return '';
}

function selectBlock(id, lessonIndex, topicId, role, level = '基础', order = selectionOrder++) {
  const block = state.problemBank.find(item => item.id === id);
  if (!block) return false;
  state.problemSelections[id] = { lessonIndex, topicId, role, level: ['基础', '中档', '提升'].includes(level) ? level : '基础', hasFigure: block.hasFigure === true, order };
  return true;
}

const bigrams = text => {
  const chars = String(text).replace(/[^\u4e00-\u9fff]/gu, '');
  const set = new Set();
  for (let index = 0; index < chars.length - 1; index += 1) set.add(chars.slice(index, index + 2));
  return set;
};

function relatedBlock(topic, role, used) {
  const wanted = bigrams(topic.title);
  let best = null;
  let bestScore = 0;
  for (const block of state.problemBank) {
    if (used.has(block.id) || block.kind === '段落') continue;
    const words = bigrams(`${block.section || ''}${block.text}`);
    let score = 0;
    for (const word of wanted) if (words.has(word)) score += 1;
    if (block.label === (role === 'example' ? '例题' : '练习')) score += 0.5;
    if (block.solutionText) score += 0.25;
    if (score > bestScore) { best = block; bestScore = score; }
  }
  return bestScore >= Math.max(2, Math.ceil(wanted.size * 0.4)) ? best : null;
}

function siblingBlock(partnerId, role, used) {
  const bank = state.problemBank;
  const at = bank.findIndex(block => block.id === partnerId);
  const partner = bank[at];
  if (!partner || partner.manual || !/^\s*(?:题型|考点|知识点)/u.test(partner.section || '')) return null;
  const label = roleLabel(role);
  const candidates = bank
    .map((block, index) => ({ block, distance: Math.abs(index - at) + (index < at ? 0.5 : 0) }))
    .filter(({ block }) => !used.has(block.id) && block.kind !== '段落' && !block.manual && block.sourceId === partner.sourceId && block.sectionId === partner.sectionId)
    .sort((a, b) => (a.block.label === label ? 0 : 1) - (b.block.label === label ? 0 : 1) || a.distance - b.distance);
  return candidates[0]?.block || null;
}

function autoAssignProblems() {
  const used = new Set(Object.keys(state.problemSelections));
  let added = 0;
  state.outline.forEach((lesson, lessonIndex) => {
    for (const topic of lessonTopics(lessonIndex)) {
      for (const role of ['example', 'practice']) {
        const current = Object.entries(state.problemSelections).filter(([, selection]) => selection.lessonIndex === lessonIndex && selection.topicId === topic.id);
        if (current.some(([, selection]) => selection.role === role) || addLimit(lessonIndex, topic.id, role)) continue;
        const pick = topic[role];
        if (state.outlineOrigin === 'ai' && !pick?.id) continue;
        let block = pick?.id ? state.problemBank.find(item => item.id === pick.id && !used.has(item.id)) : null;
        if (state.outlineOrigin === 'ai' && !block) continue;
        if (!block) block = relatedBlock(topic, role, used);
        if (!block && current.length) block = siblingBlock(current[0][0], role, used);
        if (!block || !selectBlock(block.id, lessonIndex, topic.id, role, pick?.level)) continue;
        used.add(block.id);
        added += 1;
      }
    }
  });
  if (added) markHandoutStale();
  return added;
}

const roleLabel = role => role === 'example' ? '例题' : '练习';
export const isRevised = block => !block.manual && typeof state.revisions[block.id] === 'string' && state.revisions[block.id].trim() !== block.text.trim();
export const problemStem = block => isRevised(block) ? state.revisions[block.id].trim() : block.text;
const stemIssue = text => {
  if (/\[无法辨认\]/u.test(text)) return '有模型无法辨认的内容，请对照原页补全';
  if (/[\uE000-\uF8FF\uFFFD]/u.test(text)) return '含无法显示的字符，可能是 PDF 文字层乱码';
  if (/<\/?(?:table|tr|td|th|br|p|span)\b/iu.test(text)) return '有残留 HTML 标签，请修订为文字或 Markdown 表格';
  if (/\\[()[\]]/u.test(text)) return '有未规范化的公式定界符，请改为 $...$';
  if ((text.match(/\$/gu) || []).length % 2) return '有未闭合的 $，公式可能显示不完整';
  return '';
};

export function blockImages(block, stem = problemStem(block)) {
  const figures = blockSourceFile(block)?.figures || [];
  const ids = new Set([...stem.matchAll(/\[(图\d{1,3})\]/gu)].map(match => match[1]));
  const originals = figures.filter(image => ids.has(image.id) && typeof image.data === 'string' && image.data.length * 0.75 <= 2 * 1024 * 1024);
  return [...originals, ...(state.attachedImages[block.id] || [])].slice(0, 8);
}

export function stemWithImages(stem, images) {
  const ids = new Set([...stem.matchAll(/\[(图\d{1,3})\]/gu)].map(match => match[1]));
  const missing = images.filter(image => !ids.has(image.id));
  return [stem, ...missing.map(image => `[${image.id}]`)].join('\n');
}

function invalidateImageLayout() {
  stemCache.clear();
  clearTimeout(runtime.compilePoll);
  state.handout.compile = null;
}

export function attachBlockImage(id, url, width, height) {
  const block = state.problemBank.find(item => item.id === id);
  if (!block) throw new Error('原题已移除，请重新选择题目。');
  const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/u.exec(url);
  if (!match || dataUrlBytes(url) > 2 * 1024 * 1024) throw new Error('截图应为不超过 2 MB 的 PNG 或 JPG。');
  const images = blockImages(block);
  if (images.length >= 8) throw new Error('每道题最多 8 幅插图，请先移除一幅截图。');
  const bytes = Object.values(state.attachedImages).flat().reduce((sum, image) => sum + image.data.length * 0.75, 0);
  if (bytes + dataUrlBytes(url) > 24 * 1024 * 1024) throw new Error('截图总量超过 24 MB，请先移除不需要的截图。');
  const used = new Set([...block.text.matchAll(/\[(图\d{1,3})\]/gu), ...problemStem(block).matchAll(/\[(图\d{1,3})\]/gu)].map(item => item[1]));
  for (const image of images) used.add(image.id);
  let number = 1;
  while (used.has(`图${number}`)) number += 1;
  if (number > 999) throw new Error('没有可用的插图编号，请核对题面标记。');
  const image = { id: `图${number}`, mime: match[1], data: match[2], width, height };
  state.attachedImages[id] = [...(state.attachedImages[id] || []), image];
  delete state.figures[id];
  delete state.figureNotes[id];
  delete state.figurePreviews[id];
  if (state.problemSelections[id]) state.problemSelections[id].hasFigure = true;
  invalidateImageLayout();
}

export async function generateAiOutline() {
  if (runtime.pending || !validateRequirements()) return;
  const sources = collectSources();
  const errors = [];
  if (!service.available || !service.configured) errors.push('请先完成右侧模型配置并重新检查；尚未配置时仍可读取资料或使用演示大纲');
  if (state.files.some(file => !file.sample && file.text === undefined)) errors.push('存在未成功读取的资料，请先读取、重试或移除，系统不会悄悄跳过');
  const emptySources = state.files.filter(file => !file.sample && typeof file.text === 'string' && !file.text.trim());
  if (emptySources.length) errors.push(`《${emptySources[0].name}》没有可发送文字，请先使用“视觉识别”或粘贴摘录`);
  if (!sources.length) errors.push('请提供已读取的真实资料或粘贴非空摘录；示例文件名不能用于 AI 生成');
  if (sources.reduce((sum, source) => sum + source.text.length, 0) > 600000) errors.push('资料合计超过 600000 字符，请缩减摘录或拆分备课任务');
  if (!state.sourceReviewed) errors.push('请先核对提取文字，并勾选发送授权');
  showErrors('#requirements-errors', errors);
  if (errors.length) return;
  const controller = new AbortController();
  runtime.pending = { controller, message: '正在生成并校验 AI 大纲，通常 1–3 分钟；格式或出处不符时最多自动修复 2 次，总计最长约 10 分钟…' };
  state.requestError = '';
  render();
  try {
    const result = await apiPost('/api/outline', JSON.stringify({ requirements: state.requirements, sources, consent: true }), { 'Content-Type': 'application/json' }, AbortSignal.any([controller.signal, AbortSignal.timeout(620000)]));
    if (controller.signal.aborted) return;
    state.outline = result.lessons.map(lesson => ({ ...lesson, id: newId(), duration: String(lesson.duration), topics: lesson.topics.map(topic => ({ ...topic, id: newId(), enabled: true })) }));
    state.outlineOrigin = 'ai';
    state.outlineMeta = { model: result.model, provider: result.provider, warnings: result.warnings };
    state.outlineConfirmed = false;
    state.outlineStale = false;
    state.feedback = initialState().feedback;
    resetProblemAssignments();
    state.stage = 2;
    toast(`${result.repairs ? `已自动修复 ${result.repairs} 次。` : ''}AI 大纲已返回，出处原文已匹配；教学合理性、公式和题目仍需你核对。`);
  } catch (error) {
    state.requestError = controller.signal.aborted ? '已取消生成，原有大纲和反馈保留；服务商可能仍会计费。' : error.name === 'TimeoutError' ? '生成超时，请稍后重试；原有内容仍保留。' : error.message || '请求失败，请检查本地服务。';
  } finally {
    runtime.pending = null;
    render(true);
  }
}

function outlineTotal() {
  return state.outline.reduce((sum, lesson) => sum + (Number(lesson.duration) || 0), 0);
}

function renderTopic(topic) {
  return `<div class="outline-topic"><div class="outline-item"><input type="checkbox" data-topic="${topic.id}" data-key="enabled" aria-label="纳入 ${escapeHtml(topic.title || '未命名知识点')}" ${topic.enabled ? 'checked' : ''}><textarea rows="1" data-topic="${topic.id}" data-key="title" maxlength="120" aria-label="知识点名称">${escapeHtml(topic.title)}</textarea><button class="icon-button" type="button" data-action="remove-topic" data-id="${topic.id}" aria-label="删除 ${escapeHtml(topic.title || '未命名知识点')}">×</button></div><div class="topic-source" data-evidence="${topic.id}">${topic.evidence ? `<strong>出处：${escapeHtml(topic.sourceName)}</strong><p>“${escapeHtml(topic.evidence)}”</p>` : topic.sourceEdited ? '老师已修改此项，请重新核对资料出处。' : ''}</div></div>`;
}

export function renderOutline() {
  const expected = Number(state.requirements.lessons) * Number(state.requirements.minutes);
  return `<div class="content-grid"><div class="main-column">
    <div class="notice-stack"><div class="notice warning"><strong>${state.outlineOrigin === 'ai' ? 'AI 大纲草稿 · 请审核后使用。' : state.outlineOrigin === 'demo' ? '预设大纲，可直接编辑。' : '基础模板，等待老师填写。'}</strong> ${state.outlineOrigin === 'ai' ? `由 ${escapeHtml(state.outlineMeta.model)} 生成。出处摘录已匹配资料文字，但不代表教学安排、数学内容或出处相关性已经核验。` : '没有调用 AI，不会按资料内容自动选题。'}</div>
    ${state.outlineMeta?.warnings.map(warning => `<div class="notice warning">${escapeHtml(warning)}</div>`).join('') || ''}
    ${state.outlineStale ? '<div class="notice warning">资料或教学要求已修改，请重新核对当前大纲，或返回上一步重新生成。</div>' : ''}</div>
    <div class="outline-toolbar"><div class="section-heading"><h2>教学大纲</h2><p class="muted">修改标题、知识点和时长，保留真正需要讲的内容。</p></div><button type="button" class="button secondary small" data-action="add-lesson" ${state.outline.length >= 4 ? 'disabled' : ''}>＋ 添加课时</button></div>
    <div class="outline-list">${state.outline.map((lesson, index) => `<article class="outline-card"><div class="outline-card-head"><span class="lesson-number">${String(index + 1).padStart(2, '0')}</span><div class="lesson-heading"><label class="tiny muted" for="lesson-${lesson.id}">第 ${index + 1} 课时</label><input id="lesson-${lesson.id}" data-lesson="${lesson.id}" data-key="title" maxlength="100" value="${escapeHtml(lesson.title)}" aria-label="第 ${index + 1} 课时标题"></div><div class="outline-actions"><label class="duration-input"><input type="number" min="1" max="240" step="1" data-lesson="${lesson.id}" data-key="duration" value="${escapeHtml(lesson.duration)}" aria-label="第 ${index + 1} 课时时长"> 分钟</label><button class="icon-button" type="button" data-action="remove-lesson" data-id="${lesson.id}" aria-label="删除第 ${index + 1} 课时" ${state.outline.length === 1 ? 'disabled' : ''}>×</button></div></div><div class="outline-fields"><div class="field"><label for="goal-${lesson.id}">教学目标</label><textarea id="goal-${lesson.id}" data-lesson="${lesson.id}" data-key="goal" rows="2" maxlength="500">${escapeHtml(lesson.goal)}</textarea></div><div class="outline-items"><div class="items-head"><span class="tiny muted">教学内容 · 取消勾选可暂不纳入讲义</span><label class="checkbox select-all"><input type="checkbox" data-select-all="${lesson.id}"> 全选</label></div>${lesson.topics.map(renderTopic).join('')}<button type="button" class="inline-add" data-action="add-topic" data-id="${lesson.id}" ${lesson.topics.length >= 8 ? 'disabled' : ''}>＋ 添加知识点或题型</button></div></div></article>`).join('')}</div>
  </div><aside class="context-column"><section class="card"><div class="card-body"><h3>这次备课的约定</h3><div class="summary-list"><div class="summary-row"><span>课程主题</span><strong>${escapeHtml(state.requirements.topic)}</strong></div><div class="summary-row"><span>学生基础</span><strong>${escapeHtml(state.requirements.level)}</strong></div><div class="summary-row"><span>原定时长</span><strong>${expected} 分钟</strong></div><div class="summary-row"><span>当前大纲</span><strong id="outline-total">${outlineTotal()} 分钟</strong></div></div><div class="notice warning" id="duration-warning" ${expected === outlineTotal() ? 'hidden' : ''}>大纲时长与最初要求不同，确认这是你的安排即可。</div><h4>补充要求</h4><p class="muted">${escapeHtml(state.requirements.notes || '暂无补充要求。')}</p><p class="disclaimer">AI 生成时会参考这些要求，是否逐项落实仍需老师检查。</p></div></section><section class="card"><div class="card-body"><h3>先想清楚，再生成</h3><p class="muted">课堂时间有限，不必把资料里的每一道题都放进讲义。</p><ul class="trust-list"><li>${icon('check')}<div><strong>知识范围是否合适？</strong></div></li><li>${icon('check')}<div><strong>学生是否有练习时间？</strong></div></li><li>${icon('check')}<div><strong>例题和练习是否对应？</strong></div></li></ul></div></section></aside></div>
    <div id="outline-errors" class="error-summary" role="alert" hidden></div><div class="stage-footer"><button class="button secondary" type="button" data-action="goto" data-stage="1">返回修改要求</button><div class="footer-actions"><span class="footer-note">确认后按课时生成讲义草稿</span><button type="button" class="button primary" data-action="confirm-outline">确认大纲，生成讲义 ${icon('arrow')}</button></div></div>`;
}

export function confirmedTopics() {
  return state.outline.flatMap((lesson, index) => lesson.topics.filter(topic => topic.enabled && topic.title.trim()).map(topic => ({ ...topic, lesson: index + 1 })));
}

export function handoutControls(label = '生成讲义') {
  const latex = service.latex?.available;
  return `<div class="handout-generate"><label class="checkbox"><input type="checkbox" id="handout-consent" ${state.handoutConsent ? 'checked' : ''}><span>我已核对已确认大纲与所选题目，同意把资料文字、题目文字（<strong>不含原图、截图与图形坐标</strong>）发送给 <strong>${service.configured ? escapeHtml(`${service.provider}（${service.model}）`) : '尚未配置的模型服务'}</strong>${service.review?.separate ? ` 以及复核模型 <strong>${escapeHtml(`${service.review.provider}（${service.review.model}）`)}</strong>` : ''} 用于生成讲义与答案复核重写，可能产生 API 费用。</span></label><p class="tiny muted">模型只返回结构化内容（知识块、逐题解答）；生成后自动复核答案：只给题面独立重解 → 与原答案比对 → 一致时按范例重写（突破口、分步依据、方法小结、易错提醒），不一致时标红保留双方由你裁决。本机程序直接排成网页讲义预览（公式与图形即时显示）${latex ? '，并在后台用 XeLaTeX 编译学生版与教师版 PDF 供下载。' : `。<strong>${escapeHtml(service.latex?.message || '尚未检测到 XeLaTeX')}，暂不生成 PDF。</strong>`}</p><button type="button" class="button primary" data-action="generate-handout" ${runtime.pending ? 'disabled' : ''}>${label} ${icon('arrow')}</button>${runtime.pending ? `<div class="operation-status" role="status"><span>${escapeHtml(runtime.pending.message)}</span><button class="button secondary small" type="button" data-action="cancel-operation">取消</button></div>` : ''}</div>`;
}

function figureTools(block) {
  const file = blockSourceFile(block);
  const isPdf = file && /\.pdf$/i.test(file.name);
  const isImage = file && /\.(png|jpe?g)$/i.test(file.name);
  const page = state.blockPages[block.id] ?? block.page ?? 1;
  const figure = state.figures[block.id];
  const notes = state.figureNotes[block.id] || [];
  const preview = state.figurePreviews[block.id];
  const attached = state.attachedImages[block.id] || [];
  const status = figure ? '<span class="pill ok">已重画 · TikZ</span>' : attached.length ? `<span class="pill ok">已贴入 ${attached.length} 幅截图</span>` : '';
  const sources = `${isPdf ? `<label class="page-pick">PDF 第 <input type="number" min="1" max="120" value="${escapeHtml(String(page))}" data-block-page="${block.id}" aria-label="截图页码"> 页</label><button type="button" class="button secondary small" data-action="pdf-page" data-id="${block.id}">截取原页</button>` : ''}${isImage ? `<button type="button" class="button secondary small" data-action="source-image" data-id="${block.id}">截取资料图片</button>` : ''}<button type="button" class="button secondary small" data-action="upload-block-image" data-id="${block.id}">上传截图</button>`;
  return `<details class="figure-tools" ${figure || attached.length ? 'open' : ''}>
    <summary><strong>原题图形 / 粘贴截图</strong>${status}<span class="tiny muted">可直接使用截图，无需识别重画</span></summary>
    ${preview ? `<img class="figure-preview" src="${escapeHtml(preview)}" alt="${escapeHtml(block.label)} 的 TikZ 图形预览">` : ''}
    ${notes.length ? `<ul class="figure-notes">${notes.map(note => `<li>${escapeHtml(note)}</li>`).join('')}</ul>` : ''}
    <div class="figure-sources">${sources}</div>
    <textarea class="image-paste" rows="2" data-paste-image="${block.id}" aria-label="${escapeHtml(block.label)} 的截图粘贴区" placeholder="点击这里，按 Ctrl+V 粘贴截图，也可拖入 PNG / JPG。"></textarea>
    ${attached.length ? `<div class="attached-images">${attached.map(image => `<div><img src="data:${image.mime};base64,${image.data}" alt="${image.id} · 老师粘贴的原题截图"><button type="button" class="button ghost small" data-action="remove-attached-image" data-id="${block.id}" data-image="${image.id}">移除${image.id}</button></div>`).join('')}</div>` : ''}
    <p class="tiny muted">截图直接用于网页讲义、PDF 和源码包，仅在本机排版，不发给文字模型；每题最多 8 幅、每幅 2 MB。识别重画仍是可选项，需要单独授权。</p>
    <details class="figure-editor"><summary>${figure ? '查看 / 修改坐标' : '手动填写坐标'}</summary>
      <textarea rows="8" spellcheck="false" data-figure-json="${block.id}" aria-label="${escapeHtml(block.label)} 的图形坐标 JSON" placeholder='{"points":[{"name":"O","x":0,"y":0},{"name":"A","x":-2,"y":0}],"circles":[{"center":"O","through":"A"}],"segments":[],"rightAngles":[],"angles":[]}'>${escapeHtml(figure ? JSON.stringify(figure, null, 1) : '')}</textarea>
      <div class="figure-actions"><button type="button" class="button secondary small" data-action="save-figure" data-id="${block.id}">保存并预览</button>${figure ? `<button type="button" class="button ghost small" data-action="clear-figure" data-id="${block.id}">清除图形</button>` : ''}</div>
      <p class="tiny muted">字段：points（name、x、y，可选 pos）、circles（center + through 或 radius）、segments（from、to，可选 style: dashed）、rightAngles / angles（at、from、to，角可加 label）、axes（坐标系）。</p>
    </details>
  </details>`;
}

export async function compareOriginal(button) {
  const block = state.problemBank.find(item => item.id === button.dataset.id);
  const file = block && blockSourceFile(block);
  if (!file?.raw || runtime.pending) return;
  const page = Number(state.blockPages[block.id] ?? block.page ?? 1);
  if (/\.pdf$/iu.test(file.name) && (!Number.isInteger(page) || page < 1 || page > 120)) { toast('页码应为 1—120 的整数。'); return; }
  const controller = new AbortController();
  runtime.pending = { controller, message: '正在本机打开原页，不调用模型…' };
  render();
  try {
    const image = /\.pdf$/iu.test(file.name) ? await pdfPageImage(file, page, controller.signal) : await dataUrlFromBlob(file.raw);
    if (!controller.signal.aborted) state.originalPages[block.id] = { image, page };
  } catch (error) {
    if (!controller.signal.aborted) toast(error.message || '原页读取失败，请重试。');
  } finally {
    runtime.pending = null;
    render();
  }
}

function originalTools(block) {
  const file = blockSourceFile(block);
  if (!file?.raw || !/\.(pdf|png|jpe?g)$/iu.test(file.name)) return '';
  const isPdf = /\.pdf$/iu.test(file.name);
  const page = state.blockPages[block.id] ?? block.page ?? 1;
  const original = state.originalPages[block.id];
  return `<details class="revision-editor" ${original ? 'open' : ''}><summary>对照原页${block.pageEnd > block.page ? `（本题跨第 ${block.page}—${block.pageEnd} 页）` : ''}</summary><p class="tiny muted">原页仅在本机打开，不调用模型；对照数字、公式、表格与小问后，可在下方修订题面。</p><div class="figure-sources">${isPdf ? `<label class="page-pick">PDF 第 <input type="number" min="1" max="120" value="${escapeHtml(String(page))}" data-block-page="${block.id}" aria-label="原页页码"> 页</label>` : ''}<button type="button" class="button secondary small" data-action="compare-original" data-id="${block.id}">${original ? '重新打开原页' : '打开原页'}</button></div>${original ? `<img src="${escapeHtml(original.image)}" alt="${escapeHtml(file.name)}${isPdf ? ` 第 ${original.page} 页` : ''}" style="display:block;max-width:100%;height:auto;margin-top:12px">` : ''}</details>`;
}

function revisionTools(block) {
  if (block.manual) return '';
  const revised = isRevised(block);
  return `<details class="revision-editor" ${revised ? 'open' : ''}><summary>${revised ? '已修订题面 · 讲义将标注“老师修订”' : '修订题面（修正公式或乱码）'}</summary>
    <textarea rows="4" maxlength="1500" data-revision="${block.id}" aria-label="${escapeHtml(block.label)} 的修订题面">${escapeHtml(revised ? state.revisions[block.id] : block.text)}</textarea>
    <p class="tiny muted">公式写成 $...$，例如 $\\angle ACB=90^\\circ$、$\\odot O$、$\\dfrac{1}{2}$。修订后的题面不再做原文逐字校验，请自行对照原题。</p>
    ${revised ? `<button type="button" class="button ghost small" data-action="reset-revision" data-id="${block.id}">恢复资料原文</button>` : ''}
  </details>`;
}

const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const stemCache = new Map();
const blockPreview = text => {
  const flat = String(text).replace(/\[图\d{1,3}\]/gu, '〔图〕').replace(/\s+/gu, ' ').trim();
  return flat.length > 46 ? `${flat.slice(0, 46)}…` : flat;
};

function stemPreview(block) {
  const images = blockImages(block);
  const stem = stemWithImages(problemStem(block), images);
  const figure = state.figures[block.id] || null;
  const key = `${block.id}\u0000${stem}\u0000${images.map(image => image.id).join(',')}\u0000${figure ? JSON.stringify(figure) : ''}`;
  if (stemCache.has(key)) return stemCache.get(key);
  let html;
  try { html = renderStemHtml({ stem, images, figure }, katex); }
  catch { html = `<div class="h-stem">${escapeHtml(stem)}</div>`; }
  if (stemCache.size > 400) stemCache.clear();
  stemCache.set(key, html);
  return html;
}

function blockMeta(block) {
  return [
    block.manual ? '手动添加' : block.sourceName,
    block.ref,
    block.page ? `第 ${block.page} 页` : '',
    block.label,
  ].filter(Boolean).map(item => `<span class="tiny muted">${escapeHtml(item)}</span>`).join(' · ');
}

function bankOptions(topic) {
  const groups = new Map();
  for (const block of state.problemBank) {
    if (state.problemSelections[block.id] || block.kind === '段落') continue;
    if (topic) {
      const owners = state.outline.flatMap(lesson => lesson.topics).filter(item => item.example?.id === block.id || item.practice?.id === block.id);
      if (owners.length && !owners.some(item => item.id === topic.id)) continue;
      if (!owners.length) {
        const wanted = bigrams(topic.title);
        const words = bigrams(`${/^\s*(?:题型|考点|知识点)/u.test(block.section || '') ? block.section : ''}${block.text}`);
        const shared = [...wanted].filter(word => words.has(word)).length;
        if (shared < Math.max(2, Math.ceil(wanted.size * 0.4))) continue;
      }
    }
    const key = block.manual ? '手动添加' : `${block.sourceName}${block.section ? ` · ${block.section}` : ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(`<option value="${escapeHtml(block.id)}">${escapeHtml(`${block.ref ? `${block.ref} ` : ''}${block.label}：${blockPreview(block.text)}`)}</option>`);
  }
  return [...groups].map(([label, options]) => `<optgroup label="${escapeHtml(label.slice(0, 60))}">${options.join('')}</optgroup>`).join('');
}

function problemCard(problem, options) {
  const { selection } = problem;
  const stem = problemStem(problem);
  const issue = stemIssue(stem);
  return `<article class="problem-block selected role-${selection.role}">
    <div class="problem-block-head">
      <span class="role-badge">${roleLabel(selection.role)}</span>
      <label class="field-inline">用途<select data-block-role="${problem.id}">${[['example', '例题'], ['practice', '练习']].map(([value, text]) => `<option value="${value}" ${selection.role === value ? 'selected' : ''}>${text}</option>`).join('')}</select></label>
      <label class="field-inline">层次<select data-block-level="${problem.id}">${['基础', '中档', '提升'].map(value => `<option ${selection.level === value ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
      <div class="block-meta">${blockMeta(problem)}</div>
      <button type="button" class="button ghost small block-remove" data-action="unselect-block" data-id="${problem.id}">移出</button>
    </div>
    <div class="block-stem h-qbody">${stemPreview(problem)}</div>
    ${issue ? `<p class="block-issue">${escapeHtml(issue)}，可在下方“修订题面”中修正。</p>` : ''}
    ${problem.solutionText ? `<details class="block-solution"><summary>资料原解答 · 供模型参考</summary><div>${renderRichText(problem.solutionText.replace(/\[图\d{1,3}\]/gu, ''), katex, { paragraphs: true })}</div></details>` : ''}
    ${options ? `<div class="block-swap"><label class="field-inline">换一道<select data-block-swap="${problem.id}"><option value="">从资料中选…</option>${options}</select></label></div>` : ''}
    ${originalTools(problem)}
    ${revisionTools(problem)}
    ${figureTools(problem)}
  </article>`;
}

function topicSlot(topic, position, lessonIndex, options) {
  options = bankOptions(topic);
  const problems = lessonProblems(lessonIndex).filter(problem => problem.selection.topicId === topic.id);
  const count = role => problems.filter(problem => problem.selection.role === role).length;
  const adder = (role, text) => options ? `<label class="field-inline">${text}<select data-topic-add="${topic.id}" data-role="${role}"><option value="">从资料中选一道…</option>${options}</select></label>` : '<span class="tiny muted">资料里没有其他可用题目，可在下方手动添加。</span>';
  const empty = ['example', 'practice'].filter(role => !count(role)).map(role => `<div class="slot-empty"><span>还没有${roleLabel(role)}</span>${adder(role, `选${roleLabel(role)}`)}</div>`).join('');
  const more = problems.length < LIMITS.topic && count('example') && count('practice') && options ? `<details class="slot-more"><summary>＋ 再加一道练习</summary>${adder('practice', '选练习')}</details>` : '';
  return `<section class="topic-slot">
    <div class="topic-slot-head"><h3>${NUMERALS[position] ?? position + 1}、${escapeHtml(topic.title)}</h3><span class="tiny muted">例题 ${count('example')} · 练习 ${count('practice')}</span></div>
    ${topic.evidence ? `<p class="topic-evidence">知识出处 · ${escapeHtml(topic.sourceName || '资料')}：${renderRichText(topic.evidence, katex)}</p>` : ''}
    ${problems.map(problem => problemCard(problem, options)).join('')}
    ${empty}${more}
  </section>`;
}

function browseCard(block, topics) {
  const choices = topics.flatMap((topic, index) => ['example', 'practice'].map(role => `<option value="${topic.id}|${role}">${NUMERALS[index] ?? index + 1}、${escapeHtml(topic.title.slice(0, 24))} · ${roleLabel(role)}</option>`)).join('');
  return `<article class="problem-block">
    <div class="problem-block-head">
      <div class="block-meta">${blockMeta(block)}</div>
      ${topics.length ? `<label class="field-inline">加入<select data-block-add="${block.id}"><option value="">选择知识点…</option>${choices}</select></label>` : ''}
      ${block.manual ? `<button type="button" class="icon-button" data-action="remove-block" data-id="${block.id}" aria-label="删除手动添加的题目">×</button>` : ''}
    </div>
    <div class="block-stem h-qbody">${stemPreview(block)}</div>
  </article>`;
}

function manualBlockForm(topics) {
  return `<details class="manual-block"><summary>＋ 手动添加题目（资料里没有合适的题时）</summary><div class="form-grid">
    <div class="field full"><label for="manual-text">题目正文</label><textarea id="manual-text" rows="3" maxlength="1500" placeholder="按原题抄写，5—1500 字符；公式写成 $...$。"></textarea></div>
    <div class="field"><label for="manual-topic">知识点</label><select id="manual-topic">${topics.map((topic, index) => `<option value="${topic.id}">${NUMERALS[index] ?? index + 1}、${escapeHtml(topic.title)}</option>`).join('')}</select></div>
    <div class="field"><label for="manual-role">用途</label><select id="manual-role"><option value="example">例题</option><option value="practice">练习</option></select></div>
    <div class="field"><label for="manual-level">层次</label><select id="manual-level"><option>基础</option><option>中档</option><option>提升</option></select></div>
    <div class="field full"><label for="manual-solution">资料原解答（可选）</label><textarea id="manual-solution" rows="2" maxlength="4000" placeholder="只用于给模型参考；没有可留空。"></textarea></div>
    <label class="checkbox"><input type="checkbox" id="manual-figure"> 原题含图</label>
  </div><button type="button" class="button secondary small" data-action="add-manual-block" ${topics.length ? '' : 'disabled'}>添加到第 ${state.blockLesson + 1} 课时</button></details>`;
}

export function renderHandoutSetup() {
  const active = state.blockLesson;
  const activeLesson = state.outline[active] || state.outline[0];
  const topics = lessonTopics(active);
  const counts = problemCounts(active);
  const options = bankOptions();
  const unfilled = state.outline.reduce((sum, lesson, index) => sum + lessonTopics(index).filter(topic => !lessonProblems(index).some(problem => problem.selection.topicId === topic.id)).length, 0);
  const issues = state.outline.flatMap((lesson, index) => lessonProblems(index)).filter(problem => stemIssue(problemStem(problem))).length;
  const rest = state.problemBank.filter(block => block.kind !== '段落' && !state.problemSelections[block.id]);
  const sidebar = state.outline.map((lesson, index) => {
    const item = problemCounts(index);
    return `<div class="summary-row"><span>第 ${index + 1} 课时 · ${lessonTopics(index).length} 个知识点</span><strong>例 ${item.example} · 练 ${item.practice}</strong></div>`;
  }).join('');
  return `<div class="content-grid"><div class="main-column">
    <section class="card"><div class="card-header"><span class="step-label">03</span><div><h2>按知识点配题，再生成讲义</h2><p class="muted">讲义按“知识点讲解 → 例题 → 练习”编排；题目引用资料原文，AI 只写知识讲解与逐题解答。</p></div></div><div class="card-body">
      <div class="notice">已按大纲配入资料原题；没有同类练习时保留空位，不用无关题凑数。下面显示完整题面、公式和原图，请先对照原页与原解答核对；需要调整时可换题、修订或移出。</div>
      ${state.blockNotice ? `<div class="notice warning">${escapeHtml(state.blockNotice)}</div>` : ''}
      <div class="lesson-tabs" role="tablist" aria-label="按课时配题">${state.outline.map((lesson, index) => `<button type="button" role="tab" aria-selected="${index === active}" class="${index === active ? 'active' : ''}" data-action="block-lesson" data-index="${index}">第 ${index + 1} 课时 · ${escapeHtml(lesson.title)}</button>`).join('')}</div>
      <div class="problem-bank-head"><div><strong>第 ${active + 1} 课时</strong><span class="tiny muted"> · ${topics.length} 个知识点 · 例题 ${counts.example} · 练习 ${counts.practice}</span></div><div class="bank-actions">${unfilled ? `<button type="button" class="button secondary small" data-action="auto-assign">为空缺的知识点自动配题</button>` : ''}<button type="button" class="button ghost small" data-action="refresh-blocks">按当前资料重新切分</button></div></div>
      <div class="topic-slots">${topics.length ? topics.map((topic, index) => topicSlot(topic, index, active, options)).join('') : '<p class="empty-files">本课时没有已启用的知识点，请返回大纲勾选。</p>'}</div>
      ${rest.length ? `<div class="bank-browse"><button type="button" class="button ghost small" data-action="toggle-browse" aria-expanded="${Boolean(state.browseOpen)}">${state.browseOpen ? '收起' : '浏览'}资料中其余 ${rest.length} 道题（完整题面）</button>${state.browseOpen ? `<div class="problem-bank">${rest.map(block => browseCard(block, topics)).join('')}</div>` : ''}</div>` : ''}
      ${manualBlockForm(topics)}
      <div id="handout-errors" class="error-summary" role="alert" ${state.handout.error ? '' : 'hidden'}>${escapeHtml(state.handout.error)}</div>
      ${state.handout.generated ? `<div class="handout-view-existing"><button type="button" class="button secondary small" data-action="view-handout">查看已生成讲义${state.handout.stale ? '（可能过期）' : ''}</button><span class="tiny muted">只改了图形时，网页预览即时更新；点击“重新编译 PDF”即可更新下载文件，不必再调用模型。</span></div>` : ''}
      ${handoutControls()}
    </div></section>
  </div><aside class="context-column"><section class="card"><div class="card-body"><h3>各课时配题</h3><div class="summary-list">${sidebar}<div class="summary-row"><span>未配题的知识点</span><strong>${unfilled} 个</strong></div>${issues ? `<div class="summary-row"><span>题面需检查</span><strong>${issues} 道</strong></div>` : ''}</div><div class="notice">每个知识点建议 1 道例题 + 1 道练习，最多 ${LIMITS.topic} 道；每课时最多 ${LIMITS.lesson} 道。</div><button type="button" class="button secondary small" data-action="download-outline">下载已确认大纲 .txt</button></div></section><section class="card"><div class="card-body"><h3>交付形式</h3><ul class="trust-list"><li>${icon('book')}<div><strong>学生版 PDF</strong><p>每个知识点先讲知识，再接例题与练习；答案留白，右侧笔记区。</p></div></li><li>${icon('edit')}<div><strong>教师版 PDF</strong><p>逐题分析、步骤与答案（AI 草稿，标注请核对）。</p></div></li><li>${icon('file')}<div><strong>.tex 源文件</strong><p>两版都附 XeLaTeX 源文件；含原图时另附带图片的源码压缩包。</p></div></li></ul><p class="disclaimer">当前课时：${activeLesson ? escapeHtml(activeLesson.title) : '未选择'}。题面修订与图形只保存在当前页面。</p></div></section></aside></div>
    <div class="stage-footer"><button class="button secondary" type="button" data-action="goto" data-stage="2">返回调整大纲</button><div class="footer-actions"><p class="footer-note">生成后请逐页核对公式、图形与解答</p><button class="button primary" type="button" data-action="goto" data-stage="4">进入课后反馈 ${icon('arrow')}</button></div></div>`;
}

function makeLesson(title, goal, topics, duration) {
  return { id: newId(), title, goal, duration: String(duration), topics: topics.map(title => ({ id: newId(), title, enabled: true })) };
}

export function buildOutline() {
  const r = state.requirements;
  const count = Number(r.lessons);
  const sample = [
    ['找角、证切线与圆中动点', '将圆中的角转化为三角形的角，把相切与运动转化为可证明或计算的条件。', ['圆周角、圆心角与直径', '三点定圆与三角形外心', '切线的判定与证明', '圆的平移动点与圆中相似']],
    ['长度、面积、旋转与最值', '理解弧长与面积公式，学习图形转化，并尝试运动与最值问题。', ['正多边形与弧长', '面积转化与圆锥', '旋转中的路径与扫过面积', '圆中的最值问题']],
  ];
  state.outline = Array.from({ length: count }, (_, index) => {
    if (state.example && sample[index]) return makeLesson(...sample[index], r.minutes);
    return makeLesson(`${r.topic.trim()} · 第 ${index + 1} 课时`, '请根据资料补充本课时希望学生理解或掌握的内容。', ['知识讲解（请填写具体知识点）', '例题示范（请填写具体题型）', '独立练习与小结（请补充）'], r.minutes);
  });
  state.outlineConfirmed = false;
  state.outlineStale = false;
  state.outlineOrigin = state.example ? 'demo' : 'manual';
  state.outlineMeta = null;
  state.feedback = initialState().feedback;
  resetProblemAssignments();
  state.stage = 2;
  render(true);
  toast('演示大纲已准备好。请编辑后确认；本次未调用 AI。');
}

function validateOutline() {
  const errors = [];
  state.outline.forEach((lesson, index) => {
    if (!lesson.title.trim()) errors.push(`第 ${index + 1} 课时缺少标题`);
    if (!Number.isInteger(Number(lesson.duration)) || Number(lesson.duration) < 1 || Number(lesson.duration) > 240) errors.push(`第 ${index + 1} 课时时长应为 1—240 的整数分钟`);
    const topics = lesson.topics.filter(topic => topic.enabled);
    if (!topics.length) errors.push(`第 ${index + 1} 课时至少保留一项教学内容`);
    if (topics.some(topic => !topic.title.trim())) errors.push(`第 ${index + 1} 课时存在未命名的教学内容`);
  });
  showErrors('#outline-errors', errors);
  return !errors.length;
}

function invalidateOutline() {
  state.outlineConfirmed = false;
  markHandoutStale();
  markFeedbackStale();
  const validIds = confirmedTopics().map(topic => topic.id);
  state.feedback.status = Object.fromEntries(Object.entries(state.feedback.status).filter(([id]) => validIds.includes(id)));
  renderStepper();
  const total = $('#outline-total');
  if (total) total.textContent = `${outlineTotal()} 分钟`;
  const warning = $('#duration-warning');
  if (warning) warning.hidden = outlineTotal() === Number(state.requirements.lessons) * Number(state.requirements.minutes);
}

export function downloadOutline() {
  const r = state.requirements;
  const origin = state.outlineOrigin === 'ai' ? `由 ${state.outlineMeta.model} 生成、老师编辑并确认；出处匹配不等于数学核验。` : '由预设模板与人工编辑形成，未调用 AI。';
  const text = [`${r.topic} · 已确认教学大纲`, origin, `${r.grade} ${r.subject}｜${r.level}`, `教学要求：${r.notes || '无'}`, ...(state.outlineMeta?.warnings || []).map(warning => `待注意：${warning}`), ...state.outline.map((lesson, index) => `第 ${index + 1} 课时：${lesson.title}（${lesson.duration} 分钟）\n教学目标：${lesson.goal}\n${lesson.topics.filter(topic => topic.enabled).map(topic => `- ${topic.title}${topic.evidence ? `\n  出处：${topic.sourceName}\n  摘录：${topic.evidence}` : topic.sourceEdited ? '\n  老师修改，需重新核对出处。' : ''}`).join('\n')}`)].join('\n\n');
  downloadText(text, '已确认教学大纲.txt');
}

export function addManualBlock() {
  const text = $('#manual-text')?.value.trim() || '';
  const solutionText = $('#manual-solution')?.value.trim() || '';
  const role = $('#manual-role')?.value === 'practice' ? 'practice' : 'example';
  const level = ['基础', '中档', '提升'].includes($('#manual-level')?.value) ? $('#manual-level').value : '基础';
  const hasFigure = Boolean($('#manual-figure')?.checked);
  const topicId = $('#manual-topic')?.value || '';
  if (!lessonTopics(state.blockLesson).some(topic => topic.id === topicId)) { toast('请先选择这道题所属的知识点。'); return; }
  if (text.length < 5 || text.length > 1500) { toast('题目正文应为 5—1500 字符。'); return; }
  if (solutionText.length > 4000) { toast('资料原解答不能超过 4000 字符。'); return; }
  const limit = addLimit(state.blockLesson, topicId, role);
  if (limit) { toast(limit); return; }
  const id = `block-manual-${Date.now().toString(36)}-${manualBlockId++}`;
  state.problemBank.push({ id, manual: true, sourceId: 'manual', sourceName: '手动录入', label: '手动题目', text, solutionText, page: undefined, hasFigure, figures: [] });
  selectBlock(id, state.blockLesson, topicId, role, level);
  state.handout.error = '';
  markHandoutStale();
  render();
  toast(`已加入第 ${state.blockLesson + 1} 课时${hasFigure ? '；原题图形可截图识别后重画' : ''}。`);
}

export function removeBlock(id) {
  delete state.problemSelections[id];
  for (const key of ['figures', 'figureNotes', 'figurePreviews', 'attachedImages', 'revisions', 'blockPages']) delete state[key][id];
  state.problemBank = state.problemBank.filter(block => block.id !== id || !block.manual);
  markHandoutStale();
  render();
}

export function unselectBlock(id) {
  if (!state.problemSelections[id]) return;
  delete state.problemSelections[id];
  markHandoutStale();
  render();
}

export function placeBlock(id, topicId, role, replaceId = '') {
  const lessonIndex = state.blockLesson;
  if (!lessonTopics(lessonIndex).some(topic => topic.id === topicId) || !['example', 'practice'].includes(role)) return;
  if (state.problemSelections[id]) { toast('这道题已经配给其他知识点。'); render(); return; }
  const limit = addLimit(lessonIndex, topicId, role, replaceId);
  if (limit) { toast(limit); render(); return; }
  const previous = replaceId ? state.problemSelections[replaceId] : null;
  if (previous) delete state.problemSelections[replaceId];
  if (!selectBlock(id, lessonIndex, topicId, role, previous?.level, previous?.order)) return;
  state.handout.error = '';
  markHandoutStale();
  render();
}
export function addLesson() {
  if (state.outline.length >= 4) return;
  state.outline.push(makeLesson('新增课时', '', [''], state.requirements.minutes));
  invalidateOutline();
  render();
}

export function removeLesson(id) {
  if (state.outline.length <= 1) return;
  if (!window.confirm('删除此课时及其教学内容？已选入该课时的题目会一并移出。')) return;
  const index = state.outline.findIndex(lesson => lesson.id === id);
  if (index < 0) return;
  state.outline = state.outline.filter((lesson, lessonIndex) => lessonIndex !== index);
  for (const [selected, selection] of Object.entries(state.problemSelections)) {
    if (selection.lessonIndex === index) delete state.problemSelections[selected];
    else if (selection.lessonIndex > index) selection.lessonIndex -= 1;
  }
  state.blockLesson = Math.min(state.blockLesson, state.outline.length - 1);
  invalidateOutline();
  render();
}

export function addTopic(id) {
  const lesson = state.outline.find(item => item.id === id);
  if (!lesson || lesson.topics.length >= 8) return;
  const topic = { id: newId(), title: '', enabled: true };
  lesson.topics.push(topic);
  invalidateOutline();
  render();
  $(`[data-topic="${topic.id}"][data-key="title"]`).focus();
}

export function removeTopic(id) {
  state.outline.forEach(lesson => { lesson.topics = lesson.topics.filter(topic => topic.id !== id); });
  for (const [selected, selection] of Object.entries(state.problemSelections)) if (selection.topicId === id) delete state.problemSelections[selected];
  invalidateOutline();
  render();
}

export function confirmOutline() {
  if (!validateOutline()) return;
  state.outlineConfirmed = true;
  state.outlineStale = false;
  state.handoutSetup = true;
  state.handout.error = '';
  state.blockLesson = Math.min(state.blockLesson, state.outline.length - 1);
  const added = autoAssignProblems();
  state.stage = 3;
  render(true);
  toast(added ? `大纲已确认，已为知识点自动配好 ${added} 道资料原题。可直接生成讲义，或先换题。` : '大纲已确认。请为每个知识点配题，再生成讲义草稿。');
}

export function refreshBlocks() {
  refreshProblemBank();
  const added = autoAssignProblems();
  render();
  toast(`已按当前资料重新切分题目${added ? `，并为空缺的知识点补配 ${added} 道` : ''}；仍存在的题目保留原配置与修订。`);
}

export function autoAssign() {
  const added = autoAssignProblems();
  render();
  toast(added ? `已补配 ${added} 道题。` : '资料里没有找到与空缺知识点相关的题目，可从下拉框选择或手动添加。');
}

export function clearFigure(id) {
  delete state.figures[id];
  delete state.figureNotes[id];
  delete state.figurePreviews[id];
  render();
  toast('重画的图形已清除；有原图时讲义使用原图。');
}

export function removeAttachedImage(id, imageId) {
  state.attachedImages[id] = (state.attachedImages[id] || []).filter(image => image.id !== imageId);
  if (!state.attachedImages[id].length) delete state.attachedImages[id];
  invalidateImageLayout();
  render();
  toast('截图已移除；已生成讲义的 PDF 需重新编译。');
}

export function resetRevision(id) {
  delete state.revisions[id];
  markHandoutStale();
  render();
}

export function initOutline() {
  document.addEventListener('submit', event => {
    if (event.target.id === 'requirements-form') {
      event.preventDefault();
      void generateAiOutline();
    }
  });
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.dataset.lesson) {
      const lesson = state.outline.find(item => item.id === input.dataset.lesson);
      if (lesson) { lesson[input.dataset.key] = input.value; invalidateOutline(); }
    }
    if (input.dataset.topic) {
      const topic = state.outline.flatMap(lesson => lesson.topics).find(item => item.id === input.dataset.topic);
      if (topic) {
        topic[input.dataset.key] = input.type === 'checkbox' ? input.checked : input.value;
        if (input.dataset.key === 'title' && topic.evidence) {
          delete topic.evidence;
          delete topic.sourceId;
          delete topic.sourceName;
          topic.sourceEdited = true;
          $(`[data-evidence="${topic.id}"]`).textContent = '老师已修改此项，请重新核对资料出处。';
        }
        if (input.dataset.key === 'enabled') syncSelectAll();
        invalidateOutline();
      }
    }
    if (input.dataset.revision) { state.revisions[input.dataset.revision] = input.value; markHandoutStale(); }
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (input.dataset.revision) render();
    if (input.dataset.blockSwap && input.value) {
      const selection = state.problemSelections[input.dataset.blockSwap];
      if (selection) placeBlock(input.value, selection.topicId, selection.role, input.dataset.blockSwap);
    }
    if (input.dataset.topicAdd && input.value) placeBlock(input.value, input.dataset.topicAdd, input.dataset.role === 'practice' ? 'practice' : 'example');
    if (input.dataset.blockAdd && input.value) {
      const [topicId, role] = input.value.split('|');
      placeBlock(input.dataset.blockAdd, topicId, role);
    }
    if (input.dataset.blockRole) {
      const id = input.dataset.blockRole;
      const selection = state.problemSelections[id];
      if (selection) {
        const next = input.value === 'practice' ? 'practice' : 'example';
        const limit = next === selection.role ? '' : addLimit(selection.lessonIndex, selection.topicId, next, id);
        if (limit) {
          input.value = selection.role;
          toast(limit);
          return;
        }
        selection.role = next;
        markHandoutStale();
        render();
      }
    }
    if (input.dataset.blockLevel) {
      const selection = state.problemSelections[input.dataset.blockLevel];
      if (selection && ['基础', '中档', '提升'].includes(input.value)) {
        selection.level = input.value;
        markHandoutStale();
        render();
      }
    }
    if (input.dataset.selectAll) {
      const lesson = state.outline.find(item => item.id === input.dataset.selectAll);
      if (lesson) {
        lesson.topics.forEach(topic => { topic.enabled = input.checked; });
        invalidateOutline();
        render();
      }
    }
  });
}
