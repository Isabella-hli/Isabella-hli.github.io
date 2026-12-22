import { initSources, loadExample, modelStatusCard, processFiles, removeFile, renderRequirements, validateRequirements } from './app-sources.mjs';
import { addLesson, addManualBlock, addTopic, autoAssign, buildOutline, clearFigure, compareOriginal, confirmOutline, downloadOutline, initOutline, refreshBlocks, removeAttachedImage, removeBlock, removeLesson, removeTopic, resetRevision, renderOutline, unselectBlock } from './app-outline.mjs';
import { attachPdfPage, attachSourceImage, beginBlockImageUpload, closeCrop, compileHandoutDocument, confirmCrop, generateHandoutDraft, initHandout, renderPreview, resolveReview, reviewHandoutDraft, saveFigure } from './app-handout.mjs';
import { copyFeedback, downloadFeedback, initFeedback, renderFeedback } from './app-feedback.mjs';

'use strict';

export const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const icons = {
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  file: '<path d="M14 3H5v18h14V8l-5-5Z"/><path d="M14 3v5h5M8 12h8m-8 4h6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V3H3v13h5"/>',
  edit: '<path d="m15 4 5 5-11 11H4v-5L15 4Zm-2 2 5 5"/>',
  book: '<path d="M3 5c4-1 6-1 9 1 3-2 5-2 9-1v15c-4-1-6-1-9 1-3-2-5-2-9-1V5Zm9 1v15"/>',
};
export const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.file}</svg>`;
let nextId = 1;
let toastTimer;
export const newId = () => `item-${nextId++}`;
export const initialState = () => ({
  stage: 1,
  example: false,
  files: [],
  requirements: { topic: '', grade: '初三', subject: '数学', lessons: '2', minutes: '55', level: '基础巩固＋适度提升', notes: '', reference: '' },
  outline: [],
  outlineConfirmed: false,
  outlineStale: false,
  outlineOrigin: 'demo',
  outlineMeta: null,
  sourceReviewed: false,
  visionConsent: false,
  visionProofread: true,
  originalPages: {},
  requestError: '',
  version: 'student',
  handoutConsent: false,
  handoutSetup: true,
  problemBank: [],
  problemSelections: {},
  figures: {},
  figureNotes: {},
  figurePreviews: {},
  attachedImages: {},
  revisions: {},
  blockPages: {},
  blockLesson: 0,
  blockNotice: '',
  browseOpen: false,
  handout: { generated: false, lessons: [], model: '', provider: '', warnings: [], stale: false, error: '', partial: false, compile: null, reviewError: '', reviewModel: '' },
  feedback: { status: {}, supplement: '', homework: '', consent: false, output: '', origin: null, model: '', warnings: [], generated: false, reviewed: false, stale: false },
});
export let state = initialState();
export let service = { available: false, checked: false, configured: false };
export const runtime = { pending: null, compilePoll: null };
const stages = [
  ['资料与要求', '明确这节课的目标'],
  ['确认教学大纲', '内容与节奏，由你决定'],
  ['讲义预览', '学生版与教师版'],
  ['课后反馈', '记录课堂，传递进步'],
];

export function toast(message) {
  $('#toast').textContent = message;
  $('#toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 4500);
}

export function markHandoutStale() {
  state.handoutConsent = false;
  state.handout.error = '';
  if ($('#handout-consent')) $('#handout-consent').checked = false;
  if (!state.handout.generated) return;
  state.handout.stale = true;
}

export function markFeedbackStale() {
  state.feedback.consent = false;
  const consentBox = $('#feedback-consent');
  if (consentBox) consentBox.checked = false;
  if (state.feedback.generated) {
    state.feedback.stale = true;
    state.feedback.reviewed = false;
  }
}

export function updateTaskSummary() {
  $('#sidebar-project-name').textContent = state.requirements.topic.trim() || '未命名备课任务';
  $('#sidebar-project-meta').textContent = `${state.requirements.grade} · ${state.requirements.subject} · ${state.requirements.lessons} 课时`;
}

function canVisit(stage) {
  if (stage === 1) return true;
  if (stage === 2) return state.outline.length > 0;
  return state.outlineConfirmed;
}

export function renderStepper() {
  $('#stepper').innerHTML = stages.map(([title, subtitle], index) => {
    const stage = index + 1;
    const active = state.stage === stage;
    return `<button type="button" class="step ${active ? 'active' : stage < state.stage ? 'done' : ''} ${!canVisit(stage) ? 'locked' : ''}" data-action="goto" data-stage="${stage}" ${canVisit(stage) ? '' : 'disabled'} ${active ? 'aria-current="step"' : ''}><span class="step-number">${stage < state.stage ? icon('check') : `0${stage}`}</span><span class="step-copy"><strong>${title}</strong><small>${subtitle}</small></span></button>`;
  }).join('');
}

export function syncSelectAll() {
  $$('[data-select-all]').forEach(box => {
    const lesson = state.outline.find(item => item.id === box.dataset.selectAll);
    if (!lesson) return;
    const enabled = lesson.topics.filter(topic => topic.enabled).length;
    box.checked = enabled > 0 && enabled === lesson.topics.length;
    box.indeterminate = enabled > 0 && enabled < lesson.topics.length;
  });
}

export function render(scroll = false) {
  updateTaskSummary();
  renderStepper();
  const headings = [
    ['把备课的时间，还给教学。', '从手边的资料出发，让每一份讲义，都贴合这一次课堂。'],
    ['先定好课堂的节奏。', '先确认讲什么、怎么练，再进入讲义制作。'],
    ['一份内容，两种课堂视角。', '由已确认大纲生成讲义，学生版与教师版分别交付。'],
    ['让课堂的收获，被看见。', '从真实课堂记录出发，整理一份清晰、具体的家长反馈。'],
  ];
  $('#page-title').textContent = headings[state.stage - 1][0];
  $('#page-description').textContent = headings[state.stage - 1][1];
  $('#stage').innerHTML = [renderRequirements, renderOutline, renderPreview, renderFeedback][state.stage - 1]();
  syncSelectAll();
  if (scroll) window.scrollTo({ top: 0, behavior: 'instant' });
}

export async function checkService() {
  const previous = `${service.provider}/${service.model}`;
  const previousVision = `${service.vision?.provider}/${service.vision?.model}`;
  try {
    if (!['http:', 'https:'].includes(location.protocol)) throw new Error();
    const response = await fetch('/api/status', { signal: AbortSignal.timeout(20000) });
    if (!response.ok) throw new Error();
    const payload = await response.json();
    const status = payload?.data;
    if (payload?.code !== 0 || typeof status?.csrfToken !== 'string') throw new Error();
    service = { ...status, available: true, checked: true };
  } catch { service = { available: false, configured: false, checked: true }; }
  if (previous !== `${service.provider}/${service.model}`) {
    state.sourceReviewed = false;
    state.feedback.consent = false;
    state.handoutConsent = false;
    if ($('#sources-reviewed')) $('#sources-reviewed').checked = false;
    if ($('#feedback-consent')) $('#feedback-consent').checked = false;
    if ($('#handout-consent')) $('#handout-consent').checked = false;
  }
  $('#service-badge').textContent = service.configured ? 'AI 大纲与讲义草稿 · 待人工核对' : service.available ? '本地解析可用 · 待配置模型' : '离线演示 · 未启动服务';
  if ($('#model-status')) $('#model-status').innerHTML = modelStatusCard();
  if ($('#model-destination')) $('#model-destination').textContent = service.configured ? `${service.provider}（${service.model}）` : '尚未配置的模型服务';
  if (previousVision !== `${service.vision?.provider}/${service.vision?.model}`) state.visionConsent = false;
  if (state.stage === 1 && !runtime.pending) render();
}

export async function apiPost(path, body, headers, signal) {
  const response = await fetch(path, { method: 'POST', headers: { ...headers, 'X-Workspace-Token': service.csrfToken }, body, signal });
  let result;
  try { result = await response.json(); } catch { throw new Error('本地服务返回异常，请确认已启动服务后重试。'); }
  if (!response.ok || result.code !== 0) throw new Error(result.msg || '请求失败，请重试。');
  return result.data;
}

export function dataUrlFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('图片读取失败，请重新选择。'));
    reader.readAsDataURL(blob);
  });
}

export async function pdfPageImage(file, page, signal) {
  const response = await fetch('/api/page', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      'X-Page-Number': String(page),
      'X-Workspace-Token': service.csrfToken,
    },
    body: file.raw,
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(60000)]) : AbortSignal.timeout(60000),
  });
  if (!response.ok) {
    let message = '页面渲染失败，请稍后重试。';
    try { message = (await response.json()).msg || message; } catch { /* The binary route may fail before JSON. */ }
    throw new Error(message);
  }
  const blob = await response.blob();
  if (!/^image\//u.test(blob.type) || blob.size > 20 * 1024 * 1024) throw new Error('渲染页面无效或过大。');
  return dataUrlFromBlob(blob);
}

export function showErrors(target, messages) {
  const container = $(target);
  container.hidden = messages.length === 0;
  container.textContent = messages.join('；');
  if (messages.length) {
    container.scrollIntoView({ block: 'center', behavior: 'smooth' });
    container.tabIndex = -1;
    container.focus({ preventScroll: true });
  }
}

export function downloadText(text, filename) {
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

export function dataUrlBytes(url) {
  const base64 = url.slice(url.indexOf(',') + 1);
  return Math.ceil(base64.length * 3 / 4);
}
export function resetState() {
  state = initialState();
}

const actions = {
  'help': () => $('#help-dialog').showModal(),
  'close-help': () => $('#help-dialog').close(),
  'workspace': () => { state.stage = 1; render(true); },
  'restart': () => { if (window.confirm('将清空当前页面内的资料清单、大纲和反馈，是否重新开始？原始文件不会被删除。')) { resetState(); render(true); } },
  'load-example': loadExample,
  'refresh-service': checkService,
  'extract-files': () => { for (const file of state.files) { file.error = ''; file.visionError = ''; } void processFiles(); },
  'retry-file': button => { const file = state.files.find(item => item.id === button.dataset.id); if (file) { file.error = ''; file.visionError = ''; void processFiles(file); } },
  'cancel-operation': () => runtime.pending?.controller.abort(),
  'demo-outline': () => { if (!validateRequirements()) return; if (state.outline.length && !window.confirm('使用演示／人工模板会替换当前大纲并清空反馈，是否继续？')) return; buildOutline(); },
  'goto': button => { const stage = Number(button.dataset.stage); if (stage >= 1 && stage <= 4 && canVisit(stage)) { state.stage = stage; render(true); } },
  'remove-file': button => removeFile(button.dataset.id),
  'add-lesson': addLesson,
  'remove-lesson': button => removeLesson(button.dataset.id),
  'add-topic': button => addTopic(button.dataset.id),
  'remove-topic': button => removeTopic(button.dataset.id),
  'confirm-outline': confirmOutline,
  'generate-handout': () => { void generateHandoutDraft(); },
  'review-handout': () => { void reviewHandoutDraft(); },
  'resolve-review': button => resolveReview(button),
  'recompile-handout': () => { void compileHandoutDocument(); },
  'version': button => { state.version = button.dataset.version === 'teacher' ? 'teacher' : 'student'; render(); },
  'block-lesson': button => {
    const index = Number(button.dataset.index);
    if (!Number.isInteger(index) || index < 0 || index >= state.outline.length) return;
    state.blockLesson = index;
    render();
  },
  'edit-problems': () => { state.handoutSetup = true; render(true); },
  'view-handout': () => {
    if (!state.handout.generated) return;
    state.handoutSetup = false;
    state.stage = 3;
    render(true);
  },
  'refresh-blocks': refreshBlocks,
  'auto-assign': autoAssign,
  'toggle-browse': () => { state.browseOpen = !state.browseOpen; render(); },
  'add-manual-block': addManualBlock,
  'remove-block': button => removeBlock(button.dataset.id),
  'unselect-block': button => unselectBlock(button.dataset.id),
  'compare-original': button => { void compareOriginal(button); },
  'pdf-page': button => { void attachPdfPage(button); },
  'source-image': button => { void attachSourceImage(button); },
  'upload-block-image': beginBlockImageUpload,
  'remove-attached-image': button => removeAttachedImage(button.dataset.id, button.dataset.image),
  'save-figure': button => { void saveFigure(button); },
  'clear-figure': button => clearFigure(button.dataset.id),
  'reset-revision': button => resetRevision(button.dataset.id),
  'confirm-crop': () => { void confirmCrop(); },
  'insert-crop': () => { void confirmCrop(true); },
  'close-crop': closeCrop,
  'download-outline': downloadOutline,
  'copy-feedback': copyFeedback,
  'download-feedback': downloadFeedback,
};

document.addEventListener('click', event => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  if (button.tagName === 'A') event.preventDefault();
  if (button.disabled || button.closest('fieldset:disabled')) return;
  if (runtime.pending && !['cancel-operation', 'help', 'close-help'].includes(button.dataset.action)) { toast('请等待当前操作完成，或先取消。'); return; }
  actions[button.dataset.action]?.(button);
});

initSources();
initOutline();
initHandout();
initFeedback();
render();
void checkService();
