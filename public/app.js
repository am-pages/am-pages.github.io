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
let edtAdminConfig = {};
let loadedConfigExtras = {};

function readConfig() {
  const proxyConfig = edtAdminConfig['反代'] || {};
  const socksConfig = proxyConfig.SOCKS5 || {};
  const paddrValue = proxyConfig.PROXYIP || edtAdminConfig.PROXYIP || loadedConfigExtras.paddr || '';
  const paddr = Array.isArray(paddrValue) ? paddrValue[0] : String(paddrValue).split(/[\r\n,]/)[0].trim();
  const hasP64 = Object.hasOwn(edtAdminConfig, 'NAT64') || Object.hasOwn(proxyConfig, 'NAT64') || loadedConfigExtras.p64 !== null && loadedConfigExtras.p64 !== undefined;
  const socksAddress = socksConfig.账号 || socksConfig.address || '';
  return {
    tunnelUrl: fields['tunnel-url'].value.trim(), host: fields.host.value.trim(),
    name: fields.name.value.trim() || defaults.name, uuid: fields.uuid.value.trim(),
    protocol: fields.protocol.value, transport: 'ws', path: fields.path.value.trim() || '/',
    port: Number(fields.port.value), tls: fields.tls.checked, fingerprint: fields.fingerprint.value,
    alpn: fields.alpn.value.trim(), nodes: fields.nodes.value, sourceUrls: fields['source-urls'].value,
    hosts: Array.isArray(edtAdminConfig.HOSTS) ? edtAdminConfig.HOSTS : loadedConfigExtras.hosts || [],
    echEnabled: fields['ech-enabled'].checked, echQueryName: fields['ech-query-name'].value.trim(),
    echConfig: fields['ech-config'].value.trim(),
    paddr: paddr.toLowerCase() === 'auto' ? '' : paddr,
    p64: hasP64 ? Boolean(edtAdminConfig.NAT64 ?? proxyConfig.NAT64 ?? loadedConfigExtras.p64) : null,
    p64Prefix: edtAdminConfig.NAT64_PREFIX || proxyConfig.NAT64_PREFIX || loadedConfigExtras.p64Prefix || '',
    s5: socksConfig.启用 === false ? '' : String(socksAddress || loadedConfigExtras.s5 || ''),
    skipVerify: Object.hasOwn(edtAdminConfig, '跳过证书验证') ? Boolean(edtAdminConfig['跳过证书验证']) : Boolean(loadedConfigExtras.skipVerify),
    enable0Rtt: Object.hasOwn(edtAdminConfig, '启用0RTT') ? Boolean(edtAdminConfig['启用0RTT']) : Boolean(loadedConfigExtras.enable0Rtt),
    randomPath: Object.hasOwn(edtAdminConfig, '随机路径') ? Boolean(edtAdminConfig['随机路径']) : Boolean(loadedConfigExtras.randomPath),
    tlsFragment: Object.hasOwn(edtAdminConfig, 'TLS分片') ? edtAdminConfig['TLS分片'] || '' : loadedConfigExtras.tlsFragment || ''
  };
}

function applyConfig(config = {}) {
  loadedConfigExtras = {
    hosts: Array.isArray(config.hosts) ? config.hosts : [],
    paddr: config.paddr ?? '', p64: config.p64 ?? null, p64Prefix: config.p64Prefix ?? '', s5: config.s5 ?? '',
    skipVerify: config.skipVerify ?? false, enable0Rtt: config.enable0Rtt ?? false,
    randomPath: config.randomPath ?? false, tlsFragment: config.tlsFragment ?? ''
  };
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
function outputHosts(config) {
  if (!config.outputHosts) {
    const hosts = Array.isArray(config.hosts) && config.hosts.length ? config.hosts : [hostFor(config)];
    config.outputHosts = hosts.map(value => String(value).replace(/\*/g, Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => 'abcdefghijklmnopqrstuvwxyz0123456789'[byte % 36]).join('')));
  }
  return config.outputHosts;
}

function tunnelPath(config, host = hostFor(config)) {
  const url = new URL(config.path || '/', 'https://path.invalid');
  if (/\.(workers|pages)\.dev$/i.test(new URL(config.tunnelUrl).hostname) && !url.pathname.startsWith(`/${host}/`)) {
    url.pathname = `/${host}${url.pathname}`.replace(/\/+/g, '/');
  }
  if (config.randomPath) {
    if (!config.randomizedPath) config.randomizedPath = `${url.pathname.replace(/\/$/, '')}/${Array.from(crypto.getRandomValues(new Uint8Array(10)), byte => 'abcdefghijklmnopqrstuvwxyz0123456789'[byte % 36]).join('')}`;
    url.pathname = config.randomizedPath;
  }
  if (config.enable0Rtt && !url.searchParams.has('ed')) url.searchParams.set('ed', '2560');
  url.searchParams.set('PROT_TYPE', config.protocol);
  if (config.paddr) url.searchParams.set('PADDR', config.paddr);
  if (config.p64 !== null && config.p64 !== undefined) url.searchParams.set('P64', String(config.p64));
  if (config.p64Prefix) url.searchParams.set('P64PREFIX', config.p64Prefix);
  if (config.s5) url.searchParams.set('S5', config.s5);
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
  const hosts = outputHosts(config);
  return nodes.flatMap(node => hosts.map(host => {
    const path = tunnelPath(config, host);
    const params = new URLSearchParams({ security: config.tls ? 'tls' : 'none', type: 'ws', host, path });
    if (config.protocol === 'vless') params.set('encryption', 'none');
    if (config.tls) {
      params.set('sni', host);
      params.set('fp', config.fingerprint || 'chrome');
      if (config.alpn) params.set('alpn', config.alpn);
      if (config.skipVerify) params.set('allowInsecure', '1');
      if (config.tlsFragment === 'Shadowrocket') params.set('fragment', '1,40-60,30-50,tlshello');
      if (config.tlsFragment === 'Happ') params.set('fragment', '3,1,tlshello');
    }
    const ech = echValue(config, host);
    if (ech) params.set('ech', ech);
    const server = node.server.includes(':') ? `[${node.server}]` : node.server;
    const label = hosts.length > 1 ? `${node.name} · ${host}` : node.name;
    return `${config.protocol}://${encodeURIComponent(config.uuid)}@${server}:${node.port}?${params.toString()}#${encodeURIComponent(label)}`;
  })).join('\n');
}

function yaml(value) { return JSON.stringify(String(value)); }

function makeClash(config, nodes) {
  const hosts = outputHosts(config);
  const proxies = nodes.flatMap(node => hosts.map(host => {
    const path = tunnelPath(config, host);
    const nodeName = hosts.length > 1 ? `${node.name} · ${host}` : node.name;
    const lines = [
      `  - name: ${yaml(nodeName)}`, `    type: ${config.protocol}`,
      `    server: ${yaml(node.server)}`, `    port: ${node.port}`,
      `    ${config.protocol === 'vless' ? 'uuid' : 'password'}: ${yaml(config.uuid)}`,
      '    network: ws', `    tls: ${config.tls}`
    ];
    if (config.protocol === 'vless') lines.push('    encryption: "none"');
    if (config.tls) {
      lines.push(`    servername: ${yaml(host)}`, `    client-fingerprint: ${config.fingerprint || 'chrome'}`, `    skip-cert-verify: ${config.skipVerify}`);
      if (config.alpn) lines.push(`    alpn: [${config.alpn.split(',').map(value => yaml(value.trim())).join(', ')}]`);
    }
    lines.push('    ws-opts:', `      path: ${yaml(path)}`, '      headers:', `        Host: ${yaml(host)}`);
    if (config.echEnabled && config.tls) {
      lines.push('    ech-opts:', '      enable: true', `      query-server-name: ${yaml(config.echQueryName || host)}`);
      if (config.echConfig) lines.push(`      config: ${yaml(echConfigBase64(config.echConfig))}`);
    }
    return lines.join('\n');
  }));
  const names = nodes.flatMap(node => hosts.map(host => `      - ${yaml(hosts.length > 1 ? `${node.name} · ${host}` : node.name)}`)).join('\n');
  const group = config.name || 'AM Tunnel';
  return `proxies:\n${proxies.join('\n')}\nproxy-groups:\n  - name: ${yaml(group)}\n    type: select\n    proxies:\n${names}\nrules:\n  - ${yaml(`MATCH,${group}`)}\n`;
}

function makeSingbox(config, nodes) {
  const hosts = outputHosts(config);
  const outbounds = nodes.flatMap(node => hosts.map(host => ({
    type: config.protocol, tag: hosts.length > 1 ? `${node.name} · ${host}` : node.name, server: node.server, server_port: node.port,
    [config.protocol === 'vless' ? 'uuid' : 'password']: config.uuid,
    ...(config.tls ? { tls: {
      enabled: true, server_name: host, insecure: config.skipVerify,
      alpn: config.alpn ? config.alpn.split(',').map(value => value.trim()).filter(Boolean) : undefined,
      utls: { enabled: true, fingerprint: config.fingerprint || 'chrome' },
      ...(config.echEnabled ? { ech: { enabled: true, query_server_name: config.echQueryName || host, ...(config.echConfig ? { config: echConfigLines(config.echConfig) } : {}) } } : {})
    } } : { tls: { enabled: false } }),
    transport: { type: 'ws', path: tunnelPath(config, host), headers: { Host: host } }
  })));
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({ log: { level: 'info' }, outbounds, route: { final: outbounds[0]?.tag || 'direct' } }, null, 2);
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
  const details = JSON.stringify({ tunnelUrl: config.tunnelUrl, host: hostFor(config), hosts: outputHosts(config), protocol: config.protocol, transport: 'ws', path: tunnelPath(config), port: config.port, tls: config.tls, fingerprint: config.fingerprint, alpn: config.alpn, ech: { enabled: config.echEnabled, queryServerName: config.echQueryName || hostFor(config), configProvided: Boolean(config.echConfig) }, nodes }, null, 2);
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
  document.querySelector('#node-count').textContent = `${nodes.length} 个地址 · ${links.split('\n').filter(Boolean).length} 条节点配置`;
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
  const settings = edtAdminConfig['订阅转换配置'] || {};
  backend.searchParams.set('target', target);
  if (target === 'surge') backend.searchParams.set('ver', '4');
  backend.searchParams.set('url', savedSubscriptionUrl || lastGenerated.links);
  backend.searchParams.set('emoji', String(settings.SUBEMOJI ?? true));
  backend.searchParams.set('list', String(settings.SUBLIST ?? false));
  backend.searchParams.set('udp', String(settings.UDP ?? false));
  backend.searchParams.set('xudp', String(settings.XUDP ?? false));
  backend.searchParams.set('tls13', String(settings.TLS13 ?? false));
  backend.searchParams.set('appendtype', String(settings.APPEND_TYPE ?? false));
  backend.searchParams.set('sort', String(settings.SORT ?? false));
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
  const hosts = outputHosts(lastGenerated.config);
  select.replaceChildren(...lastGenerated.nodes.flatMap((node, nodeIndex) => hosts.map((host, hostIndex) => {
    const option = document.createElement('option'); option.value = `${nodeIndex}:${hostIndex}`; option.textContent = hosts.length > 1 ? `${node.name} · ${host}` : node.name; return option;
  })));
  modal.hidden = false;
  try { await loadQrLibrary(); drawQr(); }
  catch (error) { document.querySelector('#qr-stage').textContent = error.message; }
}

function drawQr() {
  if (!lastGenerated || !window.QRCode) return;
  const [nodeIndex, hostIndex] = (document.querySelector('#qr-node').value || '0:0').split(':').map(Number);
  const host = outputHosts(lastGenerated.config)[hostIndex] || hostFor(lastGenerated.config);
  const config = { ...lastGenerated.config, host, hosts: [host], outputHosts: [host] };
  const uri = makeLinks(config, [lastGenerated.nodes[nodeIndex]]);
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
  const nodeIndex = Number((document.querySelector('#qr-node').value || '0:0').split(':')[0]);
  link.download = `am-tunnel-node-${nodeIndex + 1}.png`;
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

function setEdtConfigStatus(text, error = false) {
  const element = document.querySelector('#edt-config-status');
  element.textContent = text;
  element.classList.toggle('error', error);
}

function setEdtPath(path, value) {
  let target = edtAdminConfig;
  for (const key of path.slice(0, -1)) {
    if (['__proto__', 'prototype', 'constructor'].includes(key)) return;
    if (!target[key] || typeof target[key] !== 'object' || Array.isArray(target[key])) target[key] = {};
    target = target[key];
  }
  const last = path.at(-1);
  if (['__proto__', 'prototype', 'constructor'].includes(last)) return;
  target[last] = value;
}

function syncEdtConfigEditor() {
  const tree = document.querySelector('#edt-structured-config');
  tree.replaceChildren();
  if (!edtAdminConfig || typeof edtAdminConfig !== 'object' || Array.isArray(edtAdminConfig) || !Object.keys(edtAdminConfig).length) {
    const hint = document.createElement('span'); hint.className = 'edt-placeholder'; hint.textContent = '导入或读取配置后，这里会按 EDT 配置分组显示所有字段。'; tree.append(hint); return;
  }
  const build = (object, path, depth) => {
    const group = document.createElement('div');
    group.className = depth === 0 ? 'edt-config-group edt-config-root' : 'edt-config-group';
    for (const [key, value] of Object.entries(object)) {
      if (['__proto__', 'prototype', 'constructor'].includes(key)) continue;
      const itemPath = [...path, key];
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const details = document.createElement('details'); details.className = 'edt-config-nested'; details.open = depth < 1;
        const summary = document.createElement('summary'); summary.textContent = key; details.append(summary, build(value, itemPath, depth + 1)); group.append(details); continue;
      }
      const label = document.createElement('label'); label.className = 'field edt-config-field';
      const title = document.createElement('span'); title.textContent = key; label.append(title);
      let input;
      if (typeof value === 'boolean') {
        input = document.createElement('input'); input.type = 'checkbox'; input.checked = value; input.className = 'edt-config-checkbox';
        input.addEventListener('change', () => update(valuePath, input.checked));
      } else if (Array.isArray(value)) {
        input = document.createElement('textarea'); input.rows = Math.min(Math.max(value.length, 3), 8); input.value = JSON.stringify(value, null, 2);
        input.addEventListener('change', () => { try { const next = JSON.parse(input.value); if (!Array.isArray(next)) throw new Error(); update(valuePath, next); } catch { setEdtConfigStatus(`${key} 必须是 JSON 数组。`, true); } });
      } else {
        input = document.createElement('input'); input.type = typeof value === 'number' ? 'number' : 'text'; input.value = value == null ? '' : String(value);
        input.addEventListener('change', () => update(valuePath, input.type === 'number' && input.value !== '' ? Number(input.value) : input.value));
      }
      label.append(input); group.append(label);
      const valuePath = itemPath;
      function update(nextPath, nextValue) { setEdtPath(nextPath, nextValue); document.querySelector('#edt-config-json').value = JSON.stringify(edtAdminConfig, null, 2); }
    }
    return group;
  };
  tree.append(build(edtAdminConfig, [], 0));
  document.querySelector('#edt-config-json').value = JSON.stringify(edtAdminConfig, null, 2);
  document.querySelector('#edt-tg-token').value = edtAdminConfig?.TG?.BotToken || '';
  document.querySelector('#edt-tg-chat').value = edtAdminConfig?.TG?.ChatID || '';
  const edtProtocol = String(edtAdminConfig['协议类型'] || edtAdminConfig.PROT_TYPE || '').toLowerCase();
  const hostList = Array.isArray(edtAdminConfig.HOSTS) ? edtAdminConfig.HOSTS : String(edtAdminConfig.HOST || '').split(',');
  const baseHost = edtAdminConfig.HOST || hostList[0] || '';
  const ech = edtAdminConfig.ECHConfig || {};
  const converter = edtAdminConfig['订阅转换配置'] || {};
  const mapped = {
    host: baseHost,
    uuid: String(edtAdminConfig.UUID || '').split(',')[0].trim(),
    name: edtAdminConfig.SUBNAME || edtAdminConfig['订阅名称'] || 'AM Tunnel',
    path: edtAdminConfig.PATH || '/',
    fingerprint: edtAdminConfig.Fingerprint || 'chrome',
    alpn: edtAdminConfig.ALPN || 'h2,http/1.1',
    'ech-enabled': Boolean(edtAdminConfig.ECH),
    'ech-query-name': ech.DNS || ech.SNI || '',
    'ech-config': ech.Config || ech.config || edtAdminConfig.ECHConfigString || ''
  };
  if (baseHost) mapped.tunnelUrl = `https://${String(baseHost).replace(/^https?:\/\//, '').split('/')[0]}`;
  if (['vless', 'trojan'].includes(edtProtocol)) mapped.protocol = edtProtocol;
  applyConfig(mapped);
  if (edtAdminConfig.SUBAPI || converter.SUBAPI) document.querySelector('#converter-url').value = edtAdminConfig.SUBAPI || converter.SUBAPI;
  if (edtAdminConfig.SUBCONFIG || converter.SUBCONFIG) document.querySelector('#converter-config').value = edtAdminConfig.SUBCONFIG || converter.SUBCONFIG;
  const protocol = String(edtAdminConfig['协议类型'] || edtAdminConfig.PROT_TYPE || 'vless').toLowerCase();
  const transport = String(edtAdminConfig['传输协议'] || 'ws').toLowerCase();
  const checks = [
    { ok: ['vless', 'trojan'].includes(protocol), text: ['vless', 'trojan'].includes(protocol) ? `${protocol.toUpperCase()} 入站：am-cf-tunnel 支持。` : `${protocol.toUpperCase()} 入站：am-cf-tunnel 当前不支持。` },
    { ok: transport === 'ws', text: transport === 'ws' ? 'WebSocket 传输：am-cf-tunnel 支持。' : `${transport.toUpperCase()} 传输：需为 am-cf-tunnel 增加独立协议适配。` },
    { ok: true, text: 'TLS 分片、0-RTT 会用于客户端配置；PROXYIP、NAT64 与单个 SOCKS5 地址会映射到 am-cf-tunnel 的 PADDR、P64、P64PREFIX、S5 通道参数。' },
    { ok: true, text: 'gRPC、XHTTP、Shadowsocks、连接复用、SOCKS5 白名单/全局规则、多个 PROXYIP 池与 EDT 专用选项会保留，但当前通道暂不支持这些行为。' },
    { ok: true, text: '订阅转换、优选清单、Cloudflare 用量和 Telegram 管理功能由 am-cf-tunnel-sub 提供，不修改节点通道。' }
  ];
  const list = document.querySelector('#edt-compatibility-list');
  list.replaceChildren(...checks.map(check => { const item = document.createElement('li'); item.className = check.ok ? 'compatible' : 'incompatible'; item.textContent = check.text; return item; }));
}

document.querySelector('#edt-config-json').addEventListener('change', () => {
  try {
    const config = JSON.parse(document.querySelector('#edt-config-json').value || '{}');
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('配置必须是 JSON 对象');
    edtAdminConfig = config; syncEdtConfigEditor(); setEdtConfigStatus('JSON 已解析并同步到结构化配置。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});

document.querySelector('#edt-import-button').addEventListener('click', () => document.querySelector('#edt-import-file').click());
document.querySelector('#edt-import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const config = JSON.parse(await file.text());
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('配置必须是 JSON 对象');
    edtAdminConfig = config;
    syncEdtConfigEditor();
    setEdtConfigStatus('EDT 配置已导入；点击“保存完整配置”写入订阅服务。');
  } catch (error) { setEdtConfigStatus(`导入失败：${error.message}`, true); }
  event.target.value = '';
});
document.querySelector('#edt-load-config').addEventListener('click', async () => {
  try {
    const result = await apiRequest('/api/v1/edt/config');
    edtAdminConfig = result.config || {};
    syncEdtConfigEditor();
    setEdtConfigStatus('已读取订阅服务中的 EDT 配置。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});
document.querySelector('#edt-save-config').addEventListener('click', async () => {
  try {
    const config = JSON.parse(document.querySelector('#edt-config-json').value || '{}');
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('配置必须是 JSON 对象');
    const result = await apiRequest('/api/v1/edt/config', { method: 'PUT', body: JSON.stringify(config) });
    edtAdminConfig = result.config || config;
    syncEdtConfigEditor();
    setEdtConfigStatus('EDT 完整配置已保存到订阅服务。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});
document.querySelector('#edt-reset-config').addEventListener('click', async () => {
  if (!window.confirm('确定重置订阅服务中的 EDT 配置吗？此操作不可撤销。')) return;
  try {
    await apiRequest('/api/v1/edt/config', { method: 'DELETE' });
    edtAdminConfig = {}; syncEdtConfigEditor(); setEdtConfigStatus('EDT 配置已重置。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});

async function loadEdtIpList(kind, textareaId) {
  try {
    const result = await apiRequest(`/api/v1/edt/ip/${kind}`);
    document.querySelector(textareaId).value = result.items || '';
  } catch (error) { setEdtConfigStatus(error.message, true); }
}
async function saveEdtIpList(kind, textareaId) {
  try {
    const items = document.querySelector(textareaId).value;
    const result = await apiRequest(`/api/v1/edt/ip/${kind}`, { method: 'PUT', body: JSON.stringify({ items }) });
    setEdtConfigStatus(`${kind === 'normal' ? '普通' : '反代'}优选清单已保存，共 ${result.count} 项。`);
  } catch (error) { setEdtConfigStatus(error.message, true); }
}
document.querySelector('#edt-save-normal-ips').addEventListener('click', () => saveEdtIpList('normal', '#edt-normal-ips'));
document.querySelector('#edt-save-proxy-ips').addEventListener('click', () => saveEdtIpList('proxy', '#edt-proxy-ips'));
document.querySelector('#edt-refresh-usage').addEventListener('click', async () => {
  const output = document.querySelector('#edt-usage-result');
  output.textContent = '正在查询…';
  try {
    const { usage } = await apiRequest('/api/v1/edt/usage');
    output.textContent = usage.success ? `Pages ${usage.pages.toLocaleString()} · Workers ${usage.workers.toLocaleString()} · 合计 ${usage.total.toLocaleString()} / ${usage.max.toLocaleString()}` : `查询失败：${usage.error || '请检查 EDT 配置中的 Cloudflare 凭据或用量 API。'}`;
  } catch (error) { output.textContent = error.message; }
});
document.querySelector('#edt-refresh-network').addEventListener('click', async () => {
  const output = document.querySelector('#edt-network-result'); output.textContent = '正在读取…';
  try {
    const { network } = await apiRequest('/api/v1/edt/network');
    output.textContent = [
      `IP：${network.ip || '—'}`, `地区：${[network.country, network.region, network.city].filter(Boolean).join(' / ') || '—'}`,
      `边缘节点：${network.colo || '—'} · ASN ${network.asn || '—'}`,
      `协议：${network.httpProtocol || '—'} · TLS ${network.tlsVersion || '—'}`, `时区：${network.timezone || '—'}`
    ].join('\n');
  } catch (error) { output.textContent = error.message; }
});
document.querySelector('#edt-verify-cf').addEventListener('click', async () => {
  const output = document.querySelector('#edt-cf-result'); output.textContent = '正在验证…';
  try {
    const result = await apiRequest('/api/v1/edt/cloudflare/verify', { method: 'POST', body: '{}' });
    output.textContent = result.message;
  } catch (error) { output.textContent = error.message; }
});
document.querySelector('#edt-test-telegram').addEventListener('click', async () => {
  try {
    await apiRequest('/api/v1/edt/telegram/test', { method: 'POST', body: JSON.stringify({ token: document.querySelector('#edt-tg-token').value.trim(), chatId: document.querySelector('#edt-tg-chat').value.trim() }) });
    setEdtConfigStatus('Telegram 测试消息已发送。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});
document.querySelector('#edt-check-source').addEventListener('click', async () => {
  const output = document.querySelector('#edt-source-result');
  output.textContent = '正在读取来源…';
  try {
    const result = await apiRequest('/api/v1/edt/preferred-source', { method: 'POST', body: JSON.stringify({ url: document.querySelector('#edt-source-url').value.trim(), port: Number(document.querySelector('#edt-source-port').value) }) });
    output.textContent = result.items || '来源可访问，但没有识别到 IP/域名节点。';
    if (result.items) document.querySelector('#edt-normal-ips').value = result.items;
  } catch (error) { output.textContent = error.message; }
});
document.querySelector('#edt-check-proxy').addEventListener('click', async () => {
  const output = document.querySelector('#edt-proxy-result'); output.textContent = '正在建立代理连接…';
  try {
    const result = await apiRequest('/api/v1/edt/proxy/check', { method: 'POST', body: JSON.stringify({ protocol: document.querySelector('#edt-proxy-type').value, address: document.querySelector('#edt-proxy-address').value.trim() }) });
    output.textContent = result.success ? `连接成功 · IP ${result.ip} · 区域 ${result.loc} · ${result.responseTime} ms` : `连接失败 · ${result.error} · ${result.responseTime} ms`;
  } catch (error) { output.textContent = error.message; }
});
document.querySelector('#edt-apply-proxy').addEventListener('click', () => {
  const type = document.querySelector('#edt-proxy-type').value;
  const address = document.querySelector('#edt-proxy-address').value.trim();
  if (type !== 'socks5') { setEdtConfigStatus('am-cf-tunnel 的 S5 参数只支持 SOCKS5；HTTP/HTTPS 代理需要通道适配。', true); return; }
  if (!address) { setEdtConfigStatus('请先填写 SOCKS5 地址。', true); return; }
  edtAdminConfig['反代'] ||= {};
  edtAdminConfig['反代'].SOCKS5 = { ...(edtAdminConfig['反代'].SOCKS5 || {}), 启用: true, 账号: address };
  syncEdtConfigEditor();
  setEdtConfigStatus('SOCKS5 已写入 EDT 配置；点击“保存完整配置”持久化，节点预览会使用该地址。');
});
document.querySelector('#edt-optimize-ips').addEventListener('click', async () => {
  const output = document.querySelector('#edt-optimize-result'); output.textContent = '正在从订阅 Worker 边缘位置测速…';
  try {
    const addresses = document.querySelector('#edt-normal-ips').value.split(/\r?\n/).map(line => line.trim()).filter(Boolean).slice(0, 20);
    const result = await apiRequest('/api/v1/edt/ip/optimize', { method: 'POST', body: JSON.stringify({ addresses, port: Number(document.querySelector('#edt-optimize-port').value) }) });
    output.textContent = result.results.map(item => item.success ? `${item.host}:${item.port}  ${item.loc}  ${item.responseTime} ms` : `${item.host}:${item.port}  失败：${item.error}`).join('\n') || '没有可用测速结果。';
    const reachable = result.results.filter(item => item.success);
    if (reachable.length) document.querySelector('#edt-normal-ips').value = reachable.map(item => `${item.host}:${item.port}#${item.loc} ${item.responseTime}ms`).join('\n');
  } catch (error) { output.textContent = error.message; }
});
async function refreshEdtLogs() {
  const output = document.querySelector('#edt-logs-result');
  output.textContent = '正在加载…';
  try {
    const { logs } = await apiRequest('/api/v1/edt/logs');
    output.textContent = logs.length ? logs.map(row => `${row.at || ''}  ${row.action || ''}${row.count == null ? '' : `  (${row.count})`}`).join('\n') : '暂无日志';
  } catch (error) { output.textContent = error.message; }
}
document.querySelector('#edt-refresh-logs').addEventListener('click', refreshEdtLogs);
document.querySelector('#edt-clear-logs').addEventListener('click', async () => {
  try { await apiRequest('/api/v1/edt/logs', { method: 'DELETE' }); await refreshEdtLogs(); }
  catch (error) { setEdtConfigStatus(error.message, true); }
});
document.querySelector('#edt-generate-snippet').addEventListener('click', async () => {
  const uuid = document.querySelector('#uuid').value.trim() || String(edtAdminConfig.UUID || '').split(',')[0].trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) {
    setEdtConfigStatus('Snippet.js 要求 UUID v4，请先在“连接与节点”填写 UUID。', true); return;
  }
  try {
    const response = await fetch(new URL('./snippet-template.js', location.href), { cache: 'no-store' });
    if (!response.ok) throw new Error('Snippet 模板读取失败。');
    const template = await response.text();
    if (!template.includes('__AM_UUID__')) throw new Error('Snippet 模板版本无效。');
    document.querySelector('#edt-snippet-output').value = template.replace('__AM_UUID__', JSON.stringify(uuid));
    document.querySelector('#edt-copy-snippet').disabled = false;
    document.querySelector('#edt-download-snippet').disabled = false;
    setEdtConfigStatus('专属 Snippet.js 已在浏览器生成。');
  } catch (error) { setEdtConfigStatus(error.message, true); }
});
document.querySelector('#edt-copy-snippet').addEventListener('click', event => copyText(document.querySelector('#edt-snippet-output').value, event.currentTarget));
document.querySelector('#edt-download-snippet').addEventListener('click', () => download('am-cf-tunnel-snippet.js', document.querySelector('#edt-snippet-output').value, 'text/javascript;charset=utf-8'));
document.querySelector('[data-view="edt-admin"]').addEventListener('click', () => {
  void loadEdtIpList('normal', '#edt-normal-ips');
  void loadEdtIpList('proxy', '#edt-proxy-ips');
  void refreshEdtLogs();
  document.querySelector('#edt-refresh-network').click();
});
