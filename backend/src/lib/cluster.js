'use strict';

/**
 * Cluster status, as seen from this node.
 *
 * Sources: Patroni REST API (/cluster), etcd (/health and member list) and the
 * /healthz endpoint of every application instance. The expected topology comes
 * from NODE1_IP … NODE3_IP in .env (same rule as ha/haproxy-entrypoint.sh).
 *
 * The keepalived VIP lives on the host and is NOT checked here.
 */

const TIMEOUT_MS = 2500;
const MAX_LAG_BYTES = 1048576; // maximum_lag_on_failover in ha/patroni.yml.template

function expectedNodes(env) {
  const nodes = [];
  for (const i of [1, 2, 3]) {
    const ip = (env[`NODE${i}_IP`] || '').trim();
    if (ip && !nodes.some((n) => n.ip === ip)) {
      nodes.push({ ip, name: (env[`NODE${i}_NAME`] || '').trim() || null });
    }
  }
  if (!nodes.length) nodes.push({ ip: (env.NODE_IP || '').trim() || null, name: null });

  const localIp = (env.NODE_IP || '').trim();
  for (const n of nodes) {
    n.local = nodes.length === 1 || n.ip === localIp;
    if (n.local && !n.name) n.name = env.NODE_NAME || null;
  }
  return nodes;
}

async function getJson(url, options = {}) {
  try {
    const res = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await res.json().catch(() => null);
    return { ok: res.ok, body };
  } catch {
    return { ok: false, body: null };
  }
}

async function firstSuccess(urls) {
  for (const url of urls) {
    const r = await getJson(url);
    if (r.ok && r.body) return r.body;
  }
  return null;
}

// Pure decision logic: raw observations → status and list of problems
function evaluate({ nodes, patroni, etcdMembers, nodeIpMatches }) {
  const total = nodes.length;
  const mode = total > 1 ? 'cluster' : 'standalone';
  const problems = [];
  const add = (code, params = {}) => problems.push({ code, ...params });
  const members = patroni?.members || [];
  const isLeader = (m) => m.role === 'leader' || m.role === 'standby_leader';

  const rows = nodes.map((n) => {
    const m = members.find((x) => (n.ip && x.host === n.ip) || (n.name && x.name === n.name))
      || (total === 1 && members.length === 1 ? members[0] : null);
    return {
      name: n.name || m?.name || n.ip || '?',
      ip: n.ip,
      local: n.local,
      app: n.app,
      etcd: n.etcd,
      db: m ? { role: m.role, state: m.state, lag: m.lag ?? null } : null,
    };
  });

  const leader = members.find((m) => isLeader(m) && m.state === 'running') || null;
  const etcdHealthy = rows.filter((r) => r.etcd).length;
  const quorum = Math.floor(total / 2) + 1;

  if (mode === 'cluster' && !nodeIpMatches) add('node_ip_mismatch');
  if (!patroni) add('patroni_unreachable');
  else if (!leader) add('no_leader');
  if (etcdHealthy < quorum) add('etcd_no_quorum', { healthy: etcdHealthy, total });
  if (etcdMembers !== null && etcdMembers !== total) {
    add('etcd_member_count', { found: etcdMembers, expected: total });
  }
  if (patroni?.pause) add('paused');
  if (total === 2) add('no_fault_tolerance');

  let dbUp = 0;
  for (const r of rows) {
    if (!r.etcd) add('etcd_down', { node: r.name });
    if (!r.app) add('app_down', { node: r.name });
    if (!patroni) continue;
    if (!r.db) {
      add('db_missing', { node: r.name });
    } else if (!['running', 'streaming'].includes(r.db.state)) {
      add('db_state', { node: r.name, state: r.db.state || '?' });
    } else if (!isLeader(r.db) && (r.db.lag === 'unknown' || r.db.lag > MAX_LAG_BYTES)) {
      add('db_lag', { node: r.name, lag: r.db.lag });
    } else {
      dbUp += 1;
    }
  }

  // "down": the service cannot accept writes; "unknown": Patroni cannot be asked
  let status = problems.length ? 'degraded' : 'operational';
  if (!patroni) status = 'unknown';
  if ((patroni && !leader) || etcdHealthy < quorum) status = 'down';

  return {
    mode,
    status,
    checks: {
      leader: leader?.name || null,
      etcd: { healthy: etcdHealthy, total, quorum },
      app: { up: rows.filter((r) => r.app).length, total },
      db: { up: dbUp, total },
    },
    nodes: rows,
    problems,
  };
}

async function getClusterStatus(env = process.env, local = {}) {
  const port = env.PORT || '3000';
  const localUrls = {
    app: `http://127.0.0.1:${port}`,
    etcd: 'http://etcd:2379',      // docker compose service names
    patroni: 'http://patroni:8008',
    ...local,
  };
  const nodes = expectedNodes(env);

  const [patroni, memberList] = await Promise.all([
    firstSuccess([
      `${localUrls.patroni}/cluster`,
      ...nodes.filter((n) => !n.local && n.ip).map((n) => `http://${n.ip}:8008/cluster`),
    ]),
    getJson(`${localUrls.etcd}/v3/cluster/member/list`, { method: 'POST', body: '{}' }),
    ...nodes.map(async (n) => {
      const app = n.local ? localUrls.app : `http://${n.ip}:3000`;
      const etcd = n.local ? localUrls.etcd : `http://${n.ip}:2379`;
      const [a, e] = await Promise.all([getJson(`${app}/healthz`), getJson(`${etcd}/health`)]);
      n.app = a.ok;
      n.etcd = e.ok && String(e.body?.health) === 'true';
    }),
  ]);

  return {
    ...evaluate({
      nodes,
      patroni: Array.isArray(patroni?.members) ? patroni : null,
      etcdMembers: memberList.ok && Array.isArray(memberList.body?.members)
        ? memberList.body.members.length : null,
      nodeIpMatches: nodes.some((n) => n.local),
    }),
    checkedAt: new Date().toISOString(),
  };
}

module.exports = { getClusterStatus, evaluate, expectedNodes };
