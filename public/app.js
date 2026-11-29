const defaults = {
  worker: '', host: '', name: 'AM Tunnel', uuid: '', protocol: 'vless',
  path: '/?ed=2560', port: 443, nodes: '', tls: true, fingerprint: 'chrome',
  converterUrl: '', converterTarget: 'clash', converterConfig: ''
};

const form = document.querySelector('#config-form');
const fields = Object.fromEntries(['worker', 'host', 'name', 'uuid', 'protocol', 'path', 'port', 'nodes', 'tls', 'fingerprint', 'converter-url', 'converter-target', 'converter-config'].map(id => [id, document.getElementById(id)]));
const results = document.querySelector('#results');
const outputGrid = document.querySelector('#output-grid');
const message = document.querySelector('#form-message');
let generated = null;
let conversionUrl = '';

function readConfig() {
  return {
    worker: fields.worker.value.trim(), host: fields.host.value.trim(), name: fields.name.value.trim() || defaults.name,
    uuid: fields.uuid.value.trim(),
    protocol: fields.protocol.value, path: fields.path.value.trim(),
    port: Number(fields.port.value), nodes: fields.nodes.value,
    tls: fields.tls.checked, fingerprint: fields.fingerprint.value,
    converterUrl: fields['converter-url'].value.trim(),
    converterTarget: fields['converter-target'].value,
    converterConfig: fields['converter-config'].value.trim()
  };
}

function applyConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    const id = ({ converterUrl: 'converter-url', converterTarget: 'converter-target', converterConfig: 'converter-config' })[key] || key;
    if (!(id in fields) || value === undefined || value === null) continue;
    if (id === 'tls') fields.tls.checked = Boolean(value);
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
      tls: config.tls ? { enabled: true, server_name: host, utls: { enabled: true, fingerprint: config.fingerprint } } : { enabled: false },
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
    { id: 'singbox', title: 'Sing-box', hint: 'JSON 配置文件', extension: 'json', value: buildSingbox(generated.config, generated.host, generated.nodes) }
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
