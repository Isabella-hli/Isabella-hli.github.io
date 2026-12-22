import katex from './vendor/katex/katex.mjs';
import { renderHandoutHtml } from './handout-html.mjs';
import { $, apiPost, clamp, dataUrlBytes, dataUrlFromBlob, escapeHtml, icon, pdfPageImage, render, runtime, service, state, toast } from './app.js';
import { collectSources } from './app-sources.mjs';
import { LIMITS, attachBlockImage, blockImages, blockSourceFile, handoutControls, isRevised, lessonProblems, lessonTopics, problemCounts, problemStem, renderHandoutSetup, stemWithImages } from './app-outline.mjs';

let cropState = null;
let cropDrag = null;
let blockImageTarget = null;

export async function generateHandoutDraft() {
  if (runtime.pending) return;
  const errors = [];
  if (!service.available || !service.configured) errors.push('请先完成右侧模型配置并重新检查');
  if (!state.handoutConsent) errors.push('请先勾选发送授权：讲义会发送已核对的资料、所选题目文字（不含图形）与已确认大纲');
  const sources = collectSources();
  if (!sources.length) errors.push('没有可发送的资料文字，请返回上一步读取资料或粘贴摘录');
  if (sources.reduce((sum, source) => sum + source.text.length, 0) > 600000) errors.push('资料合计超过 600000 字符，请返回上一步缩减摘录');
  const lessons = state.outline.map((lesson, index) => {
    const topics = lessonTopics(index);
    const problems = lessonProblems(index);
    const counts = problemCounts(index);
    if (!topics.length) errors.push(`第 ${index + 1} 课时没有已启用的教学内容`);
    if (!problems.length) errors.push(`第 ${index + 1} 课时还没有配题，请为知识点选择例题或练习`);
    if (counts.total > LIMITS.lesson) errors.push(`第 ${index + 1} 课时超过 ${LIMITS.lesson} 道题，请减少`);
    if (counts.example > LIMITS.example) errors.push(`第 ${index + 1} 课时例题超过 ${LIMITS.example} 道，请调整用途`);
    if (counts.practice > LIMITS.practice) errors.push(`第 ${index + 1} 课时练习超过 ${LIMITS.practice} 道，请调整用途`);
    return { lesson, topics, problems, counts };
  });
  if (errors.length) {
    state.handout.error = errors.join('；');
    render();
    return;
  }
  const controller = new AbortController();
  runtime.pending = { controller, message: `正在生成第 1 / ${lessons.length} 课时讲义…` };
  state.handout.error = '';
  render();
  const results = [];
  const warnings = [];
  let model = '';
  let provider = '';
  try {
    for (const [index, item] of lessons.entries()) {
      if (controller.signal.aborted) break;
      runtime.pending.message = `正在生成第 ${index + 1} / ${lessons.length} 课时讲义（${item.problems.length} 道题），通常 1–3 分钟，最长约 10 分钟…`;
      render();
      const result = await apiPost('/api/handout', JSON.stringify({
        consent: true,
        requirements: { topic: state.requirements.topic, grade: state.requirements.grade, subject: state.requirements.subject, level: state.requirements.level, notes: state.requirements.notes },
        lesson: {
          title: item.lesson.title,
          goal: item.lesson.goal,
          duration: item.lesson.duration,
          topics: item.topics.map(topic => ({ title: topic.title, sourceId: topic.sourceId || '', sourceName: topic.sourceName || '', evidence: topic.evidence || '' })),
        },
        lessonIndex: index + 1,
        lessonCount: lessons.length,
        sources,
        problems: item.problems.map(problem => ({
          id: problem.id,
          topic: problem.topicIndex,
          role: problem.selection.role,
          level: problem.selection.level,
          label: problem.label,
          text: problemStem(problem),
          revised: isRevised(problem),
          hasFigure: problem.selection.hasFigure === true,
          solutionText: problem.solutionText || '',
          sourceId: problem.manual ? 'manual' : problem.sourceId,
          manual: problem.manual === true,
        })),
      }), { 'Content-Type': 'application/json' }, AbortSignal.any([controller.signal, AbortSignal.timeout(620000)]));
      const byId = new Map((result.lesson.solutions || []).map(solution => [solution.problemId, solution]));
      const problems = item.problems.map(problem => {
        const solution = byId.get(problem.id);
        const solved = solution && (solution.analysis || solution.intro || solution.steps?.length || solution.answer);
        return {
          id: problem.id,
          topic: problem.topicIndex,
          role: problem.selection.role,
          level: problem.selection.level,
          label: problem.label,
          stem: problemStem(problem),
          images: blockImages(problem),
          sourceName: problem.sourceName,
          page: problem.page,
          manual: problem.manual === true,
          revised: isRevised(problem),
          hasFigure: problem.selection.hasFigure === true,
          sourceSolution: problem.solutionText || '',
          sourceSolutionTagged: problem.solutionTagged === true,
          solution: solved ? {
            title: solution.title || '',
            intro: solution.intro || '',
            analysis: solution.analysis || '',
            steps: solution.steps || [],
            answer: solution.answer || '',
            summary: solution.summary || '',
            cautions: solution.cautions || [],
          } : null,
        };
      });
      results.push({
        lessonIndex: index + 1,
        title: item.lesson.title,
        goal: item.lesson.goal,
        duration: Number(item.lesson.duration),
        sections: result.lesson.sections,
        summary: result.lesson.summary,
        problems,
      });
      warnings.push(...result.warnings.map(warning => `第 ${index + 1} 课时：${warning}`));
      model = result.model;
      provider = result.provider;
    }
    if (controller.signal.aborted) throw new Error('已取消生成，已完成的课时仍保留。');
    state.handout = { generated: true, lessons: results, model, provider, warnings, stale: false, error: '', partial: false, compile: null, reviewError: '', reviewModel: '' };
    state.handoutConsent = false;
    state.handoutSetup = false;
    runtime.pending.message = '讲义草稿已生成，正在复核答案并重写为范例风格…';
    render();
    await reviewHandoutLessons(controller.signal);
    if (state.handout.reviewError) toast('讲义已生成，但部分课时答案复核未完成，可在右侧点击“重新复核答案”。');
    else toast(service.latex?.available ? '讲义已生成，答案已复核；PDF 正在后台编译。' : '讲义已生成，答案已复核；本机未检测到 XeLaTeX，暂不能下载 PDF。');
  } catch (error) {
    const message = controller.signal.aborted ? '已取消生成，已完成的课时仍保留。' : error.name === 'TimeoutError' ? '本课时生成超时，请重试；已完成的课时仍保留。' : error.message || '生成失败，请检查本地服务。';
    if (results.length) {
      state.handout = { generated: true, lessons: results, model, provider, warnings, stale: true, error: message, partial: true, compile: null, reviewError: '', reviewModel: '' };
      state.handoutSetup = false;
      toast('部分课时已生成，后续课时失败；已生成部分可先预览，可返回选题后重新生成。');
    } else {
      state.handout.error = message;
    }
  } finally {
    runtime.pending = null;
    render(true);
  }
  if (state.handout.generated && !state.handout.compile && service.latex?.available) void compileHandoutDocument();
}

function applyReviewItem(problem, item) {
  const conflict = item.status === 'conflict';
  const fallbackNote = item.status === 'unverified'
    ? '含图或信息不足，未能独立重解，已按原解答重写表述，请核对图形关系。'
    : item.status === 'solved' ? '无资料原答案，由 AI 独立解答，请核对。' : '';
  const note = conflict ? (item.conflictNote || '独立重解与原答案不一致，请老师裁决。') : (item.reviewNote || fallbackNote);
  problem.review = { ...item, note, decision: null };
  if (!conflict && item.solution && (item.solution.steps?.length || item.solution.intro || item.solution.answer)) {
    problem.solution = {
      ...item.solution,
      title: item.solution.title || problem.solution?.title || '',
      intro: item.solution.intro || problem.solution?.intro || '',
      cautions: item.solution.cautions || [],
      origin: 'review',
    };
  }
}

async function reviewHandoutLessons(signal) {
  const lessons = state.handout.lessons;
  const failures = [];
  for (const [index, lesson] of lessons.entries()) {
    const targets = lesson.problems.filter(problem => problem.solution || problem.sourceSolution);
    if (!targets.length) continue;
    if (runtime.pending) runtime.pending.message = `正在复核第 ${index + 1} / ${lessons.length} 课时答案（独立重解 → 比对 → 重写），通常 1—3 分钟…`;
    render();
    const sections = Array.isArray(lesson.sections) ? lesson.sections : [];
    try {
      const result = await apiPost('/api/review', JSON.stringify({
        consent: true,
        requirements: { topic: state.requirements.topic, grade: state.requirements.grade, subject: state.requirements.subject, level: state.requirements.level },
        lesson: { title: lesson.title, goal: lesson.goal || '', topics: sections.map(section => ({ title: section.title })) },
        problems: targets.map(problem => ({
          id: problem.id,
          topic: Number.isInteger(problem.topic) ? Math.min(Math.max(problem.topic, 0), Math.max(sections.length - 1, 0)) : 0,
          role: problem.role,
          level: problem.level,
          label: problem.label,
          text: problem.stem,
          hasFigure: problem.hasFigure === true,
          sourceSolution: problem.sourceSolution || '',
          sourceSolutionTagged: problem.sourceSolutionTagged === true,
          draft: problem.solution || null,
        })),
      }), { 'Content-Type': 'application/json' }, AbortSignal.any([signal, AbortSignal.timeout(600000)]));
      const byId = new Map((result.problems || []).map(item => [item.problemId, item]));
      for (const problem of targets) {
        const item = byId.get(problem.id);
        if (item) applyReviewItem(problem, item);
      }
      if (result.reviewModel) state.handout.reviewModel = result.reviewModel;
      for (const warning of result.warnings || []) state.handout.warnings.push(`第 ${index + 1} 课时复核：${warning}`);
      state.handout.reviewError = '';
    } catch (error) {
      if (signal.aborted) throw error;
      failures.push(`第 ${index + 1} 课时答案复核未完成：${error.message || '本地服务无响应'}。可点击“重新复核答案”重试。`);
    }
  }
  if (failures.length) state.handout.reviewError = failures.join(' ');
}

export async function reviewHandoutDraft() {
  if (runtime.pending || !state.handout.generated) return;
  const controller = new AbortController();
  runtime.pending = { controller, message: '正在复核答案…' };
  state.handout.reviewError = '';
  render();
  try {
    await reviewHandoutLessons(controller.signal);
    if (!state.handout.reviewError) toast('答案复核完成，教师版解答已按范例重写。');
  } catch (error) {
    state.handout.reviewError = controller.signal.aborted ? '已取消复核，已完成的课时复核结果仍保留。' : error.message || '答案复核失败，请检查本地服务。';
  } finally {
    runtime.pending = null;
    render(true);
  }
  if (state.handout.generated && service.latex?.available) void compileHandoutDocument();
}

export function resolveReview(button) {
  const { id, decision } = button.dataset;
  if (!['source', 'ai'].includes(decision)) return;
  let problem = null;
  for (const lesson of state.handout.lessons) {
    const hit = lesson.problems.find(item => item.id === id);
    if (hit) { problem = hit; break; }
  }
  if (!problem?.review || !['conflict', 'resolved-source', 'resolved-ai'].includes(problem.review.status)) return;
  const review = problem.review;
  if (decision === 'source') {
    if (review.solution && (review.solution.steps?.length || review.solution.intro || review.solution.answer)) {
      problem.solution = {
        ...review.solution,
        title: review.solution.title || problem.solution?.title || '',
        intro: review.solution.intro || problem.solution?.intro || '',
        cautions: review.solution.cautions || [],
        origin: 'review',
      };
    }
    review.status = 'resolved-source';
    review.decision = 'source';
    review.note = `已采用原答案${review.sourceAnswer ? `（${review.sourceAnswer}）` : ''}，未采纳 AI 独立重解${review.conflictNote ? `：${review.conflictNote}` : '。'}`;
  } else {
    if (!review.independentSolution) { toast('这次复核没有给出 AI 重解过程，请重新复核或保留原答案。'); return; }
    problem.solution = {
      ...review.independentSolution,
      title: review.independentSolution.title || '',
      intro: review.independentSolution.intro || '',
      cautions: review.independentSolution.cautions || [],
      origin: 'resolved-ai',
    };
    review.status = 'resolved-ai';
    review.decision = 'ai';
    review.note = `已采纳 AI 独立重解${review.sourceAnswer ? `（原答案：${review.sourceAnswer}）` : ''}${review.conflictNote ? `：${review.conflictNote}` : '。'}`;
  }
  toast(decision === 'source' ? '已采用原答案，教师版已更新，PDF 将重新编译。' : '已采纳 AI 独立重解，教师版已更新，PDF 将重新编译。');
  render(true);
  if (state.handout.generated && service.latex?.available) void compileHandoutDocument();
}

export function handoutDocument() {
  return {
    topic: state.requirements.topic,
    author: '栗子老师',
    model: state.handout.model,
    warnings: state.handout.warnings.slice(0, 12),
    lessons: state.handout.lessons.map(lesson => ({
      title: lesson.title,
      goal: lesson.goal,
      duration: lesson.duration,
      sections: lesson.sections,
      summary: lesson.summary,
      problems: lesson.problems.map(problem => {
        const block = state.problemBank.find(item => item.id === problem.id);
        const images = block ? blockImages(block, problem.stem) : problem.images || [];
        const figure = state.figures[problem.id] || null;
        const review = problem.review ? {
          status: problem.review.status,
          sourceAnswer: problem.review.sourceAnswer || '',
          independentAnswer: problem.review.independentAnswer || '',
          note: problem.review.note || '',
        } : null;
        return { ...problem, review, stem: stemWithImages(problem.stem, images), images, figure, hasFigure: problem.hasFigure || Boolean(figure) || images.length > 0 };
      }),
    })),
  };
}

export async function compileHandoutDocument() {
  if (!state.handout.generated) return;
  clearTimeout(runtime.compilePoll);
  const run = Symbol('compile');
  state.handout.compile = { run, status: 'submitting', jobId: '', result: null, error: '', figuresAt: JSON.stringify(state.figures) };
  render();
  const compile = state.handout.compile;
  try {
    const job = await apiPost('/api/compile', JSON.stringify({ handout: handoutDocument() }), { 'Content-Type': 'application/json' }, AbortSignal.timeout(30000));
    if (state.handout.compile?.run !== run) return;
    compile.jobId = job.jobId;
    compile.status = job.status;
    render();
    const started = Date.now();
    const poll = async () => {
      if (state.handout.compile?.run !== run) return;
      try {
        const response = await fetch(`/api/compile/${job.jobId}`, { signal: AbortSignal.timeout(10000) });
        const payload = await response.json();
        if (!response.ok || payload.code !== 0) throw new Error(payload.msg || '编译状态查询失败。');
        const body = payload.data;
        if (state.handout.compile?.run !== run) return;
        compile.status = body.status;
        compile.result = body.result;
        if (body.status === 'done' || body.status === 'failed') {
          render();
          toast(body.status === 'done' ? 'PDF 与 .tex 已可下载。' : 'PDF 编译未完全成功，不影响网页预览；详情见右侧编译报告。');
          return;
        }
        if (Date.now() - started > 240000) throw new Error('编译等待超过 4 分钟，请重新排版。');
        render();
        runtime.compilePoll = setTimeout(poll, 700);
      } catch (error) {
        if (state.handout.compile?.run !== run) return;
        compile.status = 'error';
        compile.error = error.name === 'TimeoutError' ? '编译状态查询超时，请重新排版。' : error.message;
        render();
      }
    };
    runtime.compilePoll = setTimeout(poll, 700);
  } catch (error) {
    if (state.handout.compile?.run !== run) return;
    compile.status = 'error';
    compile.error = error.name === 'TimeoutError' ? '提交编译超时，请重新排版。' : error.message;
    render();
  }
}

function compileReport(compile) {
  if (!compile) return '<div class="notice">尚未排版。</div>';
  if (compile.status === 'error') return `<div class="error-summary" role="alert">${escapeHtml(compile.error)}</div>`;
  if (!compile.result) return `<div class="operation-status" role="status"><span>${compile.status === 'running' ? '正在用 XeLaTeX 编译（两遍），通常需要 10—40 秒…' : '已提交，等待编译…'}</span></div>`;
  const result = compile.result;
  const versions = result.versions || {};
  const lines = Object.entries(versions).map(([version, item]) => {
    const name = version === 'teacher' ? '教师版' : '学生版';
    const errors = (item.errors || []).map(error => `<li><strong>${escapeHtml(error.block || '位置未知')}</strong>：${escapeHtml(error.message)}${error.context ? `<code>${escapeHtml(error.context)}</code>` : ''}</li>`).join('');
    const warnings = (item.warnings || []).map(warning => `<li>${escapeHtml(warning.kind === 'overfull' ? '排版溢出' : warning.kind === 'missingchar' ? '缺字' : '提示')}：${escapeHtml(warning.detail)}${warning.block ? `（${escapeHtml(warning.block)}）` : ''}</li>`).join('');
    return `<div class="compile-version"><div class="summary-row"><span>${name}</span><strong>${item.ok ? `编译成功 · ${item.pages} 页` : '编译失败'}</strong></div>${errors ? `<ul class="compile-errors">${errors}</ul>` : ''}${warnings ? `<details class="compile-warnings"><summary>${item.warnings.length} 条排版提示</summary><ul>${warnings}</ul></details>` : ''}</div>`;
  }).join('');
  const general = (result.errors || []).map(error => `<li>${escapeHtml(error.message)}</li>`).join('');
  return `${general ? `<ul class="compile-errors">${general}</ul>` : ''}${lines}${result.coverage?.length ? `<p class="tiny muted">题目清点：${result.coverage.length} 道题各出现一次。</p>` : ''}`;
}

export function renderPreview() {
  if (!state.handout.generated || state.handoutSetup) return renderHandoutSetup();
  const teacher = state.version === 'teacher';
  const version = teacher ? 'teacher' : 'student';
  const compile = state.handout.compile;
  let paper;
  try { paper = renderHandoutHtml(handoutDocument(), version, katex); }
  catch { paper = '<p class="empty-files">讲义内容无法显示，请返回选题后重新生成。</p>'; }
  const busy = compile && !compile.result && compile.status !== 'error';
  const figuresChanged = compile && compile.figuresAt !== JSON.stringify(state.figures);
  const downloads = compile?.jobId && compile.result ? ['student', 'teacher'].map(name => {
    const ok = compile.result.versions?.[name]?.ok;
    const label = name === 'teacher' ? '教师版' : '学生版';
    return `<div class="download-row"><span>${label}</span>${ok ? `<a class="button secondary small" href="/api/files/${compile.jobId}/${name}.pdf" target="_blank" rel="noopener">打开 PDF</a><a class="button secondary small" href="/api/files/${compile.jobId}/${name}.pdf?download=1" download>下载 PDF</a>` : '<span class="tiny muted">未生成 PDF</span>'}<a class="button ghost small" href="/api/files/${compile.jobId}/${name}.tex?download=1" download>下载 .tex</a>${compile.result.sourceZip ? `<a class="button ghost small" href="/api/files/${compile.jobId}/${name}.zip?download=1" download>源码＋原图 .zip</a>` : ''}</div>`;
  }).join('') : '';
  const totals = state.handout.lessons.reduce((sum, lesson) => sum + lesson.problems.length, 0);
  const illustrated = handoutDocument().lessons.flatMap(lesson => lesson.problems);
  const drawn = illustrated.filter(problem => problem.hasFigure && (problem.figure || problem.images.length)).length;
  const needFigure = illustrated.filter(problem => problem.hasFigure).length;
  const reviewItems = state.handout.lessons.flatMap((lesson, index) => lesson.problems.map(problem => ({ lesson: index + 1, problem })));
  const reviewCounts = { verified: 0, conflict: 0, unverified: 0, solved: 0, resolved: 0 };
  for (const { problem } of reviewItems) {
    const status = problem.review?.status;
    if (status === 'resolved-source' || status === 'resolved-ai') reviewCounts.resolved += 1;
    else if (status && status in reviewCounts) reviewCounts[status] += 1;
  }
  const reviewLabels = { verified: '一致并重写', conflict: '冲突待裁决', unverified: '含图待核对', solved: 'AI 独立解答', resolved: '已裁决' };
  const pendingConflicts = reviewItems.filter(({ problem }) => problem.review?.status === 'conflict');
  const resolvedItems = reviewItems.filter(({ problem }) => ['resolved-source', 'resolved-ai'].includes(problem.review?.status));
  const conflictRows = pendingConflicts.map(({ lesson, problem }) => {
    const review = problem.review;
    return `<div class="review-conflict"><div class="review-conflict-title">第 ${lesson} 课时 · ${escapeHtml(problem.label || '题目')}</div><p><span>原答案</span>${escapeHtml(review.sourceAnswer || '（无）')}</p><p><span>AI 独立重解</span>${escapeHtml(review.independentAnswer || '（无）')}</p>${review.conflictNote ? `<p class="tiny muted">${escapeHtml(review.conflictNote)}</p>` : ''}<div class="review-actions"><button type="button" class="button secondary small" data-action="resolve-review" data-id="${escapeHtml(problem.id)}" data-decision="source">保留原答案</button><button type="button" class="button primary small" data-action="resolve-review" data-id="${escapeHtml(problem.id)}" data-decision="ai">采用 AI 重解</button></div></div>`;
  }).join('');
  const resolvedRows = resolvedItems.map(({ lesson, problem }) => `<div class="summary-row"><span>第 ${lesson} 课时 · ${escapeHtml(problem.label || '题目')}</span><strong>${problem.review.status === 'resolved-source' ? '保留原答案' : '采用 AI 重解'}</strong></div>`).join('');
  const reviewedTotal = Object.values(reviewCounts).reduce((sum, value) => sum + value, 0);
  const reviewPanel = `<section class="card" id="review-panel"><div class="card-body"><h3>答案复核</h3>${reviewedTotal ? `<div class="summary-list">${Object.entries(reviewCounts).filter(([, count]) => count > 0).map(([key, count]) => `<div class="summary-row"><span>${reviewLabels[key]}</span><strong>${count} 道</strong></div>`).join('')}</div>` : '<p class="tiny muted">生成讲义后会自动用模型独立重解、比对原答案，并按范例风格重写解答。</p>'}${state.handout.reviewError ? `<div class="notice warning">${escapeHtml(state.handout.reviewError)}</div>` : ''}${pendingConflicts.length ? `<p class="tiny muted">以下题目 AI 独立重解与原答案不一致，已在教师版标红并保留双方，请裁决后重新编译 PDF：</p>${conflictRows}` : ''}${resolvedRows ? `<h4>已裁决</h4><div class="summary-list">${resolvedRows}</div>` : ''}${state.handout.reviewError || !reviewedTotal ? `<button type="button" class="button secondary small" data-action="review-handout" ${runtime.pending ? 'disabled' : ''}>${reviewedTotal ? '重新复核答案' : '复核答案'}</button>` : ''}${state.handout.reviewModel ? `<p class="tiny muted">复核模型：${escapeHtml(state.handout.reviewModel)}${service.review?.separate ? '（独立复核模型）' : ''}</p>` : ''}<p class="tiny muted">复核流程：只给题面独立重解 → 与原答案比对 → 一致时按范例重写（突破口、分步依据、方法小结、易错提醒）；不一致时标红保留双方，由老师裁决。</p></div></section>`;
  return `<div class="preview-layout"><div class="main-column">
    <div class="notice-stack"><div class="notice warning"><strong>AI 讲义草稿 · 请审核后使用。</strong> 题目按资料原文（或老师修订）引用；知识讲解与解答由模型整理，由程序按固定版式排版，公式用 KaTeX 显示。数学正确性与图形关系仍需老师核对。${teacher ? '教师版含 AI 解答草稿。' : '学生版不含答案。'}</div>
    ${state.handout.stale ? '<div class="notice warning">选题、题面、大纲或资料已修改，当前讲义内容可能过期，请返回选题后重新生成。</div>' : ''}
    ${figuresChanged && !busy ? '<div class="notice warning">图形已修改，网页预览已更新；点击“重新编译 PDF”可更新下载文件，不会调用模型。</div>' : ''}
    ${pendingConflicts.length ? `<div class="notice warning"><strong>有 ${pendingConflicts.length} 道题的答案复核存在冲突</strong>，教师版已标红保留原答案与 AI 独立重解，请在右侧“答案复核”中裁决。</div>` : ''}
    ${state.handout.reviewError ? `<div class="notice warning">${escapeHtml(state.handout.reviewError)}</div>` : ''}
    ${state.handout.warnings.map(warning => `<div class="notice warning">${escapeHtml(warning)}</div>`).join('')}
    ${state.handout.error ? `<div class="notice warning">${escapeHtml(state.handout.error)}</div>` : ''}</div>
    <div class="preview-toolbar"><div class="segmented-buttons" role="group" aria-label="讲义版本"><button type="button" class="${!teacher ? 'active' : ''}" data-action="version" data-version="student" aria-pressed="${!teacher}">学生版</button><button type="button" class="${teacher ? 'active' : ''}" data-action="version" data-version="teacher" aria-pressed="${teacher}">教师版</button></div><button type="button" class="button secondary small" data-action="edit-problems">返回配题</button>${service.latex?.available ? `<button type="button" class="button secondary small" data-action="recompile-handout" ${busy ? 'disabled' : ''}>重新编译 PDF（不调用模型）</button>` : ''}</div>
    <div class="paper-stage">${paper}</div>
  </div><aside class="context-column"><section class="card"><div class="card-body"><span class="pill">PDF 与 .tex 下载</span><h3>${escapeHtml(state.requirements.topic)}</h3>${service.latex?.available ? compileReport(compile) : `<div class="notice">本机未检测到 XeLaTeX，暂不能生成 PDF；网页预览不受影响。${escapeHtml(service.latex?.message || '')}</div>`}${downloads ? `<h4>下载</h4><div class="downloads">${downloads}</div>` : ''}</div></section>${reviewPanel}<section class="card"><div class="card-body"><h3>内容概况</h3><div class="summary-list"><div class="summary-row"><span>已生成</span><strong>${state.handout.lessons.length} / ${state.outline.length} 课时</strong></div><div class="summary-row"><span>题目</span><strong>${totals} 道</strong></div><div class="summary-row"><span>含图题已配图</span><strong>${drawn} / ${needFigure}</strong></div><div class="summary-row"><span>模型</span><strong>${escapeHtml(state.handout.model || '—')}</strong></div></div><button type="button" class="button secondary small" data-action="download-outline">下载已确认大纲 .txt</button><p class="disclaimer">PDF 在后台用 XeLaTeX 编译，编译失败不影响网页预览；文件在本机服务内存中保留约 30 分钟，请及时下载。</p></div></section><section class="card"><div class="card-body"><h3>重新生成</h3><p class="tiny muted">会按当前选题与题面重新调用模型，再排版。</p>${handoutControls(state.handout.stale ? '按当前选题重新生成' : '重新生成全部课时')}</div></section></aside></div>
    <div class="stage-footer"><button class="button secondary" type="button" data-action="goto" data-stage="2">返回调整大纲</button><div class="footer-actions"><p class="footer-note">上完课后，再记录真实学习情况</p><button class="button primary" type="button" data-action="goto" data-stage="4">进入课后反馈 ${icon('arrow')}</button></div></div>`;
}

function cropBoxStyle() {
  const box = $('#crop-box');
  if (!box) return;
  if (!cropState?.box) { box.hidden = true; return; }
  box.hidden = false;
  box.style.left = `${cropState.box.x}px`;
  box.style.top = `${cropState.box.y}px`;
  box.style.width = `${cropState.box.w}px`;
  box.style.height = `${cropState.box.h}px`;
}

function resetCropBox() {
  const stage = $('#crop-stage');
  if (!cropState || !stage) return;
  const width = stage.clientWidth;
  const height = stage.clientHeight;
  if (!width || !height) return;
  cropState.box = {
    x: Math.round(width * 0.05),
    y: Math.round(height * 0.08),
    w: Math.round(width * 0.9),
    h: Math.round(height * 0.55),
  };
  cropBoxStyle();
}

export function openCrop(blockId, dataUrl) {
  if (state.stage !== 3) return;
  const block = state.problemBank.find(item => item.id === blockId);
  if (!block) return;
  cropState = { blockId, dataUrl, box: null, busy: false };
  const canRecognize = Boolean(service.capabilities?.figure && service.vision?.configured);
  cropDrag = null;
  const image = $('#crop-image');
  $('#crop-hint').textContent = `为「${block.label}」框选图形：只框住图，不必包含题干文字。`;
  $('#crop-consent-target').textContent = canRecognize ? `${service.vision.provider}（${service.vision.model}）` : '尚未配置的视觉模型';
  $('#crop-consent').checked = false;
  $('#crop-consent').disabled = !canRecognize;
  $('#crop-error').hidden = true;
  $('#crop-confirm').disabled = true;
  $('#crop-confirm').textContent = canRecognize ? '识别并重画（可选）' : '未配置图形识别';
  $('#crop-insert').disabled = true;
  $('#crop-box').hidden = true;
  image.onload = () => { if (cropState?.dataUrl === dataUrl) { resetCropBox(); $('#crop-insert').disabled = false; } };
  image.onerror = () => {
    if (cropState?.dataUrl !== dataUrl) return;
    $('#crop-error').hidden = false;
    $('#crop-error').textContent = '图片无法解码，请选择有效的 PNG 或 JPG。';
    $('#crop-insert').disabled = true;
  };
  image.src = dataUrl;
  $('#crop-dialog').showModal();
  requestAnimationFrame(() => { if (cropState && image.complete && image.naturalWidth) resetCropBox(); });
}

export function closeCrop() {
  if (cropState?.busy) { cropState.controller?.abort(); return; }
  if ($('#crop-dialog')?.open) $('#crop-dialog').close();
  cropState = null;
  cropDrag = null;
  blockImageTarget = null;
}

async function fetchFigurePreview(figure) {
  const response = await fetch('/api/figure/preview', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Workspace-Token': service.csrfToken }, body: JSON.stringify({ figure }), signal: AbortSignal.timeout(40000) });
  if (!response.ok) {
    let message = '图形预览失败。';
    try { message = (await response.json()).msg || message; } catch { /* Non-JSON error bodies keep the default message. */ }
    throw new Error(message);
  }
  return dataUrlFromBlob(await response.blob());
}

async function previewFigure(id) {
  const figure = state.figures[id];
  if (!figure) return;
  try {
    const url = await fetchFigurePreview(figure);
    if (state.figures[id] !== figure) return;
    state.figurePreviews[id] = url;
  } catch (error) {
    toast(error.name === 'TimeoutError' ? '图形预览超时，请重试。' : error.message);
  }
  render();
}

export async function confirmCrop(insert = false) {
  if (!cropState || cropState.busy) return;
  const image = $('#crop-image');
  const stage = $('#crop-stage');
  const errorBox = $('#crop-error');
  const fail = message => { errorBox.hidden = false; errorBox.textContent = message; };
  if (!insert && (!service.capabilities?.figure || !service.vision?.configured)) { fail('未配置图形识别，可以直接插入截图，不需要模型。'); return; }
  if (!insert && !$('#crop-consent').checked) { fail('请先勾选同意发送这幅截图。'); return; }
  if (!image.complete || !image.naturalWidth || !stage.clientWidth) { fail('图片尚未加载完成，请稍后再试。'); return; }
  if (!cropState.box || cropState.box.w < 24 || cropState.box.h < 24) { fail('框选区域太小，请拖动出完整的图形区域。'); return; }
  const imageRect = image.getBoundingClientRect();
  const stageRect = stage.getBoundingClientRect();
  const offsetX = imageRect.left - stageRect.left;
  const offsetY = imageRect.top - stageRect.top;
  const scaleX = image.naturalWidth / imageRect.width;
  const scaleY = image.naturalHeight / imageRect.height;
  const sx = clamp(Math.round((cropState.box.x - offsetX) * scaleX), 0, image.naturalWidth - 1);
  const sy = clamp(Math.round((cropState.box.y - offsetY) * scaleY), 0, image.naturalHeight - 1);
  const sw = clamp(Math.round(cropState.box.w * scaleX), 1, image.naturalWidth - sx);
  const sh = clamp(Math.round(cropState.box.h * scaleY), 1, image.naturalHeight - sy);
  const scale = Math.min(1, 1600 / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const context = canvas.getContext('2d');
  if (!context) { fail('当前浏览器无法裁剪图片，请换用 Chrome 或 Edge。'); return; }
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  let output = canvas.toDataURL('image/png');
  const limit = (insert ? 2 : 6) * 1024 * 1024;
  if (dataUrlBytes(output) > limit) output = canvas.toDataURL('image/jpeg', 0.9);
  if (dataUrlBytes(output) > limit) { fail('截图过大，请缩小框选范围后重试。'); return; }
  const id = cropState.blockId;
  if (insert) {
    try { attachBlockImage(id, output, canvas.width, canvas.height); }
    catch (error) { fail(error.message); return; }
    closeCrop();
    render();
    toast('截图已直接贴入原题，不调用模型；讲义已生成时可重新编译 PDF 更新下载文件。');
    return;
  }
  const block = state.problemBank.find(item => item.id === id);
  const controller = new AbortController();
  cropState.busy = true;
  cropState.controller = controller;
  errorBox.hidden = true;
  $('#crop-confirm').disabled = true;
  $('#crop-confirm').textContent = '正在识别图形结构…';
  try {
    const result = await apiPost('/api/figure', JSON.stringify({ consent: true, image: output, stem: block ? problemStem(block).slice(0, 1200) : '' }), { 'Content-Type': 'application/json' }, AbortSignal.any([controller.signal, AbortSignal.timeout(370000)]));
    state.figures[id] = result.figure;
    state.figureNotes[id] = [`由 ${result.model} 识别结构后用 TikZ 重绘，坐标为示意，请核对点的位置与关系。`, ...(result.uncertain || [])];
    delete state.figurePreviews[id];
    const selection = state.problemSelections[id];
    if (selection) selection.hasFigure = true;
    cropState.busy = false;
    closeCrop();
    render();
    toast('图形已识别并用 TikZ 绘制，正在生成预览…');
    void previewFigure(id);
  } catch (error) {
    if (!cropState) return;
    cropState.busy = false;
    $('#crop-confirm').textContent = '重新识别';
    $('#crop-confirm').disabled = !$('#crop-consent').checked;
    fail(controller.signal.aborted ? '已取消识别；服务商可能仍会计费。' : error.name === 'TimeoutError' ? '图形识别超时，请重试或手动填写坐标。' : error.message || '图形识别失败。');
  }
}

export async function saveFigure(button) {
  const id = button.dataset.id;
  const raw = $(`[data-figure-json="${id}"]`)?.value.trim() || '';
  if (!raw) { toast('请先填写坐标 JSON，或使用截图识别。'); return; }
  let figure;
  try { figure = JSON.parse(raw); } catch { toast('坐标不是有效的 JSON，请检查引号、逗号和括号。'); return; }
  if (!figure || typeof figure !== 'object' || Array.isArray(figure)) { toast('坐标应为一个 JSON 对象。'); return; }
  if (!service.latex?.available) { toast(service.latex?.message || '本机未检测到 XeLaTeX，无法预览图形。'); return; }
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '正在编译预览…';
  try {
    const url = await fetchFigurePreview(figure);
    state.figures[id] = figure;
    state.figureNotes[id] = ['老师填写或修改的坐标。'];
    state.figurePreviews[id] = url;
    const selection = state.problemSelections[id];
    if (selection) selection.hasFigure = true;
    render();
    toast('图形已保存。讲义已生成时，请在预览页点“重新排版”。');
  } catch (error) {
    toast(`未保存：${error.name === 'TimeoutError' ? '图形预览超时' : error.message}`);
    if (button.isConnected) { button.disabled = false; button.textContent = label; }
  }
}

export async function attachPdfPage(button) {
  const block = state.problemBank.find(item => item.id === button.dataset.id);
  const file = block && blockSourceFile(block);
  if (!block || !file || !/\.pdf$/i.test(file.name)) { toast('这份题目没有可渲染的 PDF 原文件。'); return; }
  if (!service.available) { toast('请通过本地服务打开工作台后再截取 PDF 页面。'); return; }
  const input = $(`[data-block-page="${block.id}"]`);
  const page = Number(input?.value);
  if (!Number.isInteger(page) || page < 1 || page > 120) { toast('页码应为 1—120 的整数。'); return; }
  const label = button.textContent;
  button.disabled = true;
  button.textContent = '渲染中…';
  try {
    const dataUrl = await pdfPageImage(file, page);
    openCrop(block.id, dataUrl);
  } catch (error) {
    toast(error.name === 'TimeoutError' ? '页面渲染超时，请稍后重试。' : error.message || '页面渲染失败。');
  } finally {
    if (button.isConnected) { button.disabled = false; button.textContent = label; }
  }
}

export async function readBlockImage(id, file) {
  if (runtime.pending || cropState?.busy) { toast('请等待当前操作完成。'); return; }
  if (!file || !file.size || file.size > 20 * 1024 * 1024 || (file.type ? !/^image\/(?:png|jpeg)$/u.test(file.type) : !/\.(png|jpe?g)$/iu.test(file.name))) {
    toast('请选择或粘贴不超过 20 MB 的 PNG 或 JPG 图片。');
    return;
  }
  try {
    const mime = file.type || (/\.png$/iu.test(file.name) ? 'image/png' : 'image/jpeg');
    openCrop(id, await dataUrlFromBlob(new Blob([file], { type: mime })));
  } catch (error) { toast(error.message || '图片读取失败。'); }
}

export async function attachSourceImage(button) {
  const block = state.problemBank.find(item => item.id === button.dataset.id);
  const file = block && blockSourceFile(block);
  if (!block || !file?.raw || !/\.(png|jpe?g)$/i.test(file.name)) { toast('这份题目没有可使用的图片原文件，请改为上传图片。'); return; }
  try {
    openCrop(block.id, await dataUrlFromBlob(file.raw));
  } catch (error) {
    toast(error.message || '图片读取失败。');
  }
}
export function beginBlockImageUpload(button) {
  blockImageTarget = button.dataset.id;
  const input = $('#block-image-input');
  input.value = '';
  input.click();
}

export function initHandout() {
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.dataset.blockPage) state.blockPages[input.dataset.blockPage] = input.value;
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (input.id === 'handout-consent') state.handoutConsent = input.checked;
    if (input.id === 'crop-consent') $('#crop-confirm').disabled = !input.checked || Boolean(cropState?.busy);
    if (input.id === 'block-image-input') {
      const target = blockImageTarget;
      const file = input.files?.[0];
      input.value = '';
      blockImageTarget = null;
      if (!target || !file) return;
      void readBlockImage(target, file);
    }
  });
  document.addEventListener('paste', event => {
    const target = event.target.closest('[data-paste-image]');
    if (!target || state.stage !== 3) return;
    const file = [...(event.clipboardData?.items || [])].find(item => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
    if (!file) return;
    event.preventDefault();
    void readBlockImage(target.dataset.pasteImage, file);
  });
  document.addEventListener('dragover', event => {
    if (event.target.closest('[data-paste-image]')) event.preventDefault();
  });
  document.addEventListener('drop', event => {
    const target = event.target.closest('[data-paste-image]');
    if (!target) return;
    event.preventDefault();
    void readBlockImage(target.dataset.pasteImage, event.dataTransfer.files?.[0]);
  });

  const cropStage = $('#crop-stage');
  cropStage.addEventListener('pointerdown', event => {
    if (!cropState?.box) return;
    const rect = cropStage.getBoundingClientRect();
    const x = clamp(event.clientX - rect.left, 0, rect.width);
    const y = clamp(event.clientY - rect.top, 0, rect.height);
    const boxElement = $('#crop-box');
    const handle = event.target instanceof Element ? event.target.closest('[data-handle]')?.dataset.handle : null;
    if (handle) {
      cropDrag = { mode: 'resize', handle, startX: x, startY: y, box: { ...cropState.box } };
    } else if (event.target === boxElement || boxElement.contains(event.target)) {
      cropDrag = { mode: 'move', startX: x, startY: y, box: { ...cropState.box } };
    } else {
      cropState.box = { x, y, w: 0, h: 0 };
      cropDrag = { mode: 'draw', startX: x, startY: y };
    }
    cropBoxStyle();
    cropStage.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  cropStage.addEventListener('pointermove', event => {
    if (!cropDrag || !cropState) return;
    const rect = cropStage.getBoundingClientRect();
    const x = clamp(event.clientX - rect.left, 0, rect.width);
    const y = clamp(event.clientY - rect.top, 0, rect.height);
    if (cropDrag.mode === 'draw') {
      cropState.box = {
        x: Math.min(x, cropDrag.startX),
        y: Math.min(y, cropDrag.startY),
        w: Math.abs(x - cropDrag.startX),
        h: Math.abs(y - cropDrag.startY),
      };
    } else if (cropDrag.mode === 'move') {
      cropState.box = {
        ...cropDrag.box,
        x: clamp(cropDrag.box.x + x - cropDrag.startX, 0, rect.width - cropDrag.box.w),
        y: clamp(cropDrag.box.y + y - cropDrag.startY, 0, rect.height - cropDrag.box.h),
      };
    } else {
      let left = cropDrag.box.x;
      let top = cropDrag.box.y;
      let right = cropDrag.box.x + cropDrag.box.w;
      let bottom = cropDrag.box.y + cropDrag.box.h;
      if (cropDrag.handle.includes('w')) left = clamp(x, 0, right - 24);
      if (cropDrag.handle.includes('e')) right = clamp(x, left + 24, rect.width);
      if (cropDrag.handle.includes('n')) top = clamp(y, 0, bottom - 24);
      if (cropDrag.handle.includes('s')) bottom = clamp(y, top + 24, rect.height);
      cropState.box = { x: left, y: top, w: right - left, h: bottom - top };
    }
    cropBoxStyle();
  });
  const endCropDrag = () => {
    if (!cropDrag) return;
    const box = cropState?.box;
    if (box && (box.w < 24 || box.h < 24)) resetCropBox();
    cropDrag = null;
  };
  cropStage.addEventListener('pointerup', endCropDrag);
  cropStage.addEventListener('pointercancel', endCropDrag);

  $('#crop-dialog').addEventListener('cancel', event => { event.preventDefault(); closeCrop(); });
  $('#crop-dialog').addEventListener('close', () => { cropState?.controller?.abort(); cropState = null; cropDrag = null; blockImageTarget = null; });
}
