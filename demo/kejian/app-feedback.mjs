import { $, apiPost, downloadText, escapeHtml, icon, markFeedbackStale, service, showErrors, state, toast } from './app.js';
import { confirmedTopics } from './app-outline.mjs';

function recordField(name, label, placeholder, max = 2000) {
  return `<div class="field record-input"><label for="feedback-${name}">${label}</label><textarea id="feedback-${name}" data-feedback="${name}" rows="2" maxlength="${max}" placeholder="${placeholder}">${escapeHtml(state.feedback[name])}</textarea></div>`;
}

function statusSelect(topic) {
  const value = state.feedback.status[topic.id] || '';
  return `<select data-status="${topic.id}" aria-label="${escapeHtml(topic.title)} 的掌握情况">${[['', '未讲'], ['mastered', '熟练'], ['weak', '不熟练']].map(([key, label]) => `<option value="${key}" ${value === key ? 'selected' : ''}>${label}</option>`).join('')}</select>`;
}

export function renderFeedback() {
  const f = state.feedback;
  const aiReady = service.available && service.configured;
  return `<div class="feedback-context"><span class="pill">一对一课后反馈</span><strong>${escapeHtml(state.requirements.topic)}</strong><span class="muted">不需要填写学生真实姓名</span></div><div class="feedback-grid">
    <section class="card"><div class="card-header"><span class="step-label">01</span><div><h2>记录这一次真实课堂</h2><p class="muted">按考点记录熟练情况，比笼统写“掌握／没掌握”更有用。</p></div></div><div class="card-body"><form id="feedback-form" novalidate><fieldset class="coverage-fieldset"><legend>每个考点的掌握情况 <span class="required">*</span></legend><p class="input-tip">只记录这节课真实讲到的考点，没讲到的保持“未讲”。</p><div class="status-list">${confirmedTopics().map(topic => `<div class="status-row"><span class="status-title"><small class="muted">课时 ${topic.lesson}</small> ${escapeHtml(topic.title)}</span>${statusSelect(topic)}</div>`).join('')}</div></fieldset>
    <p class="input-tip">再补充你实际观察到的细节。写事实即可，不必先组织成漂亮的话。</p>
    ${recordField('supplement', '补充说明（可选）', '例如：切线证明还需要提醒连接圆心与切点；计算时容易漏写单位。')}
    ${recordField('homework', '已布置的作业（可选）', '例如：完成讲义练习 1，写出辅助线与证明过程。', 1000)}
    <p class="privacy-note">请勿输入学生姓名、联系方式或其他身份信息。</p>
    ${aiReady ? `<label class="checkbox source-consent"><input type="checkbox" id="feedback-consent" ${f.consent ? 'checked' : ''}><span>我已核对记录，同意将考点掌握情况与补充说明交给 <strong>${escapeHtml(`${service.provider}（${service.model}）`)}</strong> 生成反馈草稿，可能产生 API 费用。修改记录后需重新勾选。</span></label>` : '<p class="privacy-note">未配置模型：将用本地模板整理，记录不会离开本机。</p>'}
    <div id="feedback-errors" class="error-summary" role="alert" hidden></div><button class="button primary" type="submit">${f.generated ? '按最新记录重新整理' : aiReady ? '生成反馈草稿（AI）' : '整理反馈草稿（本地模板）'} ${icon('arrow')}</button></form></div></section>
    <section class="card"><div class="card-header"><span class="step-label">02</span><div><h2>给家长的一份清晰反馈</h2><p class="muted">${f.origin === 'ai' ? '由模型依据你的记录组织措辞，事实仍以记录为准。' : '本地模板整理；配置模型后可生成更自然的版本。'}</p></div></div><div class="card-body"><div class="feedback-output" id="feedback-output-region">${feedbackOutput()}</div></div></section></div>
    <div class="stage-footer"><button class="button secondary" type="button" data-action="goto" data-stage="3">返回讲义预览</button><p class="footer-note">${icon('shield')} 不自动发送，内容由老师确认后自行使用。</p></div>`;
}

function feedbackOutput() {
  const f = state.feedback;
  if (!f.generated) return `<div class="output-placeholder"><span class="placeholder-icon">${icon('edit')}</span><h3>让真实记录，成为反馈的起点。</h3><p>按考点记录掌握情况，补充课堂观察，<br>这里将出现一份可编辑的反馈草稿。</p><span class="pill">不臆测掌握情况 · 不虚构作业</span></div>`;
  return `${(f.warnings || []).map(warning => `<div class="notice warning">${escapeHtml(warning)}</div>`).join('')}<div class="notice warning" id="feedback-stale" ${f.stale ? '' : 'hidden'}>课堂记录或大纲已修改，这份草稿尚未同步。请重新整理后再复制。</div><label for="feedback-output" class="tiny muted">可直接修改措辞；请核对每一项事实</label><textarea id="feedback-output" data-output rows="16" maxlength="16000">${escapeHtml(f.output)}</textarea><div class="feedback-status"><span class="character-count" id="character-count">${f.output.length} 字符</span><span class="pill">老师审核后使用</span></div><label class="checkbox"><input type="checkbox" id="feedback-reviewed" ${f.reviewed ? 'checked' : ''} ${f.stale ? 'disabled' : ''}>我已核对实际授课内容、学生情况与作业。</label><div class="copy-actions"><button type="button" id="copy-feedback" class="button primary" data-action="copy-feedback" ${f.reviewed && !f.stale && f.output.trim() ? '' : 'disabled'}>${icon('copy')} 复制反馈</button><button type="button" id="download-feedback" class="button secondary" data-action="download-feedback" ${f.reviewed && !f.stale && f.output.trim() ? '' : 'disabled'}>下载文本</button></div><p class="disclaimer">${f.origin === 'ai' ? `由 ${escapeHtml(f.model)} 根据你的记录生成，未添加记录之外的表现；缺失的栏目会省略。` : '仅组织你提供的信息；缺少的栏目会省略，不默认写“表现积极”或“全部掌握”。'}</p>`;
}

export function syncFeedbackControls() {
  const f = state.feedback;
  if (!f.generated) return;
  $('#feedback-stale').hidden = !f.stale;
  $('#feedback-reviewed').checked = f.reviewed;
  $('#feedback-reviewed').disabled = f.stale;
  const disabled = !f.reviewed || f.stale || !f.output.trim();
  $('#copy-feedback').disabled = disabled;
  $('#download-feedback').disabled = disabled;
  $('#character-count').textContent = `${f.output.length} 字符`;
}

function feedbackRecords() {
  return confirmedTopics().map(topic => ({
    title: topic.title.trim(),
    lesson: topic.lesson,
    status: ['mastered', 'weak'].includes(state.feedback.status[topic.id]) ? state.feedback.status[topic.id] : '',
  })).filter(record => record.title && record.status);
}

function composeFeedback({ learning, performance, cautions }) {
  const lines = [`本次课程反馈｜${state.requirements.topic.trim()}`, '', '【学习内容】', learning.overview, learning.focus, learning.summary];
  if (performance) lines.push('', '【学生课堂表现】', performance);
  if (cautions.length) lines.push('', '【知识点注意事项】', ...cautions.map((item, index) => `${index + 1}. ${item}`));
  if (state.feedback.homework.trim()) lines.push('', '【课后任务】', state.feedback.homework.trim());
  return lines.join('\n');
}

function localFeedbackSections() {
  const f = state.feedback;
  const records = feedbackRecords();
  const mastered = records.filter(record => record.status === 'mastered');
  const weak = records.filter(record => record.status === 'weak');
  const weakTitles = weak.map(record => `「${record.title}」`).join('');
  const supplement = f.supplement.trim();
  return {
    learning: {
      overview: `本节围绕「${state.requirements.topic.trim()}」展开，实际讲到 ${records.length} 个考点。`,
      focus: weak.length ? `其中${weakTitles}还需要提示和反复练习，是本节的重点巩固内容。` : '本节记录的考点都能独立完成，暂未记录明显的薄弱点。',
      summary: mastered.length && weak.length ? `整体上，${mastered.length} 个考点能独立完成，${weak.length} 个考点仍需帮助，后续按注意事项继续练习。` : mastered.length ? '整体上，本节记录的考点都能独立完成，后续保持练习节奏即可。' : '本节记录的考点仍需提示，后续需要继续巩固。',
    },
    performance: `按本次记录，${mastered.length ? `${mastered.length} 个考点能独立完成` : '暂未记录能独立完成的考点'}${weak.length ? `，${weakTitles}还需要提示` : ''}。${supplement}`.trim(),
    cautions: weak.map(record => `「${record.title}」仍不熟练：建议先回顾讲义中对应的知识讲解，再完成同类基础题，做题时写出关键步骤。`),
    warnings: ['当前使用本地模板整理，措辞较固定；配置模型后可生成更自然的版本。'],
  };
}

export async function generateFeedback() {
  const f = state.feedback;
  const records = feedbackRecords();
  const aiReady = service.available && service.configured;
  const errors = [];
  if (!records.length) errors.push('请至少把一个考点标为熟练或不熟练');
  if (aiReady && !f.consent) errors.push('请先勾选同意，再将课堂记录交给模型整理');
  showErrors('#feedback-errors', errors);
  if (errors.length) return;
  if (f.generated && !window.confirm('重新整理将替换右侧已编辑的反馈草稿，是否继续？')) return;
  const button = $('#feedback-form button[type="submit"]');
  if (button) { button.disabled = true; button.textContent = aiReady ? '正在生成…' : '正在整理…'; }
  try {
    let sections;
    if (aiReady) {
      const result = await apiPost('/api/feedback', JSON.stringify({
        consent: true,
        requirements: { topic: state.requirements.topic, grade: state.requirements.grade, subject: state.requirements.subject, level: state.requirements.level },
        records,
        supplement: f.supplement,
        homework: f.homework,
      }), { 'Content-Type': 'application/json' }, AbortSignal.timeout(190000));
      sections = result;
      f.warnings = result.warnings || [];
      f.origin = 'ai';
      f.model = result.model;
    } else {
      sections = localFeedbackSections();
      f.warnings = sections.warnings;
      f.origin = 'local';
      f.model = '';
    }
    f.output = composeFeedback(sections);
    f.generated = true;
    f.reviewed = false;
    f.stale = false;
    $('#feedback-output-region').innerHTML = feedbackOutput();
    toast(f.origin === 'ai' ? '反馈草稿已生成，请核对事实并修改措辞。' : '已用本地模板整理；配置模型后可生成更自然的版本。');
  } catch (error) {
    showErrors('#feedback-errors', [error.name === 'TimeoutError' ? '生成超时，请稍后重试；原有反馈保留。' : error.message || '生成失败，请重试。']);
  } finally {
    if (button) {
      button.disabled = false;
      button.innerHTML = `${f.generated ? '按最新记录重新整理' : aiReady ? '生成反馈草稿（AI）' : '整理反馈草稿（本地模板）'} ${icon('arrow')}`;
    }
  }
}

export async function copyFeedback() {
  const f = state.feedback;
  if (!f.reviewed || f.stale || !f.output.trim()) return;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
    await navigator.clipboard.writeText(f.output);
    toast('反馈已复制。请在发送前再核对一次接收对象。');
  } catch {
    $('#feedback-output').focus();
    $('#feedback-output').select();
    toast('浏览器未允许自动复制，已选中文字，请按 Ctrl+C 或 ⌘C。');
  }
}
export function downloadFeedback() {
  const f = state.feedback;
  if (f.reviewed && !f.stale && f.output.trim()) downloadText(f.output, '课后反馈.txt');
}

export function initFeedback() {
  document.addEventListener('submit', event => {
    if (event.target.id === 'feedback-form') { event.preventDefault(); generateFeedback(); }
  });
  document.addEventListener('input', event => {
    const input = event.target;
    if (input.dataset.feedback) { state.feedback[input.dataset.feedback] = input.value; markFeedbackStale(); syncFeedbackControls(); }
    if (input.hasAttribute('data-output')) { state.feedback.output = input.value; state.feedback.reviewed = false; syncFeedbackControls(); }
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (input.dataset.status) {
      const value = ['mastered', 'weak'].includes(input.value) ? input.value : '';
      if (value) state.feedback.status[input.dataset.status] = value;
      else delete state.feedback.status[input.dataset.status];
      markFeedbackStale();
      syncFeedbackControls();
    }
    if (input.id === 'feedback-consent') state.feedback.consent = input.checked;
    if (input.id === 'feedback-reviewed') { state.feedback.reviewed = input.checked; syncFeedbackControls(); }
  });
}
