const defaults = {
  tunnelUrl: '', host: '', name: 'AM Tunnel', uuid: '', protocol: 'vless', transport: 'ws',
  path: '/?ed=2560', port: 443, tls: true, fingerprint: 'chrome', alpn: 'h2,http/1.1',
  nodes: '', sourceUrls: '', echEnabled: false, echQueryName: '', echConfig: '', subscriptionToken: ''
};

const ids = ['tunnel-url', 'host', 'name', 'uuid', 'protocol', 'path', 'port', 'tls', 'fingerprint', 'alpn', 'nodes', 'source-urls', 'ech-enabled', 'ech-query-name', 'ech-config'];
const fields = Object.fromEntries(ids.map(id => [id, document.getElementById(id)]));
const form = document.querySelector('#config-form');
const outputGrid = document.querySelector('#output-grid');
const message = document.querySelector('#form-message');
const apiStatus = document.querySelector('#api-status');
let savedSubscriptionUrl = '';
let lastGenerated = null;
let conversionUrl = '';

function readConfig() {
  return {
    tunnelUrl: fields['tunnel-url'].value.trim(), host: fields.host.value.trim(),
    name: fields.name.value.trim() || defaults.name, uuid: fields.uuid.value.trim(),
    protocol: fields.protocol.value, transport: 'ws', path: fields.path.value.trim() || '/',
    port: Number(fields.port.value), tls: fields.tls.checked, fingerprint: fields.fingerprint.value,
    alpn: fields.alpn.value.trim(), nodes: fields.nodes.value, sourceUrls: fields['source-urls'].value,
    echEnabled: fields['ech-enabled'].checked, echQueryName: fields['ech-query-name'].value.trim(),
    echConfig: fields['ech-config'].value.trim()
  };
}

function applyConfig(config = {}) {
  const map = {
    tunnelUrl: 'tunnel-url', host: 'host', name: 'name', uuid: 'uuid', protocol: 'protocol',
    path: 'path', port: 'port', tls: 'tls', fingerprint: 'fingerprint', alpn: 'alpn',
    nodes: 'nodes', sourceUrls: 'source-urls', echEnabled: 'ech-enabled',
    echQueryName: 'ech-query-name', echConfig: 'ech-config'
  };
  for (const [key, id] of Object.entries(map)) {
    if (config[key] === undefined || config[key] === null) continue;
    if (id === 'tls' || id === 'ech-enabled') fields[id].checked = Boolean(config[key]);
    else fields[id].value = String(config[key]);
  }
}

function parseNodes(value, defaultPort) {
  const rows = String(value || '').split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  const nodes = [];
  for (const [index, row] of rows.entries()) {
    const hash = row.indexOf('#');
    const address = (hash < 0 ? row : row.slice(0, hash)).trim();
    const name = hash < 0 ? '' : decodePart(row.slice(hash + 1).trim());
    const match = address.match(/^(\[[^\]]+\]|[^:\s]+)(?::(\d+))?$/);
    if (!match) throw new Error(`第 ${index + 1} 行节点格式无效：${row}`);
    const server = match[1].replace(/^\[|\]$/g, '');
    const port = Number(match[2] || defaultPort);
    if (!server || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`第 ${index + 1} 行端口无效。`);
    nodes.push({ server, port, name: name || server });
  }
  return [...new Map(nodes.map(node => [`${node.server}:${node.port}`, node])).values()];
}

function parseUriNodes(value) {
  const nodes = [];
  for (const row of String(value || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean)) {
    let uri;
    try { uri = new URL(row); } catch { continue; }
    if (!['vless:', 'trojan:'].includes(uri.protocol)) continue;
    nodes.push({ server: uri.hostname, port: Number(uri.port || 443), name: decodePart(uri.hash.slice(1)) || uri.hostname });
  }
  return nodes;
}

function decodePart(value) { try { return decodeURIComponent(value); } catch { return value; } }
function hostFor(config) { return config.host || new URL(config.tunnelUrl).hostname; }

function tunnelPath(config) {
  const host = hostFor(config);
  const url = new URL(config.path || '/', 'https://path.invalid');
  if (/\.(workers|pages)\.dev$/i.test(new URL(config.tunnelUrl).hostname) && !url.pathname.startsWith(`/${host}/`)) {
    url.pathname = `/${host}${url.pathname}`.replace(/\/+/g, '/');
  }
  url.searchParams.set('PROT_TYPE', config.protocol);
  return `${url.pathname}${url.search}`;
}

function echValue(config, host) {
  if (!config.echEnabled || !config.tls) return '';
  return config.echQueryName || host;
}

function echConfigBase64(value) {
  return String(value || '').replace(/-----BEGIN ECH CONFIGS-----|-----END ECH CONFIGS-----/g, '').replace(/\s+/g, '');
}

function echConfigLines(value) {
  const text = String(value || '').trim();
  if (text.includes('-----BEGIN ECH CONFIGS-----')) return text.split(/\r?\n/).filter(Boolean);
  return ['-----BEGIN ECH CONFIGS-----', echConfigBase64(text), '-----END ECH CONFIGS-----'];
}

function makeLinks(config, nodes) {
  const host = hostFor(config);
  const path = tunnelPath(config);
  return nodes.map(node => {
    const params = new URLSearchParams({ security: config.tls ? 'tls' : 'none', type: 'ws', host, path });
    if (config.protocol === 'vless') params.set('encryption', 'none');
    if (config.tls) {
      params.set('sni', host);
      params.set('fp', config.fingerprint || 'chrome');
      if (config.alpn) params.set('alpn', config.alpn);
    }
    const ech = echValue(config, host);
    if (ech) params.set('ech', ech);
    const server = node.server.includes(':') ? `[${node.server}]` : node.server;
    return `${config.protocol}://${encodeURIComponent(config.uuid)}@${server}:${node.port}?${params.toString()}#${encodeURIComponent(node.name)}`;
  }).join('\n');
}

function yaml(value) { return JSON.stringify(String(value)); }

function makeClash(config, nodes) {
  const host = hostFor(config);
  const path = tunnelPath(config);
  const proxies = nodes.map(node => {
    const lines = [
      `  - name: ${yaml(node.name)}`, `    type: ${config.protocol}`,
      `    server: ${yaml(node.server)}`, `    port: ${node.port}`,
      `    ${config.protocol === 'vless' ? 'uuid' : 'password'}: ${yaml(config.uuid)}`,
      '    network: ws', `    tls: ${config.tls}`
    ];
    if (config.protocol === 'vless') lines.push('    encryption: "none"');
    if (config.tls) lines.push(`    servername: ${yaml(host)}`, `    client-fingerprint: ${config.fingerprint || 'chrome'}`);
    lines.push('    ws-opts:', `      path: ${yaml(path)}`, '      headers:', `        Host: ${yaml(host)}`);
    if (config.echEnabled && config.tls) {
      lines.push('    ech-opts:', '      enable: true', `      query-server-name: ${yaml(config.echQueryName || host)}`);
      if (config.echConfig) lines.push(`      config: ${yaml(echConfigBase64(config.echConfig))}`);
    }
    return lines.join('\n');
  });
  const names = nodes.map(node => `      - ${yaml(node.name)}`).join('\n');
  const group = config.name || 'AM Tunnel';
  return `proxies:\n${proxies.join('\n')}\nproxy-groups:\n  - name: ${yaml(group)}\n    type: select\n    proxies:\n${names}\nrules:\n  - ${yaml(`MATCH,${group}`)}\n`;
}

function makeSingbox(config, nodes) {
  const host = hostFor(config);
  const outbounds = nodes.map(node => ({
    type: config.protocol, tag: node.name, server: node.server, server_port: node.port,
    [config.protocol === 'vless' ? 'uuid' : 'password']: config.uuid,
    ...(config.tls ? { tls: {
      enabled: true, server_name: host,
      alpn: config.alpn ? config.alpn.split(',').map(value => value.trim()).filter(Boolean) : undefined,
      utls: { enabled: true, fingerprint: config.fingerprint || 'chrome' },
      ...(config.echEnabled ? { ech: { enabled: true, query_server_name: config.echQueryName || host, ...(config.echConfig ? { config: echConfigLines(config.echConfig) } : {}) } } : {})
    } } : { tls: { enabled: false } }),
    transport: { type: 'ws', path: tunnelPath(config), headers: { Host: host } }
  }));
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({ log: { level: 'info' }, outbounds, route: { final: nodes[0]?.name || 'direct' } }, null, 2);
}

function base64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function download(name, value, type = 'text/plain;charset=utf-8') {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([value], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
}

function showOutputs(config, nodes) {
  const links = makeLinks(config, nodes);
  lastGenerated = { config, nodes, links };
  const details = JSON.stringify({ tunnelUrl: config.tunnelUrl, host: hostFor(config), protocol: config.protocol, transport: 'ws', path: tunnelPath(config), port: config.port, tls: config.tls, fingerprint: config.fingerprint, alpn: config.alpn, ech: { enabled: config.echEnabled, queryServerName: config.echQueryName || hostFor(config), configProvided: Boolean(config.echConfig) }, nodes }, null, 2);
  const outputs = [
    ['links', '节点链接', '每行一个 VLESS / Trojan URI', 'txt', links],
    ['base64', 'Base64 订阅', '客户端订阅导入文本', 'txt', base64Utf8(links)],
    ['clash', 'Clash / Mihomo', 'YAML 配置', 'yaml', makeClash(config, nodes)],
    ['singbox', 'Sing-box', 'JSON 配置', 'json', makeSingbox(config, nodes)],
    ['details', '详细配置', '连接参数摘要', 'json', details]
  ];
  outputGrid.replaceChildren();
  for (const [id, title, hint, ext, value] of outputs) {
    const card = document.createElement('article');
    card.className = 'output-card';
    const head = document.createElement('div');
    head.className = 'output-card-head';
    const heading = document.createElement('div');
    heading.innerHTML = `<b>${escapeHtml(title)}</b><small>${escapeHtml(hint)}</small>`;
    const actions = document.createElement('div');
    actions.className = 'output-actions';
    const copy = makeButton('复制', 'button button-quiet');
    copy.addEventListener('click', () => copyText(value, copy));
    const save = makeButton('下载', 'button button-quiet');
    save.addEventListener('click', () => download(`am-tunnel-${id}.${ext}`, value, ext === 'json' ? 'application/json' : 'text/plain;charset=utf-8'));
    actions.append(copy, save);
    if (id === 'links') {
      const qr = makeButton('二维码', 'button button-quiet');
      qr.addEventListener('click', openQrModal);
      actions.append(qr);
    }
    head.append(heading, actions);
    const pre = document.createElement('pre');
    const code = document.createElement('code');
    code.textContent = value;
    pre.append(code);
    card.append(head, pre);
    outputGrid.append(card);
  }
  document.querySelector('#subscription-box').hidden = !savedSubscriptionUrl;
  if (savedSubscriptionUrl) updateSubscriptionText();
  document.querySelector('#node-count').textContent = `${nodes.length} 个节点`;
}

function makeButton(text, className) { const button = document.createElement('button'); button.type = 'button'; button.className = className; button.textContent = text; return button; }
function escapeHtml(value) { return String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
async function copyText(value, button) {
  try { await navigator.clipboard.writeText(value); button.textContent = '已复制'; setTimeout(() => { button.textContent = '复制'; }, 1200); }
  catch { message.textContent = '复制失败，请手动选择文本复制。'; }
}

function apiBase() {
  const raw = document.querySelector('#api-url').value.trim();
  if (!raw) throw new Error('请填写 am-cf-tunnel-sub Worker 地址。');
  const url = new URL(raw);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('Worker 地址格式无效。');
  return url.href.replace(/\/$/, '');
}

async function apiRequest(path, options = {}) {
  const token = document.querySelector('#admin-token').value.trim();
  const headers = new Headers(options.headers || {});
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBase()}${path}`, { ...options, headers });
  const type = response.headers.get('content-type') || '';
  const payload = type.includes('application/json') ? await response.json() : await response.text();
  if (!response.ok) throw new Error(payload?.error || payload || `请求失败（${response.status}）`);
  return payload;
}

function setApiStatus(text, error = false) {
  apiStatus.textContent = text;
  apiStatus.classList.toggle('error', error);
}

function updateSubscriptionText() {
  const target = document.querySelector('#subscription-target').value;
  document.querySelector('#subscription-url').textContent = `${savedSubscriptionUrl}?target=${encodeURIComponent(target)}`;
}

function buildConversionUrl() {
  if (!lastGenerated) throw new Error('请先生成节点配置。');
  const backend = new URL(document.querySelector('#converter-url').value.trim());
  if (!['http:', 'https:'].includes(backend.protocol) || backend.username || backend.password) throw new Error('转换服务地址无效。');
  const profile = document.querySelector('#converter-config').value.trim();
  if (profile) {
    const profileUrl = new URL(profile);
    if (!['http:', 'https:'].includes(profileUrl.protocol)) throw new Error('规则配置地址必须使用 http 或 https。');
    backend.searchParams.set('config', profileUrl.href);
  }
  const target = document.querySelector('#converter-target').value;
  backend.searchParams.set('target', target);
  if (target === 'surge') backend.searchParams.set('ver', '4');
  backend.searchParams.set('url', savedSubscriptionUrl || lastGenerated.links);
  backend.searchParams.set('emoji', 'true');
  backend.searchParams.set('list', 'false');
  backend.searchParams.set('scv', 'true');
  return backend.href;
}

function validateConfig(config) {
  if (!config.tunnelUrl) throw new Error('请填写 am-cf-tunnel 入口地址。');
  if (!config.uuid) throw new Error('请填写 UUID 或 Trojan 密码。');
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('默认端口无效。');
  const tunnel = new URL(config.tunnelUrl);
  if (!['http:', 'https:'].includes(tunnel.protocol) || tunnel.username || tunnel.password) throw new Error('Worker 地址必须是有效的 http(s) 地址。');
  if (config.host && (config.host.length > 253 || /[\s\/@?#]/.test(config.host))) throw new Error('HOST/SNI 只能填写主机名，不包含协议、端口或路径。');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(config.uuid)) throw new Error('UUID 格式无效。');
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const config = readConfig();
    validateConfig(config);
    const nodes = parseNodes(config.nodes, config.port);
    if (config.sourceUrls.trim()) throw new Error('远程节点源请先点击“保存到订阅服务”，服务会拉取来源并生成完整预览。');
    if (!nodes.length) throw new Error('请先填写一个或多个节点地址，或在“优选订阅”中设置远程来源。');
    showOutputs(config, nodes);
    document.querySelector('#form-message').textContent = `已生成 ${nodes.length} 个节点；输出由当前页面本地生成。`;
    document.querySelector('#form-message').classList.remove('error');
    document.querySelector('[data-view="outputs"]').click();
  } catch (error) {
    document.querySelector('#form-message').textContent = error.message;
    document.querySelector('#form-message').classList.add('error');
  }
});
document.querySelectorAll('.nav-item').forEach(button => button.addEventListener('click', () => {
  document.querySelectorAll('.nav-item').forEach(item => item.classList.toggle('active', item === button));
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active', view.dataset.panel === button.dataset.view));
}));
document.querySelectorAll('[data-goto]').forEach(button => button.addEventListener('click', () => document.querySelector(`[data-view="${button.dataset.goto}"]`).click()));

document.querySelector('#save-config').addEventListener('click', async () => {
  try {
    const config = readConfig();
    validateConfig(config);
    const result = await apiRequest('/api/v1/config', { method: 'PUT', body: JSON.stringify(config) });
    savedSubscriptionUrl = result.subscriptionUrl;
    document.querySelector('#subscription-box').hidden = false;
    updateSubscriptionText();
    setApiStatus('配置已保存，订阅地址已创建。');
    await renderConfigPreview(config);
  } catch (error) { setApiStatus(error.message, true); }
});

document.querySelector('#load-config').addEventListener('click', async () => {
  try {
    const result = await apiRequest('/api/v1/config');
    applyConfig(result.config);
    const token = result.config.subscriptionToken;
    savedSubscriptionUrl = token ? `${apiBase()}/api/v1/subscription/${token}` : '';
    document.querySelector('#subscription-box').hidden = !savedSubscriptionUrl;
    if (savedSubscriptionUrl) updateSubscriptionText();
    setApiStatus('已读取订阅服务中的配置。');
    await renderConfigPreview(result.config);
  } catch (error) { setApiStatus(error.message, true); }
});

async function refreshRemotePreview(config) {
  const response = await fetch(`${savedSubscriptionUrl}?target=uri`, { headers: { Accept: 'text/plain' } });
  if (!response.ok) throw new Error(`读取远程节点失败（${response.status}）。`);
  const nodes = parseUriNodes(await response.text());
  if (!nodes.length) throw new Error('远程来源没有返回可识别的 VLESS/Trojan 节点。');
  showOutputs(config, nodes);
  document.querySelector('#form-message').textContent = `从订阅源读取并预览了 ${nodes.length} 个节点。`;
}

async function renderConfigPreview(config) {
  if (config.sourceUrls?.trim()) {
    await refreshRemotePreview(config);
    return;
  }
  const nodes = parseNodes(config.nodes || '', Number(config.port) || 443);
  if (!nodes.length) return;
  showOutputs(config, nodes);
  document.querySelector('#form-message').textContent = `已读取并生成 ${nodes.length} 个节点。`;
}

document.querySelector('#copy-subscription').addEventListener('click', event => {
  copyText(`${savedSubscriptionUrl}?target=${encodeURIComponent(document.querySelector('#subscription-target').value)}`, event.currentTarget);
});
document.querySelector('#subscription-target').addEventListener('change', updateSubscriptionText);

document.querySelector('#prepare-conversion').addEventListener('click', () => {
  try {
    conversionUrl = buildConversionUrl();
    document.querySelector('#converter-preview').value = conversionUrl;
    document.querySelector('#converter-preview-wrap').hidden = false;
    document.querySelector('#open-converter').disabled = false;
    document.querySelector('#copy-converter').disabled = false;
    setApiStatus('转换链接已准备；尚未向外部服务发送节点数据。');
  } catch (error) { setApiStatus(error.message, true); }
});
document.querySelector('#open-converter').addEventListener('click', () => {
  if (!conversionUrl) return;
  const origin = new URL(conversionUrl).origin;
  const accepted = window.confirm(`转换服务 ${origin} 将收到节点配置，其中包含 UUID${savedSubscriptionUrl ? ' 和订阅 token' : ''}。继续打开吗？`);
  if (!accepted) return;
  const link = Object.assign(document.createElement('a'), { href: conversionUrl, target: '_blank', rel: 'noopener noreferrer' });
  document.body.append(link); link.click(); link.remove();
});
document.querySelector('#copy-converter').addEventListener('click', event => copyText(conversionUrl, event.currentTarget));

let qrLibraryPromise = null;
async function loadQrLibrary() {
  if (window.QRCode) return;
  if (!qrLibraryPromise) qrLibraryPromise = (async () => {
    const mirrors = ['https://testingcf.jsdelivr.net/npm/@keeex/qrcodejs-kx@1.0.2/qrcode.min.js', 'https://gcore.jsdelivr.net/npm/@keeex/qrcodejs-kx@1.0.2/qrcode.min.js', 'https://cdn.jsdelivr.net/npm/@keeex/qrcodejs-kx@1.0.2/qrcode.min.js'];
    for (const src of mirrors) {
      try {
        await new Promise((resolve, reject) => {
          const script = document.createElement('script');
          const timer = setTimeout(() => { script.remove(); reject(new Error('QR library timeout')); }, 7000);
          script.src = src;
          script.async = true;
          script.crossOrigin = 'anonymous';
          script.onload = () => { clearTimeout(timer); resolve(); };
          script.onerror = () => { clearTimeout(timer); script.remove(); reject(new Error('QR library unavailable')); };
          document.head.append(script);
        });
        if (window.QRCode) return;
      } catch { /* Try the next fixed CDN mirror. */ }
    }
    throw new Error('二维码库暂时无法加载，请检查网络后重试。');
  })();
  return qrLibraryPromise;
}

async function openQrModal() {
  if (!lastGenerated?.nodes?.length) return;
  const modal = document.querySelector('#qr-modal');
  const select = document.querySelector('#qr-node');
  select.replaceChildren(...lastGenerated.nodes.map((node, index) => {
    const option = document.createElement('option'); option.value = String(index); option.textContent = node.name; return option;
  }));
  modal.hidden = false;
  try { await loadQrLibrary(); drawQr(); }
  catch (error) { document.querySelector('#qr-stage').textContent = error.message; }
}

function drawQr() {
  if (!lastGenerated || !window.QRCode) return;
  const index = Number(document.querySelector('#qr-node').value || 0);
  const uri = makeLinks(lastGenerated.config, [lastGenerated.nodes[index]]);
  const stage = document.querySelector('#qr-stage');
  stage.replaceChildren();
  new QRCode(stage, { text: uri, width: 260, height: 260, colorDark: '#101820', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
}

document.querySelector('#qr-node').addEventListener('change', drawQr);
document.querySelector('#close-qr').addEventListener('click', () => { document.querySelector('#qr-modal').hidden = true; });
document.querySelector('#qr-modal').addEventListener('click', event => { if (event.target.id === 'qr-modal') event.currentTarget.hidden = true; });
document.querySelector('#download-qr').addEventListener('click', () => {
  const image = document.querySelector('#qr-stage canvas') || document.querySelector('#qr-stage img');
  if (!image) { setApiStatus('二维码尚未生成。', true); return; }
  const link = document.createElement('a');
  link.download = `am-tunnel-node-${Number(document.querySelector('#qr-node').value || 0) + 1}.png`;
  link.href = image.tagName === 'CANVAS' ? image.toDataURL('image/png') : image.src;
  link.click();
});

document.querySelector('#export-button').addEventListener('click', () => download('am-tunnel-config.json', JSON.stringify(readConfig(), null, 2), 'application/json'));
document.querySelector('#import-button').addEventListener('click', () => document.querySelector('#import-file').click());
document.querySelector('#import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try { applyConfig(JSON.parse(await file.text())); setApiStatus('配置文件已导入到页面。'); }
  catch { setApiStatus('JSON 文件无法读取。', true); }
  event.target.value = '';
});
