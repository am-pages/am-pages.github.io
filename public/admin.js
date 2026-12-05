let apiUrl = '';
let apiToken = '';
let tunnelConfig = { kv_id: '', kv_pDomain: [], kv_p64Domain: [] };
const $ = selector => document.querySelector(selector);

function setStatus(id, value, error = false) {
  const element = $(id);
  element.textContent = value;
  element.classList.toggle('error', error);
}

function normalizedApiUrl(raw) {
  const value = new URL(raw.trim());
  if (value.protocol !== 'https:' || value.username || value.password || value.search || value.hash) {
    throw new Error('管理 API 必须是有效的 HTTPS 来源地址，不要填写路径、账号或查询参数。');
  }
  return value.origin;
}

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Authorization', `Bearer ${apiToken}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiUrl}${path}`, { ...options, headers, cache: 'no-store' });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `管理 API 返回 HTTP ${response.status}`);
  return data;
}

function setLoggedIn(yes) {
  $('#logout-button').hidden = !yes;
  $('#api-origin').textContent = yes ? apiUrl : '—';
  $('#connection-state').textContent = yes ? `已连接：${apiUrl}` : '未连接管理 API';
  $('#api-status').textContent = yes ? '已连接' : '未连接';
  $('#connection-badge').textContent = yes ? 'API 已连接' : 'API 未连接';
}

$('#connect-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('#connect-button');
  button.disabled = true;
  setStatus('#connection-state', '正在验证管理令牌…');
  try {
    apiUrl = normalizedApiUrl($('#api-url').value);
    apiToken = $('#api-token-input').value.trim();
    if (!apiToken) throw new Error('请输入管理 Worker 中设置的 ADMIN_TOKEN。');
    await apiRequest('/api/session');
    localStorage.setItem('amTunnelAdminApiUrl', apiUrl);
    $('#api-url').value = apiUrl;
    $('#api-token-input').value = '';
    setLoggedIn(true);
    await Promise.all([loadTunnelConfig(), loadAuditLog()]);
  } catch (error) {
    apiToken = '';
    setStatus('#connection-state', error.message, true);
  } finally { button.disabled = false; }
});

const savedApiUrl = localStorage.getItem('amTunnelAdminApiUrl');
if (savedApiUrl) $('#api-url').value = savedApiUrl;

$('#logout-button').addEventListener('click', () => {
  apiToken = '';
  tunnelConfig = { kv_id: '', kv_pDomain: [], kv_p64Domain: [] };
  setLoggedIn(false);
});

document.querySelectorAll('.nav-tab').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => showView(button.dataset.go)));
function showView(name) {
  document.querySelectorAll('.nav-tab').forEach(button => button.classList.toggle('active', button.dataset.view === name));
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.id === `view-${name}`));
}

function listValue(value) {
  return Array.isArray(value) ? value.join('\n') : String(value || '');
}

function renderTunnelConfig(data) {
  tunnelConfig = data;
  $('#kv-id').value = data.kv_id || '';
  $('#kv-domains').value = listValue(data.kv_pDomain);
  $('#kv-base64-domains').value = listValue(data.kv_p64Domain);
  $('#kv-status').textContent = '已读取';
  $('#tunnel-summary').textContent = `KV 状态：可用\nUUID：${data.kv_id ? '已设置（出于安全原因不显示）' : '未设置，将回退到 Worker 环境变量 ID'}\n普通订阅域名：${Array.isArray(data.kv_pDomain) ? data.kv_pDomain.length : 0} 个\nBase64 订阅域名：${Array.isArray(data.kv_p64Domain) ? data.kv_p64Domain.length : 0} 个`;
}

async function loadTunnelConfig() {
  $('#tunnel-summary').textContent = '正在读取隧道 KV 配置…';
  try { renderTunnelConfig(await apiRequest('/api/tunnel/config')); }
  catch (error) {
    $('#kv-status').textContent = '不可用';
    $('#tunnel-summary').textContent = error.message;
  }
}

async function loadAuditLog() {
  const output = $('#audit-output');
  output.textContent = '正在读取操作记录…';
  try {
    const { entries } = await apiRequest('/api/audit?limit=50');
    if (!entries.length) { output.textContent = '暂无管理操作记录。'; return; }
    const list = document.createElement('ol');
    list.className = 'audit-items';
    for (const entry of entries) {
      const item = document.createElement('li');
      const time = document.createElement('time');
      time.dateTime = entry.createdAt;
      time.textContent = new Date(entry.createdAt).toLocaleString();
      const event = document.createElement('b');
      event.textContent = entry.action;
      const detail = document.createElement('span');
      detail.textContent = entry.summary;
      item.append(time, event, detail);
      list.append(item);
    }
    output.replaceChildren(list);
  } catch (error) { output.textContent = error.message; }
}
$('#audit-refresh').addEventListener('click', loadAuditLog);

$('#dns-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  const host = $('#dns-host').value.trim();
  if (!host) { $('#dns-output').textContent = '请先填写域名。'; return; }
  button.disabled = true;
  $('#dns-output').textContent = '正在查询 A/AAAA 记录…';
  try {
    const data = await apiRequest(`/api/diagnostics/dns?host=${encodeURIComponent(host)}`);
    const format = record => `${record.addresses.length ? record.addresses.join(', ') : '无记录'} · ${record.elapsedMs} ms`;
    $('#dns-output').textContent = `${data.host}\nA：${format(data.a)}\nAAAA：${format(data.aaaa)}\n查询时间：${new Date(data.checkedAt).toLocaleString()}`;
  } catch (error) { $('#dns-output').textContent = error.message; }
  finally { button.disabled = false; }
});
$('#refresh-config').addEventListener('click', loadTunnelConfig);
$('#load-kv').addEventListener('click', async () => {
  setStatus('#settings-status', '正在读取…');
  try { renderTunnelConfig(await apiRequest('/api/tunnel/config')); setStatus('#settings-status', '已从 Cloudflare Worker 读取最新 KV 配置。'); }
  catch (error) { setStatus('#settings-status', error.message, true); }
});

$('#save-kv').addEventListener('click', async () => {
  const id = $('#kv-id').value.trim();
  if (id && !/^[0-9a-f-]{16,64}$/i.test(id)) { setStatus('#settings-status', 'UUID 格式看起来无效，请检查后再保存。', true); return; }
  const button = $('#save-kv');
  button.disabled = true;
  setStatus('#settings-status', '正在保存到 am-cf-tunnel KV…');
  const body = {
    kv_id: id,
    kv_pDomain: $('#kv-domains').value,
    kv_p64Domain: $('#kv-base64-domains').value
  };
  try {
    renderTunnelConfig(await apiRequest('/api/tunnel/config', { method: 'PUT', body: JSON.stringify(body) }));
    setStatus('#settings-status', '设置已保存到 Cloudflare KV。');
  } catch (error) { setStatus('#settings-status', error.message, true); }
  finally { button.disabled = false; }
});

$('#network-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  $('#network-output').textContent = '正在查询当前网络…';
  try {
    const data = await apiRequest('/api/network');
    $('#network-output').textContent = `出口 IP：${data.ip || '未知'}\n地区：${[data.country, data.region, data.city].filter(Boolean).join(' / ') || '未知'}\nCloudflare 节点：${data.colo || '未知'} · ASN：${data.asn || '未知'}\n查询时间：${new Date(data.checkedAt).toLocaleString()}`;
  } catch (error) { $('#network-output').textContent = error.message; }
  finally { button.disabled = false; }
});

$('#usage-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  button.disabled = true;
  $('#usage-output').textContent = '正在查询 Cloudflare Analytics…';
  try {
    const data = await apiRequest(`/api/usage?days=${Number($('#usage-days').value)}`);
    $('#usage-total').textContent = data.worker.requests.toLocaleString();
    $('#usage-caption').textContent = `近 ${data.periodDays} 天 · 错误 ${data.worker.errors.toLocaleString()} 次`;
    const pages = data.pages.requests === null ? `Pages Functions：不可用（${data.pages.note}）` : `Pages Functions：${data.pages.requests.toLocaleString()} 次`;
    $('#usage-output').textContent = `统计周期：${data.from} 至 ${data.to}\nWorker：${data.worker.name}\n请求：${data.worker.requests.toLocaleString()} · 错误：${data.worker.errors.toLocaleString()} · 子请求：${data.worker.subrequests.toLocaleString()}\n${pages}`;
  } catch (error) { $('#usage-output').textContent = error.message; }
  finally { button.disabled = false; }
});

function decodeSubscription(content) {
  const plain = content.trim();
  if (/^(vless|trojan|ss):\/\//im.test(plain)) return plain;
  try {
    const binary = atob(plain.replace(/-/g, '+').replace(/_/g, '/'));
    return new TextDecoder().decode(Uint8Array.from(binary, char => char.charCodeAt(0)));
  } catch { return plain; }
}
$('#fetch-subscriptions').addEventListener('click', async event => {
  const button = event.currentTarget;
  const urls = $('#subscription-urls').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (!urls.length) { setStatus('#subscription-output', '请先填写至少一个订阅地址。', true); return; }
  button.disabled = true;
  setStatus('#subscription-output', '正在抓取白名单订阅…');
  try {
    const data = await apiRequest('/api/subscriptions/fetch', { method: 'POST', body: JSON.stringify({ urls }) });
    const nodes = [];
    const errors = [];
    for (const result of data.results) {
      if (!result.ok) { errors.push(`${result.url}: ${result.error}`); continue; }
      for (const line of decodeSubscription(result.content).split(/\r?\n/)) {
        if (!/^(vless|trojan):\/\//i.test(line.trim())) continue;
        try {
          const url = new URL(line.trim());
          const rawHost = url.hostname.replace(/^\[|\]$/g, '');
          const host = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
          nodes.push(`${host}:${url.port || 443}#${decodeURIComponent(url.hash.slice(1)) || `${url.protocol.slice(0, -1)} ${nodes.length + 1}`}`);
        } catch { /* Skip malformed subscription lines. */ }
      }
    }
    if (!nodes.length) throw new Error(errors.join('；') || '订阅源中没有可识别的 VLESS/Trojan 节点。');
    const unique = [...new Set(nodes)];
    sessionStorage.setItem('amTunnelImportedNodes', unique.join('\n'));
    setStatus('#subscription-output', `已提取 ${unique.length} 个地址。打开配置工作台时会自动填入节点地址框。${errors.length ? ` ${errors.length} 个来源失败。` : ''}`);
  } catch (error) { setStatus('#subscription-output', error.message, true); }
  finally { button.disabled = false; }
});

document.querySelectorAll('.nav-tab,button[data-go]').forEach(button => button.addEventListener('click', () => {
  if (button.dataset.view === 'tools' || button.dataset.go === 'tools') $('#usage-button').click();
}));
