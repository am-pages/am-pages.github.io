const defaults = {
  worker: '', uuid: '', protocol: 'vless', path: '/?ed=2560', port: 443,
  nodes: '', tls: true, fingerprint: 'chrome'
};

const form = document.querySelector('#config-form');
const fields = Object.fromEntries(['worker', 'uuid', 'protocol', 'path', 'port', 'nodes', 'tls', 'fingerprint'].map(id => [id, document.getElementById(id)]));
const results = document.querySelector('#results');
const output = document.querySelector('#output');
const message = document.querySelector('#form-message');
let generated = null;
let activeFormat = 'links';

function readConfig() {
  return {
    worker: fields.worker.value.trim(), uuid: fields.uuid.value.trim(),
    protocol: fields.protocol.value, path: fields.path.value.trim(),
    port: Number(fields.port.value), nodes: fields.nodes.value,
    tls: fields.tls.checked, fingerprint: fields.fingerprint.value
  };
}

function applyConfig(config) {
  for (const [key, value] of Object.entries(config)) {
    if (!(key in fields) || value === undefined || value === null) continue;
    if (key === 'tls') fields.tls.checked = Boolean(value);
    else fields[key].value = String(value);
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
    const name = label || `AM Tunnel ${index + 1}`;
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

function renderFormat(format = activeFormat) {
  if (!generated) return;
  activeFormat = format;
  const renderers = { links: buildLinks, clash: buildClash, singbox: buildSingbox };
  output.textContent = renderers[format](generated.config, generated.host, generated.nodes);
  const labels = { links: 'VLESS / Trojan 分享链接', clash: 'Clash / Mihomo YAML', singbox: 'Sing-box JSON' };
  document.querySelector('#output-label').textContent = labels[format];
  document.querySelectorAll('.tab').forEach(tab => {
    const selected = tab.dataset.format === format;
    tab.classList.toggle('active', selected);
    tab.setAttribute('aria-selected', String(selected));
  });
}

form.addEventListener('submit', event => {
  event.preventDefault();
  try {
    const config = readConfig();
    const workerUrl = new URL(config.worker);
    if (!['http:', 'https:'].includes(workerUrl.protocol) || workerUrl.username || workerUrl.password) throw new Error('Worker 域名请填写有效的 http(s) 地址。');
    if (workerUrl.pathname !== '/' || workerUrl.search || workerUrl.hash) throw new Error('Worker 域名只填写域名来源，不要附加路径或查询参数。');
    if (!config.uuid) throw new Error('请填写 UUID。');
    if (!config.path.startsWith('/')) throw new Error('WebSocket 路径必须以 / 开头。');
    if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) throw new Error('端口必须在 1 到 65535 之间。');
    config.path = tunnelPath(config.path, config.protocol, workerUrl.hostname);
    generated = { config, host: workerUrl.hostname, nodes: parseNodes(config.nodes, config.port) };
    document.querySelector('#node-count').textContent = `${generated.nodes.length} NODES`;
    results.hidden = false;
    renderFormat(activeFormat);
    message.textContent = '已在本地生成配置。';
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    message.textContent = error.message;
    message.classList.add('error');
  }
});

form.addEventListener('input', () => message.classList.remove('error'));
form.addEventListener('change', () => message.classList.remove('error'));
document.querySelectorAll('.tab').forEach(tab => tab.addEventListener('click', () => renderFormat(tab.dataset.format)));

document.querySelector('#copy-button').addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(output.textContent);
    button.textContent = '已复制';
    setTimeout(() => { button.textContent = '复制'; }, 1400);
  } catch { message.textContent = '复制失败，请选中内容后手动复制。'; }
});

function downloadText(name, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

document.querySelector('#download-button').addEventListener('click', () => {
  if (!generated) return;
  const extension = { links: 'txt', clash: 'yaml', singbox: 'json' }[activeFormat];
  downloadText(`am-tunnel-${activeFormat}.${extension}`, output.textContent, 'text/plain;charset=utf-8');
});

document.querySelector('#export-button').addEventListener('click', () => {
  downloadText('am-tunnel-config.json', `${JSON.stringify(readConfig(), null, 2)}\n`, 'application/json;charset=utf-8');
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
