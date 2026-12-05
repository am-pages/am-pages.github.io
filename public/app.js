const defaults = {
  worker: '', host: '', name: 'AM Tunnel', uuid: '', protocol: 'vless',
  path: '/?ed=2560', port: 443, nodes: '', tls: true, fingerprint: 'chrome',
  converterUrl: '', converterTarget: 'clash', converterConfig: '',
  echEnabled: false, echQueryName: '', echConfig: ''
};

const form = document.querySelector('#config-form');
const fields = Object.fromEntries(['worker', 'host', 'name', 'uuid', 'protocol', 'path', 'port', 'nodes', 'tls', 'fingerprint', 'converter-url', 'converter-target', 'converter-config', 'ech-enabled', 'ech-query-name', 'ech-config'].map(id => [id, document.getElementById(id)]));
const results = document.querySelector('#results');
const outputGrid = document.querySelector('#output-grid');
const message = document.querySelector('#form-message');
let generated = null;
let conversionUrl = '';

const importedNodes = sessionStorage.getItem('amTunnelImportedNodes');
if (importedNodes) {
  fields.nodes.value = importedNodes;
  sessionStorage.removeItem('amTunnelImportedNodes');
}

function readConfig() {
  return {
    worker: fields.worker.value.trim(), host: fields.host.value.trim(), name: fields.name.value.trim() || defaults.name,
    uuid: fields.uuid.value.trim(),
    protocol: fields.protocol.value, path: fields.path.value.trim(),
    port: Number(fields.port.value), nodes: fields.nodes.value,
    tls: fields.tls.checked, fingerprint: fields.fingerprint.value,
    echEnabled: fields['ech-enabled'].checked,
    echQueryName: fields['ech-query-name'].value.trim(), echConfig: fields['ech-config'].value.trim(),
    converterUrl: fields['converter-url'].value.trim(),
    converterTarget: fields['converter-target'].value,
    converterConfig: fields['converter-config'].value.trim()
  };
}

function applyConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    const id = ({ converterUrl: 'converter-url', converterTarget: 'converter-target', converterConfig: 'converter-config', echEnabled: 'ech-enabled', echQueryName: 'ech-query-name', echConfig: 'ech-config' })[key] || key;
    if (!(id in fields) || value === undefined || value === null) continue;
    if (id === 'tls' || id === 'ech-enabled') fields[id].checked = Boolean(value);
    else fields[id].value = String(value);
  }
  message.textContent = '已导入配置，请检查参数后生成。';
}

function parseNodes(text, defaultPort) {
  const rows = text.split(/\r?\n/).map(line => line.trim()).filter(line => line && !line.startsWith('#'));
  if (!rows.length) throw new Error('请至少填写一个节点地址。');
  return rows.map((row, index) => {
    const hashAt = row.indexOf('#');
    const addressPort = (hashAt < 0 ? row : row.slice(0, hashAt)).trim();
    const label = (hashAt < 0 ? '' : row.slice(hashAt + 1)).trim();
    const match = addressPort.match(/^(\[[^\]]+\]|[^:\s]+)(?::(\d+))?$/);
    if (!match) throw new Error(`第 ${index + 1} 行地址格式无效：${row}`);
    const server = match[1].replace(/^\[|\]$/g, '');
    const port = Number(match[2] || defaultPort);
    if (!server || !Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`第 ${index + 1} 行端口无效。`);
    const name = label || `${fields.name.value.trim() || defaults.name} ${index + 1}`;
    return { server, port, name };
  });
}

function quoteYaml(value) { return JSON.stringify(String(value)); }

function echConfigBase64(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (!text.includes('-----BEGIN ECH CONFIGS-----')) return text.replace(/\s+/g, '');
  return text.replace(/-----BEGIN ECH CONFIGS-----|-----END ECH CONFIGS-----/g, '').replace(/\s+/g, '');
}

function echConfigPemLines(value) {
  const text = String(value || '').trim();
  if (!text) return [];
  if (text.includes('-----BEGIN ECH CONFIGS-----')) return text.split(/\r?\n/).filter(Boolean);
  return ['-----BEGIN ECH CONFIGS-----', echConfigBase64(text), '-----END ECH CONFIGS-----'];
}

function tunnelPath(path, protocol, host) {
  const url = new URL(path, 'https://tunnel.invalid');
  if (/\.(workers|pages)\.dev$/i.test(host) && !url.pathname.startsWith(`/${host}/`)) {
    url.pathname = `/${host}${url.pathname}`;
  }
  url.searchParams.set('PROT_TYPE', protocol);
  return `${url.pathname}${url.search}${url.hash}`;
}

function buildLinks(config, host, nodes) {
  return nodes.map(node => {
    const query = new URLSearchParams();
    if (config.protocol === 'vless') query.set('encryption', 'none');
    query.set('security', config.tls ? 'tls' : 'none');
    query.set('type', 'ws');
    query.set('host', host);
    query.set('path', config.path);
    if (config.tls) {
      query.set('sni', host);
      query.set('fp', config.fingerprint);
    }
    const endpoint = node.server.includes(':') ? `[${node.server}]` : node.server;
    return `${config.protocol}://${encodeURIComponent(config.uuid)}@${endpoint}:${node.port}?${query.toString()}#${encodeURIComponent(node.name)}`;
  }).join('\n');
}

function buildClash(config, host, nodes) {
  const proxies = nodes.map((node, index) => {
    const values = [
      `  - name: ${quoteYaml(node.name)}`, `    type: ${config.protocol}`,
      `    server: ${quoteYaml(node.server)}`, `    port: ${node.port}`,
      `    ${config.protocol === 'vless' ? 'uuid' : 'password'}: ${quoteYaml(config.uuid)}`
    ];
    if (config.protocol === 'vless') values.push('    udp: false', '    encryption: "none"');
    values.push(`    tls: ${config.tls}`);
    if (config.tls) values.push(`    servername: ${quoteYaml(host)}`, `    client-fingerprint: ${config.fingerprint}`, '    skip-cert-verify: false');
    values.push('    network: ws', '    ws-opts:', `      path: ${quoteYaml(config.path)}`, '      headers:', `        Host: ${quoteYaml(host)}`);
    if (config.echEnabled && config.tls) {
      values.push('    ech-opts:', '      enable: true');
      const echBase64 = echConfigBase64(config.echConfig);
      if (echBase64) values.push(`      config: ${quoteYaml(echBase64)}`);
      values.push(`      query-server-name: ${quoteYaml(config.echQueryName || host)}`);
    }
    return values.join('\n');
  });
  const names = nodes.map(node => `      - ${quoteYaml(node.name)}`).join('\n');
  return `# Generated in your browser for am-cf-tunnel\nproxies:\n${proxies.join('\n')}\nproxy-groups:\n  - name: AM Tunnel\n    type: select\n    proxies:\n${names}\nrules:\n  - MATCH,AM Tunnel\n`;
}

function buildSingbox(config, host, nodes) {
  const outbounds = nodes.map(node => {
    const outbound = {
      type: config.protocol, tag: node.name, server: node.server, server_port: node.port,
      [config.protocol === 'vless' ? 'uuid' : 'password']: config.uuid,
      ...(config.protocol === 'vless' ? { packet_encoding: 'xudp' } : {}),
      tls: config.tls ? {
        enabled: true, server_name: host, utls: { enabled: true, fingerprint: config.fingerprint },
        ...(config.echEnabled ? { ech: {
          enabled: true,
          ...(config.echQueryName ? { query_server_name: config.echQueryName } : {}),
          ...(config.echConfig ? { config: echConfigPemLines(config.echConfig) } : {})
        } } : {})
      } : { enabled: false },
      transport: { type: 'ws', path: config.path, headers: { Host: host } }
    };
    return outbound;
  });
  outbounds.push({ type: 'direct', tag: 'direct' });
  return JSON.stringify({ log: { level: 'info' }, outbounds, route: { final: nodes[0].name } }, null, 2);
}

function base64Utf8(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function renderOutputs() {
  if (!generated) return;
  const outputs = [
    { id: 'links', title: '节点链接', hint: '分享链接 · 每行一个节点', extension: 'txt', value: buildLinks(generated.config, generated.host, generated.nodes) },
    { id: 'base64', title: 'Base64 订阅', hint: '适用于支持 Base64 订阅的客户端', extension: 'txt', value: base64Utf8(buildLinks(generated.config, generated.host, generated.nodes)) },
    { id: 'clash', title: 'Clash / Mihomo', hint: 'YAML 配置文件', extension: 'yaml', value: buildClash(generated.config, generated.host, generated.nodes) },
    { id: 'singbox', title: 'Sing-box', hint: 'JSON 配置文件', extension: 'json', value: buildSingbox(generated.config, generated.host, generated.nodes) },
    { id: 'details', title: '详细配置信息', hint: '节点参数摘要 JSON', extension: 'json', value: JSON.stringify({ worker: generated.config.worker, host: generated.host, protocol: generated.config.protocol, tls: generated.config.tls, fingerprint: generated.config.fingerprint, path: generated.config.path, ech: { enabled: generated.config.echEnabled, queryServerName: generated.config.echQueryName || generated.host, configProvided: Boolean(generated.config.echConfig) }, nodes: generated.nodes }, null, 2) }
  ];
  outputGrid.replaceChildren();
  for (const item of outputs) {
    const card = document.createElement('article');
    card.className = 'output-card';
    const heading = document.createElement('div');
    heading.className = 'output-card-heading';
    const title = document.createElement('div');
    title.innerHTML = `<b>${item.title}</b><small>${item.hint}</small>`;
    const actions = document.createElement('div');
    actions.className = 'output-actions';
    const copy = document.createElement('button');
    copy.className = 'button button-quiet';
    copy.type = 'button';
    copy.textContent = '复制';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.value);
        copy.textContent = '已复制';
        setTimeout(() => { copy.textContent = '复制'; }, 1400);
      } catch { message.textContent = '复制失败，请选中内容后手动复制。'; }
    });
    const download = document.createElement('button');
    download.className = 'button button-quiet';
    download.type = 'button';
    download.textContent = '下载';
    download.addEventListener('click', () => downloadText(`am-tunnel-${item.id}.${item.extension}`, item.value, item.id === 'singbox' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8'));
    actions.append(copy, download);
    heading.append(title, actions);
    const content = document.createElement('pre');
    content.textContent = item.value;
    content.tabIndex = 0;
    card.append(heading, content);
    outputGrid.append(card);
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    const config = readConfig();
    const workerUrl = new URL(config.worker);
    if (!['http:', 'https:'].includes(workerUrl.protocol) || workerUrl.username || workerUrl.password) throw new Error('Worker 域名请填写有效的 http(s) 地址。');
    if (workerUrl.pathname !== '/' || workerUrl.search || workerUrl.hash) throw new Error('Worker 域名只填写域名来源，不要附加路径或查询参数。');
    if (!config.uuid) throw new Error('请填写 UUID。');
    if (config.echEnabled && !config.tls) throw new Error('启用 ECH 时必须同时启用 TLS。');
    const host = config.host || workerUrl.hostname;
    if (/\s|[/?#@]/.test(host)) throw new Error('HOST / SNI 请填写域名或 IP，不要包含协议、路径或端口。');
    if (!config.path.startsWith('/')) throw new Error('WebSocket 路径必须以 / 开头。');
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('端口必须在 1 到 65535 之间。');
    config.path = tunnelPath(config.path, config.protocol, host);
    generated = { config, host, nodes: parseNodes(config.nodes, config.port) };
    document.querySelector('#node-count').textContent = `${generated.nodes.length} NODES`;
    results.hidden = false;
    renderOutputs();
    message.textContent = '已在本地生成配置。';
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});

form.addEventListener('input', () => message.classList.remove('error'));
form.addEventListener('change', () => message.classList.remove('error'));

function apiBase() {
  const value = document.querySelector('#api-url').value.trim();
  if (!value) throw new Error('请填写配套 Worker API 地址。');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('管理 API 必须是有效的 HTTPS 地址。');
  return url.href.replace(/\/$/, '');
}

async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = document.querySelector('#api-token').value.trim();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (options.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(`${apiBase()}${path}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `API 返回 HTTP ${response.status}`);
  return data;
}

const toolOutput = document.querySelector('#tool-output');
document.querySelector('#network-button').addEventListener('click', async () => {
  toolOutput.textContent = '正在查询当前网络…';
  try {
    const data = await apiRequest('/api/network');
    toolOutput.textContent = `出口 IP：${data.ip || '未知'} · 地区：${[data.country, data.region, data.city].filter(Boolean).join(' / ') || '未知'} · Cloudflare 节点：${data.colo || '未知'} · ASN：${data.asn || '未知'}`;
  } catch (error) { toolOutput.textContent = error.message; }
});

document.querySelector('#usage-button').addEventListener('click', async () => {
  toolOutput.textContent = '正在查询 Cloudflare Analytics…';
  try {
    const days = Number(document.querySelector('#usage-days').value);
    const data = await apiRequest(`/api/usage?days=${days}`);
    const pageUsage = data.pages.requests === null ? `Pages Functions：不可用（${data.pages.note}）` : `Pages Functions：${data.pages.requests.toLocaleString()} 次`;
    toolOutput.textContent = `近 ${data.periodDays} 天 · Worker ${data.worker.name} 请求 ${data.worker.requests.toLocaleString()} 次，错误 ${data.worker.errors.toLocaleString()} 次，子请求 ${data.worker.subrequests.toLocaleString()} 次 · ${pageUsage}`;
  } catch (error) { toolOutput.textContent = error.message; }
});

function decodeSubscription(content) {
  const plain = content.trim();
  if (/^(vless|trojan|ss):\/\//im.test(plain)) return plain;
  try {
    const normalized = plain.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(normalized);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch { return plain; }
}

document.querySelector('#fetch-subscriptions').addEventListener('click', async event => {
  const button = event.currentTarget;
  const urls = document.querySelector('#subscription-urls').value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
  if (!urls.length) { toolOutput.textContent = '请先填写至少一个订阅/API 地址。'; return; }
  button.disabled = true;
  toolOutput.textContent = '正在从订阅源获取节点…';
  try {
    const data = await apiRequest('/api/subscriptions/fetch', { method: 'POST', body: JSON.stringify({ urls }) });
    const nodes = [];
    const errors = [];
    for (const result of data.results) {
      if (!result.ok) { errors.push(`${result.url}: ${result.error}`); continue; }
      const decoded = decodeSubscription(result.content);
      for (const line of decoded.split(/\r?\n/)) {
        if (!/^(vless|trojan):\/\//i.test(line.trim())) continue;
        try {
          const link = new URL(line.trim());
          const rawHost = link.hostname.replace(/^\[|\]$/g, '');
          const host = rawHost.includes(':') ? `[${rawHost}]` : rawHost;
          const name = decodeURIComponent(link.hash.slice(1)) || `${link.protocol.slice(0, -1)} ${nodes.length + 1}`;
          nodes.push(`${host}:${link.port || 443}#${name}`);
        } catch { /* Ignore non-node lines in provider output. */ }
      }
    }
    if (!nodes.length) throw new Error(errors.join('；') || '订阅源中没有可识别的 VLESS/Trojan 节点。');
    const existing = fields.nodes.value.split(/\r?\n/).map(value => value.trim()).filter(Boolean);
    fields.nodes.value = [...new Set([...existing, ...nodes])].join('\n');
    toolOutput.textContent = `已汇入 ${nodes.length} 个节点地址；${errors.length ? `有 ${errors.length} 个订阅源失败。` : '所有订阅源均已处理。'}生成时仍使用当前表单中的 am-cf-tunnel 协议参数。`;
  } catch (error) { toolOutput.textContent = error.message; }
  finally { button.disabled = false; }
});

function downloadText(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.querySelector('#export-button').addEventListener('click', () => {
  downloadText('am-tunnel-config.json', `${JSON.stringify(readConfig(), null, 2)}\n`, 'application/json;charset=utf-8');
});

document.querySelector('#reset-button').addEventListener('click', () => {
  applyConfig(defaults);
  generated = null;
  results.hidden = true;
  message.textContent = '已恢复初始设置。';
});

const importFile = document.querySelector('#import-file');
document.querySelector('#import-button').addEventListener('click', () => importFile.click());
importFile.addEventListener('change', async () => {
  const [file] = importFile.files || [];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('JSON 根节点必须是对象。');
    const config = data.config && typeof data.config === 'object' ? data.config : data;
    applyConfig(config);
    if (generated) results.hidden = true;
  } catch (error) {
    message.textContent = `导入失败：${error.message}`;
    message.classList.add('error');
  } finally { importFile.value = ''; }
});

document.querySelector('#prepare-conversion').addEventListener('click', () => {
  try {
    if (!generated) throw new Error('请先生成节点配置。');
    const backend = new URL(fields['converter-url'].value.trim());
    if (!['http:', 'https:'].includes(backend.protocol) || backend.username || backend.password) throw new Error('请填写有效的 http(s) 转换接口地址。');
    const customConfig = fields['converter-config'].value.trim();
    if (customConfig) {
      const profile = new URL(customConfig);
      if (!['http:', 'https:'].includes(profile.protocol)) throw new Error('规则配置地址必须使用 http 或 https。');
      backend.searchParams.set('config', profile.href);
    }
    backend.searchParams.set('target', fields['converter-target'].value);
    backend.searchParams.set('url', buildLinks(generated.config, generated.host, generated.nodes));
    conversionUrl = backend.href;
    document.querySelector('#converter-preview').value = conversionUrl;
    document.querySelector('#converter-preview-wrap').hidden = false;
    document.querySelector('#open-converter').disabled = false;
    message.textContent = '转换地址已准备；尚未向外部服务发送请求。';
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});

document.querySelector('#open-converter').addEventListener('click', () => {
  if (!conversionUrl) return;
  const destination = new URL(conversionUrl).origin;
  const accepted = window.confirm(`即将访问外部转换服务：\n${destination}\n\n当前节点链接（包含 UUID）会通过 URL 参数发送给该服务，并可能出现在服务端日志或浏览器历史中。继续打开吗？`);
  if (!accepted) return;
  const link = Object.assign(document.createElement('a'), { href: conversionUrl, target: '_blank', rel: 'noopener noreferrer' });
  document.body.append(link);
  link.click();
  link.remove();
  message.textContent = '已发送打开请求；转换服务会接收节点链接。';
});

document.querySelector('#copy-converter').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(conversionUrl);
    button.textContent = '已复制';
    setTimeout(() => { button.textContent = '复制转换地址'; }, 1400);
  } catch { message.textContent = '复制失败，请选中预览地址后手动复制。'; }
});
