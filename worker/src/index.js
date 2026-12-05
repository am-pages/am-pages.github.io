const MAX_BODY = 16_384;
const MAX_SUBSCRIPTION_BYTES = 512_000;
const MAX_SUBSCRIPTIONS = 5;

function json(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...cors, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

function corsHeaders(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = (env.APP_ORIGIN || "").split(",").map(x => x.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    return {
      "access-control-allow-origin": origin,
      "access-control-allow-methods": "GET, POST, PUT, OPTIONS",
      "access-control-allow-headers": "authorization, content-type",
      "access-control-max-age": "86400",
      "vary": "Origin"
    };
  }
  return { vary: "Origin" };
}

function authorized(request, env) {
  const secret = env.ADMIN_TOKEN;
  if (!secret) return false;
  const header = request.headers.get("Authorization") || "";
  return header.startsWith("Bearer ") && header.slice(7) === secret;
}

async function readJson(request) {
  const length = Number(request.headers.get("Content-Length") || 0);
  if (length > MAX_BODY) throw new Error("请求内容过大");
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY) throw new Error("请求内容过大");
  return JSON.parse(text);
}

function safeSubscriptionUrl(raw, allowedHosts) {
  let url;
  try { url = new URL(raw); } catch { throw new Error(`无效的订阅地址：${raw}`); }
  if (url.protocol !== "https:" || url.username || url.password || url.port) throw new Error("订阅地址必须是标准 HTTPS 地址");
  const host = url.hostname.toLowerCase();
  if (!allowedHosts.some(allowed => host === allowed || host.endsWith(`.${allowed}`))) {
    throw new Error(`订阅域名未加入后端白名单：${host}`);
  }
  return url;
}

async function fetchSubscriptions(request, env, cors) {
  if (!authorized(request, env)) return json({ error: "未授权：请设置并提供管理令牌" }, 401, cors);
  const body = await readJson(request);
  if (!Array.isArray(body.urls) || body.urls.length < 1 || body.urls.length > MAX_SUBSCRIPTIONS) {
    return json({ error: `一次最多抓取 ${MAX_SUBSCRIPTIONS} 个订阅地址` }, 400, cors);
  }
  const allowedHosts = (env.SUBSCRIPTION_HOSTS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean);
  if (!allowedHosts.length) return json({ error: "后端尚未配置 SUBSCRIPTION_HOSTS 白名单" }, 503, cors);

  const results = await Promise.all(body.urls.map(async raw => {
    try {
      const url = safeSubscriptionUrl(String(raw), allowedHosts);
      const response = await fetch(url, {
        headers: { "accept": "text/plain, application/octet-stream;q=0.9, */*;q=0.1" },
        redirect: "manual",
        signal: AbortSignal.timeout(8000)
      });
      if (response.status >= 300 && response.status < 400) throw new Error("订阅地址不允许重定向");
      if (!response.ok) throw new Error(`上游返回 HTTP ${response.status}`);
      const length = Number(response.headers.get("Content-Length") || 0);
      if (length > MAX_SUBSCRIPTION_BYTES) throw new Error("订阅内容超过 500 KB 限制");
      const text = await response.text();
      if (new TextEncoder().encode(text).byteLength > MAX_SUBSCRIPTION_BYTES) throw new Error("订阅内容超过 500 KB 限制");
      return { url: url.href, ok: true, content: text };
    } catch (error) {
      return { url: String(raw), ok: false, error: error.message };
    }
  }));
  return json({ results }, 200, cors);
}

async function usage(request, env, cors) {
  if (!authorized(request, env)) return json({ error: "未授权：请设置并提供管理令牌" }, 401, cors);
  if (!env.CF_API_TOKEN || !env.CF_ACCOUNT_ID || !env.CF_WORKER_NAME) {
    return json({ error: "请配置 CF_API_TOKEN、CF_ACCOUNT_ID 和 CF_WORKER_NAME Secrets/变量" }, 503, cors);
  }
  const days = Math.min(30, Math.max(1, Number(new URL(request.url).searchParams.get("days") || 1)));
  const end = new Date();
  const start = new Date(end.getTime() - days * 86_400_000);
  const iso = value => value.toISOString();
  const accountTag = JSON.stringify(env.CF_ACCOUNT_ID);
  const workerName = JSON.stringify(env.CF_WORKER_NAME);
  const graph = `query WorkerUsage {
    viewer { accounts(filter: { accountTag: ${accountTag} }) {
      workersInvocationsAdaptive(limit: 1000, filter: { scriptName: ${workerName}, datetime_geq: "${iso(start)}", datetime_leq: "${iso(end)}" }) {
        sum { requests errors subrequests }
        dimensions { datetime }
      }
    } }
  }`;
  const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" },
    body: JSON.stringify({ query: graph }),
    signal: AbortSignal.timeout(10000)
  });
  const payload = await response.json();
  if (!response.ok || payload.errors?.length) {
    return json({ error: payload.errors?.map(item => item.message).join("; ") || `Cloudflare API 返回 HTTP ${response.status}` }, 502, cors);
  }
  const rows = payload.data?.viewer?.accounts?.[0]?.workersInvocationsAdaptive || [];
  const total = rows.reduce((out, row) => {
    out.requests += row.sum?.requests || 0;
    out.errors += row.sum?.errors || 0;
    out.subrequests += row.sum?.subrequests || 0;
    return out;
  }, { requests: 0, errors: 0, subrequests: 0 });
  const pagesQuery = `query PagesUsage {
    viewer { accounts(filter: { accountTag: ${accountTag} }) {
      pagesFunctionsInvocationsAdaptiveGroups(limit: 1000, filter: { datetime_geq: "${iso(start)}", datetime_leq: "${iso(end)}" }) { count }
    } }
  }`;
  let pages = { requests: null, note: "Pages Functions 数据集在部分账户/区域不可用" };
  try {
    const pagesResponse = await fetch("https://api.cloudflare.com/client/v4/graphql", {
      method: "POST",
      headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" },
      body: JSON.stringify({ query: pagesQuery }),
      signal: AbortSignal.timeout(10000)
    });
    const pagesPayload = await pagesResponse.json();
    if (pagesResponse.ok && !pagesPayload.errors?.length) {
      const groups = pagesPayload.data?.viewer?.accounts?.[0]?.pagesFunctionsInvocationsAdaptiveGroups || [];
      pages = { requests: groups.reduce((sum, row) => sum + (row.count || 0), 0), note: "当前统计该账户所有 Pages Functions" };
    } else {
      pages.note = pagesPayload.errors?.map(item => item.message).join("; ") || `Cloudflare API 返回 HTTP ${pagesResponse.status}`;
    }
  } catch (error) { pages.note = error.message; }
  return json({ periodDays: days, from: iso(start), to: iso(end), worker: { name: env.CF_WORKER_NAME, ...total }, pages }, 200, cors);
}

function tunnelOrigin(env) {
  if (!env.TUNNEL_ORIGIN || !env.TUNNEL_ADMIN_ID) throw new Error("请配置 TUNNEL_ORIGIN 和 TUNNEL_ADMIN_ID，才能管理 am-cf-tunnel KV");
  const origin = new URL(env.TUNNEL_ORIGIN);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
    throw new Error("TUNNEL_ORIGIN 必须是有效的 HTTPS 来源地址");
  }
  if (!/^[a-zA-Z0-9-]{16,80}$/.test(env.TUNNEL_ADMIN_ID)) throw new Error("TUNNEL_ADMIN_ID 格式无效");
  return { origin: origin.origin, id: env.TUNNEL_ADMIN_ID };
}

async function tunnelConfig(request, env, cors) {
  if (!authorized(request, env)) return json({ error: "未授权：请重新登录" }, 401, cors);
  const { origin, id } = tunnelOrigin(env);
  const isWrite = request.method === "PUT";
  if (!isWrite && request.method !== "GET") return json({ error: "方法不允许" }, 405, cors);

  let init = { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000) };
  if (isWrite) {
    const body = await readJson(request);
    const fields = ["kv_id", "kv_pDomain", "kv_p64Domain"];
    if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some(key => !fields.includes(key))) {
      return json({ error: "只允许更新 kv_id、kv_pDomain、kv_p64Domain" }, 400, cors);
    }
    const kvId = String(body.kv_id || "").trim();
    if (kvId && !/^[0-9a-f-]{16,64}$/i.test(kvId)) return json({ error: "kv_id 格式无效" }, 400, cors);
    const currentResponse = await fetch(`${origin}/${encodeURIComponent(id)}/get`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(8000) });
    if (!currentResponse.ok) return json({ error: `无法读取当前 am-cf-tunnel KV（HTTP ${currentResponse.status}）` }, 502, cors);
    const current = await currentResponse.json();
    if (kvId !== String(current.kv_id || "")) return json({ error: "不能在此控制台轮换登录 UUID：修改 UUID 会改变 am-cf-tunnel 管理路由。请先通过原 Worker 管理方式完成轮换，再同步更新 TUNNEL_ADMIN_ID Secret。" }, 409, cors);
    const normalizeDomains = value => {
      const items = Array.isArray(value) ? value : String(value || "").split(/[\s,]+/);
      const result = [...new Set(items.map(item => String(item).trim().toLowerCase()).filter(Boolean))];
      if (result.length > 100 || result.some(host => host.length > 253 || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))) {
        throw new Error("订阅域名格式无效或数量超过 100 个");
      }
      return result;
    };
    let kv_pDomain;
    let kv_p64Domain;
    try {
      kv_pDomain = normalizeDomains(body.kv_pDomain);
      kv_p64Domain = normalizeDomains(body.kv_p64Domain);
    } catch (error) { return json({ error: error.message }, 400, cors); }
    init = {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(8000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kv_id: kvId, kv_pDomain: kv_pDomain.join("\n"), kv_p64Domain: kv_p64Domain.join("\n") })
    };
  }

  const response = await fetch(`${origin}/${encodeURIComponent(id)}/${isWrite ? "set" : "get"}`, init);
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    return json({ error: `am-cf-tunnel 返回 HTTP ${response.status}${detail ? `：${detail}` : ""}` }, 502, cors);
  }
  if (isWrite) {
    const detail = await response.text();
    if (!/保存成功/i.test(detail)) return json({ error: detail || "am-cf-tunnel 未确认保存结果" }, 502, cors);
    const saved = JSON.parse(init.body);
    await recordAudit(env, "tunnel.kv.update", `Updated subscription domain lists (${saved.kv_pDomain.split("\n").filter(Boolean).length} + ${saved.kv_p64Domain.split("\n").filter(Boolean).length})`);
    return json({ kv_id: saved.kv_id, kv_pDomain: saved.kv_pDomain ? saved.kv_pDomain.split("\n") : [], kv_p64Domain: saved.kv_p64Domain ? saved.kv_p64Domain.split("\n") : [] }, 200, cors);
  }
  const data = await response.json();
  if (!data || typeof data !== "object" || Array.isArray(data)) return json({ error: "am-cf-tunnel 返回了无效的 KV 配置" }, 502, cors);
  return json({ kv_id: data.kv_id || "", kv_pDomain: Array.isArray(data.kv_pDomain) ? data.kv_pDomain : [], kv_p64Domain: Array.isArray(data.kv_p64Domain) ? data.kv_p64Domain : [] }, 200, cors);
}

async function recordAudit(env, action, summary) {
  if (!env.ADMIN_AUDIT) return;
  const createdAt = new Date().toISOString();
  try {
    await env.ADMIN_AUDIT.put(`admin-audit:${Date.now()}:${crypto.randomUUID()}`, JSON.stringify({ createdAt, action, summary }), { expirationTtl: 60 * 60 * 24 * 90 });
  } catch (error) { console.error("Failed to write admin audit event", error); }
}

async function auditLog(request, env, cors) {
  if (!authorized(request, env)) return json({ error: "未授权：请重新登录" }, 401, cors);
  if (!env.ADMIN_AUDIT) return json({ error: "尚未绑定 ADMIN_AUDIT KV；请按 README 配置审计日志存储" }, 503, cors);
  const limit = Math.min(100, Math.max(1, Number(new URL(request.url).searchParams.get("limit") || 50)));
  let cursor;
  const keys = [];
  for (let page = 0; page < 10; page++) {
    const result = await env.ADMIN_AUDIT.list({ prefix: "admin-audit:", limit: 1000, ...(cursor ? { cursor } : {}) });
    keys.push(...result.keys);
    if (result.list_complete) break;
    cursor = result.cursor;
  }
  keys.sort((a, b) => b.name.localeCompare(a.name));
  const entries = await Promise.all(keys.slice(0, limit).map(async key => {
    try { return JSON.parse(await env.ADMIN_AUDIT.get(key.name)); } catch { return null; }
  }));
  return json({ entries: entries.filter(Boolean) }, 200, cors);
}

async function resolveHost(request, env, cors) {
  if (!authorized(request, env)) return json({ error: "未授权：请重新登录" }, 401, cors);
  const raw = new URL(request.url).searchParams.get("host") || "";
  if (/[\s/:?#@]/.test(raw)) return json({ error: "只接受域名，不要填写协议、路径、端口或查询参数" }, 400, cors);
  let host;
  try { host = new URL(`https://${raw}`).hostname.toLowerCase(); } catch { return json({ error: "请输入有效域名" }, 400, cors); }
  if (host.length > 253 || !/^(?=.{1,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)) {
    return json({ error: "只支持有效的公共域名，不接受 IP、URL 或端口" }, 400, cors);
  }
  const query = async type => {
    const started = Date.now();
    const endpoint = new URL("https://cloudflare-dns.com/dns-query");
    endpoint.searchParams.set("name", host);
    endpoint.searchParams.set("type", type);
    const response = await fetch(endpoint, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(`DNS ${type} 查询返回 HTTP ${response.status}`);
    const payload = await response.json();
    return { addresses: (payload.Answer || []).filter(item => item.type === (type === "A" ? 1 : 28)).map(item => item.data), elapsedMs: Date.now() - started, status: payload.Status };
  };
  try {
    const [a, aaaa] = await Promise.all([query("A"), query("AAAA")]);
    return json({ host, a, aaaa, checkedAt: new Date().toISOString() }, 200, cors);
  } catch (error) { return json({ error: error.message || "DNS 查询失败" }, 502, cors); }
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health" && request.method === "GET") return json({ ok: true, service: "am-tunnel-admin-api" }, 200, cors);
      if (url.pathname === "/api/session" && request.method === "GET") {
        if (!authorized(request, env)) return json({ error: "管理令牌无效" }, 401, cors);
        await recordAudit(env, "session.login", "Admin session authenticated");
        return json({ ok: true }, 200, cors);
      }
      if (url.pathname === "/api/network" && request.method === "GET") {
        const cf = request.cf || {};
        return json({ ip: request.headers.get("CF-Connecting-IP") || "", country: cf.country || "", region: cf.region || "", city: cf.city || "", colo: cf.colo || "", asn: cf.asn || null, checkedAt: new Date().toISOString() }, 200, cors);
      }
      if (url.pathname === "/api/subscriptions/fetch" && request.method === "POST") return await fetchSubscriptions(request, env, cors);
      if (url.pathname === "/api/usage" && request.method === "GET") return await usage(request, env, cors);
      if (url.pathname === "/api/tunnel/config") return await tunnelConfig(request, env, cors);
      if (url.pathname === "/api/audit" && request.method === "GET") return await auditLog(request, env, cors);
      if (url.pathname === "/api/diagnostics/dns" && request.method === "GET") return await resolveHost(request, env, cors);
      return json({ error: "Not found" }, 404, cors);
    } catch (error) {
      return json({ error: error.message || "请求失败" }, 400, cors);
    }
  }
};
