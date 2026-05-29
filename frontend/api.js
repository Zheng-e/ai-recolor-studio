const REMOTE_SERVERS = [
  { id: '186', name: '服务器 A (186)', url: 'http://192.168.0.186:8000' },
  { id: '34', name: '服务器 B (34)', url: 'http://192.168.0.34:8000' },
];

const POLL_INTERVAL_MS = 5000;

let currentServerUrl = '';
let _lastJobsJson = '';
let pollTimer = null;
let pollInFlight = false;

function currentServer() {
  return { id: 'current', name: '当前服务器', url: window.location.origin };
}

function activeServers() {
  if (!currentServerUrl) return [currentServer()];
  const configured = REMOTE_SERVERS.find(server => server.url === currentServerUrl);
  return [configured || { id: currentServerUrl, name: currentServerUrl, url: currentServerUrl }];
}

async function errorText(resp) {
  try {
    const data = await resp.json();
    return data.detail || JSON.stringify(data);
  } catch {
    return await resp.text();
  }
}

async function fetchFromServer(baseUrl, url, options = {}) {
  const { timeoutMs = 2500, ...fetchOptions } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(baseUrl + url, { cache: 'no-store', ...fetchOptions, signal: controller.signal });
    if (!resp.ok) throw new Error(await errorText(resp));
    return resp.json();
  } finally {
    clearTimeout(timer);
  }
}

async function api(url, options = {}) {
  return fetchFromServer(currentServerUrl || '', url, options);
}

async function pickBestServer() {
  const results = await Promise.allSettled(
    activeServers().map(server => fetchFromServer(server.url, '/api/server-info').then(data => ({
      url: server.url,
      name: server.name,
      busy: (data.running_jobs || 0) + (data.queued_jobs || 0),
    })))
  );
  const available = results
    .filter(result => result.status === 'fulfilled')
    .map(result => result.value)
    .sort((a, b) => a.busy - b.busy);
  if (!available.length) throw new Error('服务器不可用');
  return available[0];
}

function escapeHtml(text) {
  return String(text || '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function htmlToElement(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function normalizeManualColors(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map(line => line.trim().replace('：', ':'))
    .filter(Boolean)
    .join('\n');
}

function renderCombo(job, combo) {
  const fallback = combo.actual_engine === 'comfyui_fallback' ? '<span class="server-tag">本地兜底</span>' : '';
  const canRetry = ['completed', 'failed', 'cancelled'].includes(combo.status);
  const retryBtn = canRetry
    ? `<button class="combo-retry-btn" onclick="retryCombo('${escapeHtml(job.job_id)}', '${escapeHtml(job._serverUrl || '')}', ${combo.image_index}, ${combo.color_index}, this)" title="重试此组合">重试</button>`
    : '';
  return `
    <div class="combo">
      <div class="combo-top">
        <div class="combo-name">
          <span class="swatch" style="background:${escapeHtml(combo.hex)}"></span>
          <span>${escapeHtml(combo.image_name)} / ${escapeHtml(combo.color_name)}</span>
          ${fallback}
        </div>
        <span class="badge badge-${escapeHtml(combo.status)}">${escapeHtml(combo.status)}</span>
        ${retryBtn}
      </div>
      <div class="meta">${escapeHtml(combo.hex)}${combo.error ? ` · ${escapeHtml(combo.error)}` : ''}</div>
    </div>
  `;
}

function jobRenderKey(job) {
  return JSON.stringify({
    id: job.job_id,
    product_id: job.product_id || '',
    status: job.status,
    can_cancel: ['queued', 'running'].includes(job.status),
    can_retry: ['paused', 'failed', 'cancelled', 'completed_with_errors'].includes(job.status),
    can_delete: !['queued', 'running', 'cancelling'].includes(job.status),
    can_download: (job.completed_count || 0) > 0,
    error: job.error || '',
    server: job._server || '',
    server_url: job._serverUrl || '',
  });
}

function comboSummary(job, loadedCount = 0) {
  return `组合状态（${job.completed_count || 0}/${job.total_combos || loadedCount || 0}）`;
}

function renderJob(job) {
  const canCancel = ['queued', 'running'].includes(job.status);
  const canRetry = ['paused', 'failed', 'cancelled', 'completed_with_errors'].includes(job.status);
  const canDelete = !['queued', 'running', 'cancelling'].includes(job.status);
  const downloadHref = `${job._serverUrl || currentServerUrl || ''}/api/jobs/${encodeURIComponent(job.job_id)}/download`;
  const combos = job.combos || [];
  return `
    <article class="job" data-job-id="${escapeHtml(job.job_id)}" data-render-key="${escapeHtml(jobRenderKey(job))}">
      <div class="job-top">
        <div class="job-title-row">
          <strong>${escapeHtml(job.product_id || job.job_id)}</strong>
          ${job._server ? `<span class="server-tag">${escapeHtml(job._server)}</span>` : ''}
          <span class="server-tag">${escapeHtml(job.api_model || 'API')}</span>
        </div>
        <span class="badge badge-${escapeHtml(job.status)}" data-job-field="status">${escapeHtml(job.status)}</span>
      </div>
      <div class="meta">${escapeHtml(job.garment_name || '')} · ${escapeHtml(job.input_name || '')}</div>
      <div class="progress"><div data-job-field="progressBar" style="width:${job.progress || 0}%"></div></div>
      <div class="meta" data-job-field="message">${escapeHtml(job.message || '')}</div>
      <div class="meta" data-job-field="progressText">完成：${job.completed_count || 0}/${job.total_combos || 0} · 失败：${job.failed_count || 0}</div>
      <div class="job-actions">
        ${canCancel ? `<button class="cancel-btn" data-action="cancel" data-job="${escapeHtml(job.job_id)}" data-server-url="${escapeHtml(job._serverUrl || '')}">取消</button>` : ''}
        ${canRetry ? `<button class="resume-btn" data-action="retry" data-job="${escapeHtml(job.job_id)}" data-server-url="${escapeHtml(job._serverUrl || '')}">重试未完成</button>` : ''}
        ${(job.completed_count || 0) > 0 ? `<a class="link-btn" href="${escapeHtml(downloadHref)}">下载 ZIP</a>` : ''}
        ${canDelete ? `<button class="delete-btn" data-action="delete" data-job="${escapeHtml(job.job_id)}" data-server-url="${escapeHtml(job._serverUrl || '')}">删除</button>` : ''}
      </div>
      ${job.error ? `<div class="meta error">${escapeHtml(job.error)}</div>` : ''}
      <details class="results-preview" data-job-id="${escapeHtml(job.job_id)}" data-server-url="${escapeHtml(job._serverUrl || '')}">
        <summary data-job-field="comboSummary">${comboSummary(job, combos.length)}</summary>
        <div class="combo-grid">${combos.length ? combos.map(combo => renderCombo(job, combo)).join('') : '<div class="meta">展开后加载明细...</div>'}</div>
      </details>
    </article>
  `;
}

function patchJobCard(card, job) {
  const status = card.querySelector('[data-job-field="status"]');
  if (status) {
    status.className = `badge badge-${job.status}`;
    status.textContent = job.status;
  }
  const progressBar = card.querySelector('[data-job-field="progressBar"]');
  if (progressBar) progressBar.style.width = `${job.progress || 0}%`;
  const message = card.querySelector('[data-job-field="message"]');
  if (message && message.textContent !== (job.message || '')) message.textContent = job.message || '';
  const progressText = card.querySelector('[data-job-field="progressText"]');
  const nextProgressText = `完成：${job.completed_count || 0}/${job.total_combos || 0} · 失败：${job.failed_count || 0}`;
  if (progressText && progressText.textContent !== nextProgressText) progressText.textContent = nextProgressText;
  const summary = card.querySelector('[data-job-field="comboSummary"]');
  const nextSummary = comboSummary(job);
  if (summary && summary.textContent !== nextSummary) summary.textContent = nextSummary;
}

async function loadComboDetails(details) {
  if (!details.open || details.dataset.loaded === '1' || details.dataset.loading === '1') return;
  const grid = details.querySelector('.combo-grid');
  if (grid.querySelector('.combo')) {
    details.dataset.loaded = '1';
    return;
  }
  details.dataset.loading = '1';
  try {
    const jobId = details.dataset.jobId;
    const baseUrl = details.dataset.serverUrl || currentServerUrl || '';
    const job = await fetchFromServer(baseUrl, `/api/jobs/${encodeURIComponent(jobId)}`);
    job._serverUrl = details.dataset.serverUrl || '';
    const combos = job.combos || [];
    grid.innerHTML = combos.length
      ? combos.map(combo => renderCombo(job, combo)).join('')
      : '<div class="meta">没有组合明细</div>';
    details.dataset.loaded = '1';
  } catch (err) {
    grid.innerHTML = `<div class="meta error">${escapeHtml(err.message || '加载明细失败')}</div>`;
  } finally {
    details.dataset.loading = '0';
  }
}

async function refreshJobs() {
  let allJobs = [];
  if (!currentServerUrl) {
    const results = await Promise.allSettled(
      activeServers().map(server => fetchFromServer(server.url, '/api/jobs?engine=api').then(data => ({
        server: server.name,
        serverUrl: server.url,
        jobs: data.jobs || [],
      })))
    );
    for (const result of results) {
      if (result.status === 'fulfilled') {
        allJobs.push(...result.value.jobs.map(job => ({ ...job, _server: result.value.server, _serverUrl: result.value.serverUrl })));
      }
    }
  } else {
    const server = REMOTE_SERVERS.find(item => item.url === currentServerUrl);
    try {
      const data = await api('/api/jobs?engine=api');
      allJobs = (data.jobs || []).map(job => ({ ...job, _server: server?.name || currentServerUrl, _serverUrl: currentServerUrl }));
    } catch {
      allJobs = [];
    }
  }
  allJobs.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  const jobsJson = JSON.stringify(allJobs);
  if (jobsJson === _lastJobsJson) return;
  _lastJobsJson = jobsJson;
  const list = document.getElementById('jobsList');
  if (!allJobs.length) {
    list.replaceChildren(htmlToElement('<div class="empty">还没有 API 并行任务。</div>'));
    return;
  }

  const seen = new Set();
  list.querySelector('.empty')?.remove();
  let ref = list.firstElementChild;
  for (const job of allJobs) {
    seen.add(job.job_id);
    const nextKey = jobRenderKey(job);
    let card = list.querySelector(`.job[data-job-id="${job.job_id}"]`);
    if (!card) {
      card = htmlToElement(renderJob(job));
      card.dataset.renderKey = nextKey;
      list.insertBefore(card, ref);
    } else if (card.dataset.renderKey !== nextKey) {
      const replacement = htmlToElement(renderJob(job));
      replacement.dataset.renderKey = nextKey;
      card.replaceWith(replacement);
      if (ref === card) ref = replacement;
    } else {
      patchJobCard(card, job);
      if (card !== ref) list.insertBefore(card, ref);
      else ref = card.nextElementSibling;
    }
  }
  list.querySelectorAll('.job[data-job-id]').forEach(card => {
    if (!seen.has(card.dataset.jobId)) card.remove();
  });
}

async function loadBasics() {
  const [defaults, models] = await Promise.all([api('/api/defaults'), api('/api/models')]);
  const select = document.getElementById('apiModel');
  select.innerHTML = (models.models || []).map(model => `<option value="${escapeHtml(model.id)}">${escapeHtml(model.label)}</option>`).join('');
  select.value = defaults.default_api_model || (models.models || [])[0]?.id || '';
  document.getElementById('apiHealth').textContent = `任务并发 ${defaults.max_active_jobs}，API 总并发 ${defaults.max_api_concurrency}`;
}

async function submitJob() {
  const btn = document.getElementById('submitBtn');
  const status = document.getElementById('submitStatus');
  btn.disabled = true;
  btn.textContent = '提交中...';
  try {
    status.textContent = '提交中...';
    const groups = window._batchGroups;
    if (groups && Object.keys(groups).length) {
      await _submitBatch(status, groups);
    } else {
      await _submitSingle(status);
    }
    await refreshJobs();
  } catch (err) {
    status.textContent = `提交失败：${err.message || '未知错误'}`;
    alert(err.message || '提交失败');
  } finally {
    btn.disabled = false;
    btn.textContent = '开始改色';
  }
}

async function _submitSingle(status) {
  const files = Array.from(document.getElementById('imageFiles').files || []);
  const images = files.filter(file => file.type.startsWith('image/'));
  if (!images.length) throw new Error('请选择包含商品图的文件夹');
  const colorsTxt = document.getElementById('colorsTxtFile').files[0];
  if (!colorsTxt) throw new Error('请上传颜色定义 TXT 文件');

  const folderName = images[0].webkitRelativePath?.split('/')[0] || '';
  const form = new FormData();
  form.append('product_id', folderName);
  form.append('garment_name', document.getElementById('garmentName').value || '');
  form.append('api_model', document.getElementById('apiModel').value);
  form.append('prompt_template', document.getElementById('promptTemplate').value || '');
  form.append('manual_colors_text', normalizeManualColors(document.getElementById('manualColors').value));
  form.append('engine', 'api');
  form.append('colors_txt', colorsTxt);
  images.forEach(file => form.append('images', file));

  const best = currentServerUrl ? { url: currentServerUrl, name: currentServerUrl } : await pickBestServer();
  status.textContent = `提交到 ${best.name}...`;
  const result = await fetchFromServer(best.url, '/api/jobs', { method: 'POST', body: form, timeoutMs: 60000 });
  status.textContent = `已提交 API 任务 ${folderName || result.job_id}`;
}

async function _submitBatch(status, groups) {
  const allFiles = [];
  const filePaths = {};
  let idx = 0;
  for (const [folderName, grp] of Object.entries(groups)) {
    if (!grp.images.length || !grp.txtFile) continue;
    for (const img of grp.images) {
      filePaths[String(idx)] = img.webkitRelativePath;
      allFiles.push(img);
      idx++;
    }
    filePaths[String(idx)] = grp.txtFile.webkitRelativePath;
    allFiles.push(grp.txtFile);
    idx++;
  }
  if (!allFiles.length) throw new Error('没有有效的商品文件夹（需要图片和 TXT 文件）');
  const form = new FormData();
  form.append('file_paths', JSON.stringify(filePaths));
  form.append('prompt_template', document.getElementById('promptTemplate').value || '');
  form.append('manual_colors_text', normalizeManualColors(document.getElementById('manualColors').value));
  form.append('api_model', document.getElementById('apiModel').value);
  form.append('engine', 'api');
  allFiles.forEach(file => form.append('files', file));
  const best = currentServerUrl ? { url: currentServerUrl, name: currentServerUrl } : await pickBestServer();
  status.textContent = `批量提交到 ${best.name}...`;
  const result = await fetchFromServer(best.url, '/api/jobs/batch', { method: 'POST', body: form, timeoutMs: 120000 });
  let msg = `批量提交完成：${result.job_ids?.length || 0} 个任务`;
  if (result.errors?.length) msg += `，${result.errors.length} 个失败`;
  status.textContent = msg;
}

async function retryCombo(jobId, serverUrl, imageIndex, colorIndex, btn) {
  btn.disabled = true;
  try {
    const baseUrl = serverUrl || currentServerUrl || '';
    await fetchFromServer(baseUrl, `/api/jobs/${encodeURIComponent(jobId)}/combos/retry`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image_index: imageIndex, color_index: colorIndex }),
      timeoutMs: 10000,
    });
    await refreshJobs();
  } catch (err) {
    alert(err.message || '重试失败');
    btn.disabled = false;
  }
}

async function mutate(action, jobId, serverUrl, button) {
  const config = {
    cancel: { method: 'POST', path: `/api/jobs/${encodeURIComponent(jobId)}/cancel` },
    retry: { method: 'POST', path: `/api/jobs/${encodeURIComponent(jobId)}/retry` },
    delete: { method: 'DELETE', path: `/api/jobs/${encodeURIComponent(jobId)}` },
  }[action];
  if (!config) return;
  if (action === 'delete' && !confirm('确定删除这个任务和输出文件吗？')) return;
  button.disabled = true;
  try {
    const baseUrl = serverUrl || currentServerUrl || '';
    await fetchFromServer(baseUrl, config.path, { method: config.method, timeoutMs: 10000 });
    await new Promise(resolve => setTimeout(resolve, 300));
    await refreshJobs();
  } catch (err) {
    alert(err.message || '操作失败');
    button.disabled = false;
  }
}

async function refreshServerStatus() {
  const statusEl = document.getElementById('serverStatus');
  if (!currentServerUrl) {
    const results = await Promise.allSettled(
      activeServers().map(server => fetchFromServer(server.url, '/api/server-info').then(data => ({
        name: server.name,
        running: data.running_jobs || 0,
        queued: data.queued_jobs || 0,
      })))
    );
    statusEl.textContent = results.map(result => (
      result.status === 'fulfilled'
        ? `${result.value.name}: 运行${result.value.running} 排队${result.value.queued}`
        : '服务器离线'
    )).join(' | ');
    return;
  }
  try {
    const info = await api('/api/server-info');
    statusEl.textContent = `运行中: ${info.running_jobs || 0} | 排队中: ${info.queued_jobs || 0}`;
  } catch {
    statusEl.textContent = '无法连接';
  }
}

async function pollNow() {
  if (pollInFlight || document.hidden) return;
  pollInFlight = true;
  try {
    await Promise.all([refreshServerStatus(), refreshJobs()]);
  } finally {
    pollInFlight = false;
  }
}

function startPolling() {
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(pollNow, POLL_INTERVAL_MS);
}

// --- Batch Upload ---
function discoverBatchFolders(fileList) {
  const files = Array.from(fileList);
  const groups = {};
  for (const file of files) {
    const parts = file.webkitRelativePath.split('/');
    if (parts.length < 3) continue;
    const folderName = parts[1];
    if (!groups[folderName]) {
      groups[folderName] = { images: [], txtFiles: [] };
    }
    const ext = file.name.split('.').pop().toLowerCase();
    if (['jpg', 'jpeg', 'png', 'webp', 'bmp'].includes(ext)) {
      groups[folderName].images.push(file);
    } else if (ext === 'txt') {
      groups[folderName].txtFiles.push(file);
    }
  }
  for (const folderName of Object.keys(groups)) {
    const grp = groups[folderName];
    const exact = grp.txtFiles.find(f => f.name === `${folderName}.txt`);
    grp.txtFile = exact || grp.txtFiles[0] || null;
  }
  return groups;
}

function renderBatchPreview(groups) {
  const container = document.getElementById('batchPreview');
  const entries = Object.entries(groups);
  if (!entries.length) {
    container.innerHTML = '<div class="meta">未发现子文件夹</div>';
    return;
  }
  let validCount = 0;
  let html = '<div class="batch-folder-list">';
  for (const [name, grp] of entries) {
    const hasImages = grp.images.length > 0;
    const hasTxt = grp.txtFile !== null;
    const isValid = hasImages && hasTxt;
    if (isValid) validCount++;
    const statusIcon = isValid ? '&#10003;' : '&#10007;';
    const statusClass = isValid ? 'batch-ok' : 'batch-error';
    const txtLabel = hasTxt ? grp.txtFile.name : '缺失';
    html += `<div class="batch-folder-item ${statusClass}">
      <span class="batch-status">${statusIcon}</span>
      <span class="batch-folder-name">${escapeHtml(name)}</span>
      <span class="batch-meta">${grp.images.length} 图 · TXT: ${escapeHtml(txtLabel)}</span>
    </div>`;
  }
  html += '</div>';
  html += `<div class="batch-summary">发现 ${entries.length} 个子文件夹，${validCount} 个可提交</div>`;
  container.innerHTML = html;
}

document.getElementById('batchFolderInput').addEventListener('change', e => {
  const groups = discoverBatchFolders(e.target.files);
  renderBatchPreview(groups);
  window._batchGroups = groups;
});

document.getElementById('submitBtn').addEventListener('click', submitJob);
document.getElementById('refreshBtn').addEventListener('click', refreshJobs);
document.getElementById('serverSelect').addEventListener('change', async event => {
  currentServerUrl = event.target.value;
  await Promise.all([refreshServerStatus(), refreshJobs()]);
});
document.getElementById('jobsList').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  mutate(button.dataset.action, button.dataset.job, button.dataset.serverUrl || '', button);
});
document.getElementById('jobsList').addEventListener('toggle', event => {
  if (event.target.matches('.results-preview')) loadComboDetails(event.target);
}, true);

loadBasics();
pollNow();
startPolling();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearInterval(pollTimer);
    pollTimer = null;
  } else {
    pollNow();
    startPolling();
  }
});
