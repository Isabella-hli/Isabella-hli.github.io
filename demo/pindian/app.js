const $ = (sel) => document.querySelector(sel);

const state = {
  tab: 'sample',
  uploadedReviews: null,
  uploadedName: '',
  jobId: null,
  pollTimer: null,
  report: null,
};

const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function parseCsv(text) {
  let s = String(text ?? '');
  if (s.charCodeAt(0) === 0xFEFF) s = s.slice(1);
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuotes) {
      if (ch === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field); field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = ''; rows.push(row); row = [];
    } else {
      field += ch;
    }
  }
  if (field !== '' || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function csvToReviews(text) {
  const rows = parseCsv(text);
  if (!rows.length) throw new Error('CSV 为空');
  const header = rows[0].map((h) => String(h).trim().toLowerCase());
  const idx = (name) => header.indexOf(name);
  if (idx('review_id') === -1 || idx('content') === -1) {
    throw new Error('CSV 表头必须包含 review_id 和 content');
  }
  const cell = (r, name) => {
    const i = idx(name);
    return i === -1 ? '' : String(r[i] ?? '').trim();
  };
  const dataRows = rows.slice(1).filter((r) => r.some((c) => String(c).trim() !== ''));
  if (!dataRows.length) throw new Error('CSV 中没有评论数据');
  if (dataRows.length > 2000) throw new Error('单次最多处理 2000 条评论');
  const reviews = [];
  for (let i = 0; i < dataRows.length; i++) {
    const r = dataRows[i];
    const title = cell(r, 'title');
    const content = cell(r, 'content');
    if (!title && !content) throw new Error(`第 ${i + 2} 行缺少评论内容`);
    const ratingRaw = Number.parseInt(cell(r, 'rating'), 10);
    const rating = Number.isFinite(ratingRaw) ? Math.max(0, Math.min(5, ratingRaw)) : 0;
    reviews.push({
      review_id: cell(r, 'review_id') || `row-${i + 1}`,
      app: cell(r, 'app') || '未知',
      rating,
      version: cell(r, 'version'),
      updated: cell(r, 'updated'),
      title,
      content,
    });
  }
  return reviews;
}

async function api(url, init) {
  const res = await fetch(url, init);
  let env;
  try {
    env = await res.json();
  } catch {
    throw new Error(`请求失败（HTTP ${res.status}）`);
  }
  if (!env || typeof env.code !== 'number') {
    throw new Error(`响应格式错误（HTTP ${res.status}）`);
  }
  if (env.code !== 0) throw new Error(env.msg || `请求失败（${env.code}）`);
  return env.data;
}

function showFormError(msg) {
  const el = $('#form-error');
  el.textContent = msg;
  el.hidden = false;
}

function hideFormError() {
  const el = $('#form-error');
  el.textContent = '';
  el.hidden = true;
}

function setBusy(busy) {
  const btn = $('#submit-btn');
  btn.disabled = busy;
  btn.textContent = busy ? '分析中…' : '开始分析';
}

function setProgress(processed, total, statusText) {
  const p = Number(processed) || 0;
  const t = Number(total) || 0;
  const pct = t > 0 ? Math.min(100, Math.round((p / t) * 100)) : 0;
  $('#progress-fill').style.width = `${pct}%`;
  $('#progress-bar').setAttribute('aria-valuenow', String(pct));
  $('#progress-text').textContent = `${p} / ${t}（${pct}%）`;
  if (statusText) $('#progress-status').textContent = statusText;
}

function buildPayload() {
  const mode = $('#mode-select').value;
  if (state.tab === 'sample') {
    const limit = Number.parseInt($('#sample-limit').value, 10);
    if (!Number.isFinite(limit) || limit < 1 || limit > 2000) throw new Error('条数需为 1–2000 的整数');
    return { source: 'sample', sample: $('#sample-select').value, limit, mode };
  }
  if (state.tab === 'paste') {
    const content = $('#paste-text').value;
    if (!content.trim()) throw new Error('请粘贴评论文本');
    return { source: 'paste', content, app: $('#paste-app').value.trim() || undefined, mode };
  }
  if (!state.uploadedReviews || !state.uploadedReviews.length) {
    throw new Error('请先选择并读取 CSV 文件');
  }
  return { source: 'reviews', reviews: state.uploadedReviews, mode };
}

async function startAnalyze() {
  hideFormError();
  let payload;
  try {
    payload = buildPayload();
  } catch (e) {
    showFormError(e.message);
    return;
  }
  setBusy(true);
  $('#report-panel').hidden = true;
  $('#progress-panel').hidden = false;
  setProgress(0, 0, '正在创建任务…');
  try {
    const created = await api('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    state.jobId = created.jobId;
    setProgress(0, created.total, '任务已创建，模型分析中…');
    poll();
  } catch (e) {
    setBusy(false);
    $('#progress-status').textContent = `任务创建失败：${e.message}`;
    showFormError(e.message);
  }
}

function poll() {
  clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(async () => {
    try {
      const job = await api(`/api/jobs/${encodeURIComponent(state.jobId)}`);
      if (job.status === 'running') {
        setProgress(job.processed, job.total, '模型分析中…');
        poll();
        return;
      }
      if (job.status === 'failed') {
        setBusy(false);
        setProgress(job.processed, job.total, `分析失败：${job.error || '未知原因'}`);
        showFormError(`分析失败：${job.error || '未知原因'}`);
        return;
      }
      setProgress(job.processed, job.total, '分析完成，正在读取报告…');
      const report = await api(`/api/jobs/${encodeURIComponent(state.jobId)}/report`);
      state.report = report;
      renderReport(report);
      setProgress(job.total, job.total, '分析完成');
      setBusy(false);
    } catch (e) {
      setBusy(false);
      $('#progress-status').textContent = `出错：${e.message}`;
      showFormError(e.message);
    }
  }, 500);
}

function stars(rating) {
  const n = Math.max(0, Math.min(5, Number(rating) || 0));
  return n ? '★'.repeat(n) : '未评分';
}

function renderReport(report) {
  const meta = report.meta || {};
  const emotion = meta.emotion || {};
  const cards = [
    ['评论总数', meta.total ?? 0, ''],
    ['有效痛点', meta.insightCount ?? 0, 'insight'],
    ['无痛点好评', meta.praiseCount ?? 0, ''],
    ['已过滤噪声', meta.noiseCount ?? 0, 'muted'],
    ['处理失败', meta.failedCount ?? 0, meta.failedCount ? 'warn' : 'muted'],
  ];
  const apps = Object.entries(meta.byApp || {});
  $('#overview').innerHTML = `
    <div class="cards">
      ${cards.map(([label, value, cls]) => `
        <div class="card ${cls}">
          <span class="card-value">${escapeHtml(value)}</span>
          <span class="card-label">${escapeHtml(label)}</span>
        </div>`).join('')}
      <div class="card card-wide">
        <span class="card-label">有效痛点情绪分布</span>
        <div class="emotion-row">
          <span class="emo emo-neg">负向 ${escapeHtml(emotion['负向'] ?? 0)}</span>
          <span class="emo emo-neu">中性 ${escapeHtml(emotion['中性'] ?? 0)}</span>
          <span class="emo emo-pos">正向 ${escapeHtml(emotion['正向'] ?? 0)}</span>
        </div>
        ${apps.length ? `<span class="by-app">按 App：${apps.map(([a, n]) => `${escapeHtml(a)} ${escapeHtml(n)}`).join(' / ')}</span>` : ''}
      </div>
    </div>`;

  $('#report-meta').textContent = `任务 ${report.jobId} · 模式 ${report.mode} · 模型 ${report.model} · 生成于 ${new Date(report.generatedAt).toLocaleString()}`;

  const issues = report.issues || [];
  $('#issue-list').innerHTML = issues.length === 0
    ? '<p class="empty">暂无有效痛点评论。</p>'
    : issues.map((it, i) => {
      const quotes = it.quotes || [];
      const summaries = it.sample_summaries || [];
      const advice = it.advice || [];
      return `
      <details class="issue"${i === 0 ? ' open' : ''}>
        <summary>
          <span class="rank">${escapeHtml(it.rank)}</span>
          <span class="cat"><b>${escapeHtml(it.category)}</b> ${escapeHtml(it.name)}</span>
          <span class="num">${escapeHtml(it.count)} 条</span>
          <span class="ratio">${Number(it.ratio).toFixed(1)}%</span>
          <span class="owner">${escapeHtml(it.owner)}</span>
        </summary>
        <div class="issue-body">
          ${summaries.length ? `<div class="block"><h4>典型主诉</h4><ul class="summaries">${summaries.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ul></div>` : ''}
          ${quotes.length ? `<div class="block"><h4>用户原声</h4>${quotes.map((q) => `
            <blockquote class="quote">
              <p>「${escapeHtml(q.quote)}」</p>
              <footer>${escapeHtml(q.app)} · ${stars(q.rating)} · ${escapeHtml(q.review_id)}</footer>
            </blockquote>`).join('')}</div>` : ''}
          ${advice.length ? `<div class="block"><h4>改进建议 ${it.adviceSource === 'fallback' ? '<span class="tag">模板兜底</span>' : '<span class="tag tag-llm">模型生成</span>'}</h4><ol class="advice">${advice.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ol></div>` : ''}
        </div>
      </details>`;
    }).join('');

  const noise = report.noise || { count: 0, samples: [] };
  $('#noise-count').textContent = String(noise.count ?? 0);
  const noiseSamples = noise.samples || [];
  $('#noise-samples').innerHTML = noiseSamples.length === 0
    ? '<p class="empty">无噪声样本。</p>'
    : noiseSamples.map((s) => `
      <div class="noise-item">
        <p>「${escapeHtml(s.quote)}」</p>
        <footer>${escapeHtml(s.app)} · ${escapeHtml(s.review_id)}</footer>
      </div>`).join('');

  const failures = report.failures || [];
  const failedCount = meta.failedCount ?? failures.length;
  $('#failure-count').textContent = String(failedCount);
  $('#failure-list').innerHTML = failures.length === 0
    ? '<p class="empty">无处理失败。</p>'
    : failures.map((f) => `<div class="failure-item"><b>${escapeHtml(f.review_id)}</b><span>${escapeHtml(f.error)}</span></div>`).join('');

  $('#report-panel').hidden = false;
  $('#report-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function exportFile(format) {
  if (!state.jobId) return;
  hideFormError();
  try {
    const data = await api(`/api/jobs/${encodeURIComponent(state.jobId)}/export?format=${format}`);
    let content = data.content;
    if (format === 'csv' && !content.startsWith('\uFEFF')) content = `\uFEFF${content}`;
    const type = format === 'csv' ? 'text/csv;charset=utf-8' : 'text/markdown;charset=utf-8';
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = data.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    showFormError(`导出失败：${e.message}`);
  }
}

function init() {
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab;
      state.tab = tab;
      document.querySelectorAll('.tab').forEach((b) => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.querySelectorAll('.tab-panel').forEach((p) => {
        p.classList.toggle('is-active', p.id === `panel-${tab}`);
      });
    });
  });

  $('#csv-file').addEventListener('change', async (ev) => {
    const file = ev.target.files && ev.target.files[0];
    const info = $('#upload-info');
    state.uploadedReviews = null;
    state.uploadedName = '';
    if (!file) {
      info.textContent = '未选择文件。';
      return;
    }
    try {
      const text = await file.text();
      const reviews = csvToReviews(text);
      state.uploadedReviews = reviews;
      state.uploadedName = file.name;
      info.textContent = `${file.name}：已读取 ${reviews.length} 条评论，将提交分析。`;
    } catch (e) {
      info.textContent = `解析失败：${e.message}`;
    }
  });

  $('#submit-btn').addEventListener('click', startAnalyze);
  $('#export-csv').addEventListener('click', () => exportFile('csv'));
  $('#export-md').addEventListener('click', () => exportFile('md'));
}

init();
