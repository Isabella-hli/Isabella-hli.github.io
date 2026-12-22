import { $, apiPost, escapeHtml, icon, initialState, markFeedbackStale, markHandoutStale, newId, render, renderStepper, resetState, runtime, service, showErrors, state, toast, updateTaskSummary } from './app.js';
import { refreshProblemBank, resetProblemAssignments } from './app-outline.mjs';

const canVision = file => !file.sample && /\.(pdf|png|jpe?g)$/i.test(file.name);
const autoVision = () => Boolean(state.visionConsent && service.available && service.vision?.configured);
const needsProcessing = file => !file.sample && (file.text === undefined || (autoVision() && canVision(file) && !file.vision && !file.visionError));

function fileStatus(file) {
  if (file.sample) return '预设示例名称 · 不用于 AI 生成';
  const size = `${(file.size / 1024 / 1024).toFixed(2)} MB`;
  const image = /\.(png|jpe?g)$/i.test(file.name);
  if (file.vision) return `${size} · 已由 ${file.vision.model} 识别 ${file.vision.pages} 页${file.vision.pageCount > file.vision.pages ? `（共 ${file.vision.pageCount} 页）` : ''}，请对照原件核对`;
  if (needsProcessing(file)) return `${size} · ${file.text === undefined ? '待读取' : '待视觉识别'}`;
  if (typeof file.text === 'string') {
    if (!file.text.trim()) return `${size} · 没有可发送文字${canVision(file) ? '，请勾选上方自动识别' : ''}`;
    return `${size} · ${image ? '本机 OCR 文字，公式不可靠，请核对' : '本机提取文字，公式可能缺失，请核对'}`;
  }
  if (file.error) return `${size} · 读取失败，可重试或移除`;
  return `${size} · 待读取`;
}

function sourceFiles() {
  if (!state.files.length) return '<p class="empty-files">还没有添加资料。也可以在下方粘贴摘录，或先体验右侧示例。</p>';
  return state.files.map(file => {
    const retry = (file.error || file.visionError) && service.available;
    const problem = file.error || file.visionError;
    return `<div class="file-row"><span class="file-icon">${icon('file')}</span><div class="file-info"><strong>${escapeHtml(file.name)}</strong><small>${fileStatus(file)}</small></div><div class="file-actions">${retry ? `<button type="button" class="vision-file" data-action="retry-file" data-id="${file.id}">重试</button>` : ''}<button type="button" class="icon-button remove-file" data-action="remove-file" data-id="${file.id}" aria-label="移除 ${escapeHtml(file.name)}">×</button></div></div>${problem ? `<p class="source-error" role="alert">${escapeHtml(problem)}</p>` : ''}`;
  }).join('');
}

function sourcePreviews() {
  return state.files.filter(file => !file.sample && typeof file.text === 'string' && file.text.trim()).map(file => `<details class="source-preview"><summary>${escapeHtml(file.name)} · <span data-source-count="${file.id}">${file.text.length}</span> 字符</summary>${(file.warnings || []).map(warning => `<p class="notice warning">${escapeHtml(warning)}</p>`).join('')}<label for="source-${file.id}">核对提取文字，可修正或删减后再发送</label><textarea id="source-${file.id}" data-source="${file.id}" rows="9" maxlength="200000">${escapeHtml(file.text)}</textarea></details>`).join('');
}

export function modelStatusCard() {
  const heading = !service.checked ? '正在检查本地服务' : !service.available ? '请通过本地服务打开' : service.configured ? '模型已配置 · 尚未验证连接' : '还差一步：配置模型';
  const detail = !service.checked ? '文件不会自动发送。' : !service.available ? '双击项目中的 start.cmd，再打开 http://127.0.0.1:4173；直接打开 HTML 只能体验演示。' : service.configured ? `${service.provider} · ${service.model}` : service.message;
  const vision = !service.checked ? '' : !service.vision ? '视觉识别状态未知。' : service.vision.configured ? `视觉识别：${service.vision.model} · 上传时勾选一次，PDF 全部页面与图片自动转写` : `视觉识别未配置：${service.vision.message}`;
  const latex = !service.checked || !service.available ? '' : service.latex?.available ? `PDF 排版：${service.latex.version || 'XeTeX'} · 后台编译供下载` : `PDF 下载不可用（网页预览不受影响）：${service.latex?.message || '未检测到 XeLaTeX'}`;
  return `<div class="card-body"><span class="pill">真实大纲与讲义生成</span><h3>${heading}</h3><p class="muted">${escapeHtml(detail)}</p>${vision ? `<p class="tiny muted">${escapeHtml(vision)}</p>` : ''}${latex ? `<p class="tiny muted">${escapeHtml(latex)}</p>` : ''}<button type="button" class="button secondary small" data-action="refresh-service">重新检查配置</button><details class="setup-guide"><summary>怎样接入模型？</summary><ol><li>将项目中的 <code>.env.example</code> 复制为 <code>.env</code>。</li><li>填写兼容 OpenAI 的 <code>OPENAI_BASE_URL</code>、<code>OPENAI_MODEL</code> 和 <code>OPENAI_API_KEY</code>。</li><li>需要识别扫描件或图片公式时，再填写 <code>OPENAI_VISION_MODEL</code>（例如 <code>deepseek-flash</code>）。</li><li>关闭服务窗口，再双击 <code>start.cmd</code>。</li></ol><p>密钥只保存在本机服务端，不要发到聊天中。通常需要模型服务商的 API 账户，网页聊天会员不等于 API 额度。</p></details></div>`;
}

const VISION_BATCH = 8;
const MAX_SOURCE_TEXT = 200000;

async function visionTranscribe(file, controller) {
  const isPdf = /\.pdf$/i.test(file.name);
  let pageCount = isPdf ? (Number.isInteger(file.pages) ? file.pages : undefined) : 1;
  const sections = [];
  let done = 0;
  let checkedPages = 0;
  let warnings = [];
  let vision = null;
  let truncated = false;
  for (let start = 1, end = 1; pageCount === undefined || start <= pageCount; start = end + 1) {
    end = pageCount === undefined ? start : Math.min(start + VISION_BATCH - 1, pageCount);
    runtime.pending.message = isPdf
      ? `正在视觉识别 ${file.name}：第 ${start}–${end} 页${pageCount ? ` / 共 ${pageCount} 页` : ''}（${service.vision.model}）…`
      : `正在视觉识别 ${file.name}（${service.vision.model}）…`;
    render();
    const result = await apiPost('/api/vision', file.raw, {
      'Content-Type': 'application/octet-stream',
      'X-File-Name': encodeURIComponent(file.name),
      'X-Vision-Consent': 'true',
      'X-Vision-Pages': isPdf ? `${start}-${end}` : '',
      'X-Vision-Proofread': String(state.visionProofread),
    }, AbortSignal.any([controller.signal, AbortSignal.timeout(state.visionProofread ? 620000 : 330000)]));
    vision = result.vision;
    if (!warnings.length) warnings = (result.warnings || []).filter(warning => !/本次只识别|已对照原图/u.test(warning));
    pageCount = result.vision?.pageCount ?? pageCount ?? 1;
    if ([...sections, result.text].join('\n\n').length > MAX_SOURCE_TEXT) { truncated = true; break; }
    sections.push(result.text);
    done += result.vision?.pages?.length || 1;
    checkedPages += result.vision?.proofread || 0;
    if (!isPdf) break;
  }
  if (!sections.length) throw new Error('第一批页面的识别文字已超过 200000 字符，请拆分文件后重试。');
  if (state.visionProofread) warnings.push(`已对照原图校对 ${checkedPages}/${done} 页（每页调用两次模型）；${checkedPages < done ? '部分校对稿疑似漏掉内容，已保留初稿，请重点核对。' : '仍请核对数字、公式和题号。'}`);
  if (truncated) warnings.push(`识别文字达到单份资料 200000 字符上限，只保留前 ${done} 页；其余 ${pageCount - done} 页未保留，请拆分文件后另行上传。`);
  return { text: sections.join('\n\n'), warnings, vision: { model: vision?.model || service.vision.model, pages: done, pageCount } };
}

export async function processFiles(only) {
  if (runtime.pending) return;
  if (!service.available) { showErrors('#requirements-errors', ['请先双击 start.cmd 并从本地地址打开工作台。']); return; }
  const files = only ? [only] : state.files.filter(needsProcessing);
  if (!files.length) return;
  const controller = new AbortController();
  runtime.pending = { controller, message: '正在读取资料…' };
  state.sourceReviewed = false;
  state.requestError = '';
  let failures = 0;
  try {
    for (const [index, file] of files.entries()) {
      if (controller.signal.aborted) break;
      const useVision = autoVision() && canVision(file);
      file.error = '';
      if (file.text === undefined && !(useVision && /\.(png|jpe?g)$/i.test(file.name))) {
        runtime.pending.message = `正在本机读取 ${index + 1}/${files.length}：${file.name}`;
        render();
        try {
          const result = await apiPost('/api/extract', file.raw, { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) }, AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]));
          if (controller.signal.aborted) break;
          file.text = typeof result.text === 'string' ? result.text : '';
          file.warnings = Array.isArray(result.warnings) ? result.warnings : [];
          file.pages = Number.isInteger(result.pages) ? result.pages : undefined;
          file.figures = Array.isArray(result.figures) ? result.figures : [];
        } catch (error) {
          if (controller.signal.aborted) break;
          if (!useVision) { file.error = error.name === 'TimeoutError' ? '读取超时，请缩减文件后重试。' : error.message; failures += 1; continue; }
        }
      }
      if (!useVision || file.vision) continue;
      file.visionError = '';
      try {
        const result = await visionTranscribe(file, controller);
        if (controller.signal.aborted) break;
        file.text = result.text;
        file.warnings = result.warnings;
        file.vision = result.vision;
        file.pages = result.vision.pageCount;
      } catch (error) {
        if (controller.signal.aborted) break;
        failures += 1;
        const reason = error.name === 'TimeoutError' ? '视觉识别超时' : error.message || '视觉识别失败';
        file.visionError = `${reason}${typeof file.text === 'string' && file.text.trim() ? '；暂时保留本机提取文字（公式可能缺失），可点“重试”。' : '；可点“重试”。'}`;
      }
    }
  } finally {
    runtime.pending = null;
    refreshProblemBank();
    invalidateRequirements();
    render();
    toast(controller.signal.aborted ? '已取消；已完成的文件保留，未完成的可点“重试”。服务商可能仍对已发送页面计费。' : failures ? `有 ${failures} 份资料处理失败，请查看文件下方提示。` : '资料已读取。请展开文字逐项对照原件核对，尤其是公式、数字与图形描述。');
  }
}

export function collectSources() {
  const sources = state.files.filter(file => !file.sample && typeof file.text === 'string' && file.text.trim()).map(file => ({ name: file.name, text: file.text }));
  if (state.requirements.reference.trim()) sources.push({ name: '教师粘贴的资料摘录', text: state.requirements.reference });
  return sources.map((source, index) => ({ ...source, id: `source-${index + 1}` }));
}

function requirementField(label, name, value, extra = '') {
  return `<div class="field"><label for="req-${name}">${label}</label><input id="req-${name}" name="${name}" data-requirement="${name}" value="${escapeHtml(value)}" ${extra}></div>`;
}

export function renderRequirements() {
  const r = state.requirements;
  return `<form id="requirements-form" novalidate aria-busy="${Boolean(runtime.pending)}"><fieldset class="requirements-fields" ${runtime.pending ? 'disabled' : ''}>
    <div class="content-grid"><div class="main-column">
      <section class="card"><div class="card-header"><span class="step-label">01</span><div><h2>添加教学资料</h2><p class="muted">带上已有的题目与讲义，不必从空白开始。</p></div></div><div class="card-body">
        <div class="upload-zone" id="drop-zone"><span class="upload-icon">${icon('upload')}</span><div class="upload-title">拖入资料，或选择本地文件</div><p class="upload-description">PDF / DOCX / PNG / JPG · 每份不超过 20 MB · 最多 10 份</p><label for="file-input" class="button secondary small">选择文件</label><input class="visually-hidden" id="file-input" type="file" accept=".pdf,.docx,.png,.jpg,.jpeg" multiple><p class="tiny muted">添加后自动读取。DOCX 在本机提取正文；PDF 与图片${service.vision?.configured ? '在勾选下方同意后由视觉模型逐页转写文字与公式' : '只能本机提取文字层或离线 OCR，公式不可靠'}。</p></div>
        ${service.vision?.configured ? `<label class="checkbox vision-consent"><input type="checkbox" id="vision-consent" ${state.visionConsent ? 'checked' : ''}><span>自动识别：同意把 PDF 的全部页面（在本机渲染成图片，原文件不上传）和图片资料发送给 <strong>${escapeHtml(`${service.vision.provider}（${service.vision.model}）`)}</strong> 转写题目、答案与知识点；开启校对时，原图与转写稿会再次发送，可能产生费用。请先确认资料已去除学生隐私。</span></label><label class="checkbox"><input type="checkbox" id="vision-proofread" ${state.visionProofread ? 'checked' : ''}><span>对照原图再校对一次（推荐，时间与调用费用约为两倍），重点核对数字、公式、题号与漏字。</span></label>` : ''}
        <div class="file-list" id="file-list">${sourceFiles()}</div>
        ${state.files.some(needsProcessing) || state.files.some(file => file.error || file.visionError) ? `<button type="button" class="button secondary small" data-action="extract-files">处理待读取的文件</button>` : ''}
        <div id="source-previews">${sourcePreviews()}</div>
        <details ${r.reference ? 'open' : ''}><summary class="text-link">没有文件？粘贴一段教学资料</summary><div class="field"><label for="req-reference">资料摘录</label><textarea id="req-reference" data-requirement="reference" rows="5" maxlength="10000" placeholder="粘贴知识点或题目原文，也可补充文件中未提取成功的公式。请勿包含学生身份信息。">${escapeHtml(r.reference)}</textarea></div></details>
        <p class="privacy-note">读取结果可以编辑。发送范围为所有已读取的文字、粘贴摘录、资料名称与教学要求；总计不超过 600000 字符，不自动截断。</p>
      </div></section>
      <section class="card"><div class="card-header"><span class="step-label">02</span><div><h2>告诉我们，这节课怎么上</h2><p class="muted">几项关键信息，确定讲义的范围与节奏。</p></div></div><div class="card-body"><div class="form-grid">
        <div class="field full"><label for="req-topic">课程主题 <span class="required">*</span></label><input id="req-topic" data-requirement="topic" maxlength="80" value="${escapeHtml(r.topic)}" placeholder="例如：圆的知识精讲" required></div>
        <div class="field"><label for="req-grade">年级</label><select id="req-grade" data-requirement="grade"><option>初三</option></select><span class="field-hint">第一版先聚焦初三数学。</span></div>
        <div class="field"><label for="req-subject">学科</label><select id="req-subject" data-requirement="subject"><option>数学</option></select></div>
        ${requirementField('课时数量', 'lessons', r.lessons, 'type="number" min="1" max="4" step="1" required')}
        ${requirementField('每课时分钟数', 'minutes', r.minutes, 'type="number" min="15" max="180" step="1" required')}
        <div class="field full"><label for="req-level">学生基础与目标</label><select id="req-level" data-requirement="level">${['以基础理解为主', '基础巩固＋适度提升', '以综合提升为主'].map(value => `<option ${r.level === value ? 'selected' : ''}>${value}</option>`).join('')}</select></div>
        <div class="field full"><label for="req-notes">还有哪些具体要求？</label><textarea id="req-notes" data-requirement="notes" maxlength="3000" rows="4" placeholder="例如：先讲知识再做例题，保留切线证明与动点题；学生版留答题空间，右侧留笔记区。">${escapeHtml(r.notes)}</textarea></div>
      </div><div class="notice"><span class="pill">固定交付形式</span> 学生版＋教师版 · 知识讲解＋分层例练 · 右侧笔记区</div></div></section>
    </div><aside class="context-column">
      <section class="card" id="model-status">${modelStatusCard()}</section>
      <section class="example-card"><div class="bg-art" aria-hidden="true"></div><span class="example-eyebrow">从真实备课案例开始</span><h3>圆的知识精讲</h3><p>把 5 个专题组织成 2 课时，串起知识、例题与分层练习。</p><div class="example-topics"><span>圆周角</span><span>切线证明</span><span>弧长与面积</span></div><button type="button" class="button primary" data-action="load-example">载入示例要求 ${icon('arrow')}</button><p class="tiny">沿用你已有的讲义结构，非实时 AI 生成。</p></section>
      <section class="card"><div class="card-body"><h3>老师始终在关键位置</h3><ul class="trust-list"><li>${icon('edit')}<div><strong>先确认大纲</strong><p>选题范围、课时安排，由老师把关。</p></div></li><li>${icon('book')}<div><strong>同一课程，贯穿课前课后</strong><p>讲义内容与课堂记录关联，避免重复整理。</p></div></li><li>${icon('shield')}<div><strong>不代替老师判断学生</strong><p>反馈只基于实际记录，不虚构表现。</p></div></li></ul></div></section>
    </aside></div>
    <label class="checkbox source-consent"><input type="checkbox" id="sources-reviewed" ${state.sourceReviewed ? 'checked' : ''}><span>我已核对提取文字并移除隐私信息，同意将上述发送范围交给 <strong id="model-destination">${service.configured ? escapeHtml(`${service.provider}（${service.model}）`) : '尚未配置的模型服务'}</strong> 生成大纲；校验失败时最多自动修复 2 次，可能增加 API 费用。成功后替换旧大纲并清空反馈，失败则保留；修改资料或要求后需重新勾选。</span></label>
    <div id="requirements-errors" class="error-summary" role="alert" ${state.requestError ? '' : 'hidden'}>${escapeHtml(state.requestError)}</div>
    <div class="stage-footer"><p class="footer-note">${icon('shield')} 资料不落盘 · 页面刷新后清空</p><div class="footer-actions"><button class="button secondary" type="button" data-action="demo-outline">${state.example ? '使用圆专题演示大纲' : '使用演示／人工模板'}</button><button class="button primary" type="submit">生成 AI 大纲 ${icon('arrow')}</button></div></div>
    </fieldset>${runtime.pending ? `<div class="operation-status" role="status"><span>${escapeHtml(runtime.pending.message)}</span><button class="button secondary small" type="button" data-action="cancel-operation">取消</button></div>` : ''}
  </form>`;
}

export function validateRequirements() {
  const r = state.requirements;
  const errors = [];
  if (!state.files.length && !r.reference.trim()) errors.push('请添加至少一份资料，或粘贴资料摘录，也可以载入预设示例');
  if (!r.topic.trim()) errors.push('请填写课程主题');
  if (!Number.isInteger(Number(r.lessons)) || Number(r.lessons) < 1 || Number(r.lessons) > 4) errors.push('课时数量应为 1—4 的整数');
  if (!Number.isInteger(Number(r.minutes)) || Number(r.minutes) < 15 || Number(r.minutes) > 180) errors.push('每课时时长应为 15—180 的整数分钟');
  showErrors('#requirements-errors', errors);
  return !errors.length;
}

function invalidateRequirements() {
  state.sourceReviewed = false;
  state.requestError = '';
  if ($('#sources-reviewed')) $('#sources-reviewed').checked = false;
  if (state.outline.length) {
    state.outlineConfirmed = false;
    state.outlineStale = true;
    markHandoutStale();
    markFeedbackStale();
    renderStepper();
  }
  updateTaskSummary();
}

export function loadExample() {
  if ((state.files.length || state.requirements.topic.trim() || state.requirements.reference.trim() || state.outline.length) && !window.confirm('载入示例会替换当前页面内的备课内容与反馈，是否继续？')) return;
  resetState();
  state.example = true;
  state.requirements.topic = '圆的知识精讲';
  state.requirements.notes = '两课时，每课时 55 分钟。先讲知识，再做例题；基础题单例讲透，中难题配迁移练习。保留切线证明、动点、旋转与最值。学生版无答案并留答题空间，教师版有分析与解答，右侧留笔记区。';
  state.files = ['专题 3.4 · 圆周角和圆心角的关系（教师版）.docx', '专题 3.5 · 确定圆的条件（教师版）.docx', '专题 3.6 · 直线和圆的位置关系（教师版）.docx', '专题 3.7 · 圆内接正多边形（教师版）.docx', '专题 3.8 · 弧长及扇形的面积（教师版）.docx'].map(name => ({ id: newId(), name, sample: true }));
  render(true);
  toast('已载入圆专题的预设要求；原始资料未读取、未修改。');
}

function addFiles(fileList) {
  if (runtime.pending) return;
  const warnings = [];
  for (const file of Array.from(fileList)) {
    if (!/\.(pdf|docx|png|jpe?g)$/i.test(file.name)) { warnings.push(`${file.name}：仅支持 PDF / DOCX / PNG / JPG`); continue; }
    if (file.size > 20 * 1024 * 1024) { warnings.push(`${file.name}：超过 20 MB`); continue; }
    if (file.size === 0) { warnings.push(`${file.name}：文件为空`); continue; }
    if (file.name.length > 240) { warnings.push('文件名过长，请缩短至 240 字符以内'); continue; }
    if (state.files.filter(item => !item.sample).length >= 10) { warnings.push('最多添加 10 份资料'); break; }
    if (state.files.some(item => !item.sample && item.name === file.name && item.size === file.size)) continue;
    state.files = state.files.filter(item => !item.sample);
    state.files.push({ id: newId(), name: file.name, size: file.size, sample: false, raw: file });
    state.example = false;
  }
  invalidateRequirements();
  $('#file-list').innerHTML = sourceFiles();
  showErrors('#requirements-errors', warnings);
  if (state.files.some(needsProcessing)) void processFiles();
}
export function removeFile(id) {
  state.files = state.files.filter(file => file.id !== id);
  state.example = false;
  refreshProblemBank();
  invalidateRequirements();
  $('#file-list').innerHTML = sourceFiles();
  $('#source-previews').innerHTML = sourcePreviews();
}

export function initSources() {
  document.addEventListener('change', event => {
    const input = event.target;
    if (input.id === 'file-input') { addFiles(input.files); input.value = ''; }
    if (input.id === 'sources-reviewed') state.sourceReviewed = input.checked;
    if (input.id === 'vision-proofread') {
      state.visionProofread = input.checked;
      state.visionConsent = false;
      render();
    }
    if (input.id === 'vision-consent') {
      state.visionConsent = input.checked;
      render();
      if (input.checked && state.files.some(needsProcessing)) void processFiles();
    }
  });
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.dataset.requirement) {
      state.requirements[input.dataset.requirement] = input.value;
      if (['topic', 'reference'].includes(input.dataset.requirement)) state.example = false;
      if (input.dataset.requirement === 'reference') refreshProblemBank();
      invalidateRequirements();
    }
    if (input.dataset.source) {
      const file = state.files.find(item => item.id === input.dataset.source);
      if (file) {
        file.text = input.value;
        $(`[data-source-count="${file.id}"]`).textContent = String(file.text.length);
        refreshProblemBank();
        invalidateRequirements();
      }
    }
  });
  document.addEventListener('dragover', event => {
    const zone = event.target.closest('#drop-zone');
    if (!zone) return;
    event.preventDefault();
    zone.classList.add('drag-active');
  });
  document.addEventListener('dragleave', event => {
    const zone = event.target.closest('#drop-zone');
    if (zone && !zone.contains(event.relatedTarget)) zone.classList.remove('drag-active');
  });
  document.addEventListener('drop', event => {
    const zone = event.target.closest('#drop-zone');
    if (!zone) return;
    event.preventDefault();
    zone.classList.remove('drag-active');
    addFiles(event.dataTransfer.files);
  });
}
