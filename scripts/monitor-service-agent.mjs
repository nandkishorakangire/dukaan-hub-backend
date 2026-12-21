#!/usr/bin/env node
/**
 * Minimal remote service-control agent for DukaanHub Monitor.
 * Contract: POST /v1/agent/services/action
 * Auth: Authorization: Bearer <MONITOR_AGENT_TOKEN>
 */
import http from 'node:http';
import { spawn } from 'node:child_process';

const PORT = Number(process.env.MONITOR_AGENT_PORT || 5055);
const TOKEN = process.env.MONITOR_AGENT_TOKEN || '';
const ALLOWED = new Set((process.env.MONITOR_AGENT_ALLOWED_ACTIONS || 'status,start,stop,restart,kill,logs,ports,health').split(',').map(s=>s.trim()).filter(Boolean));

function run(cmd, args, cwd, timeoutMs = 30000) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: cwd || process.cwd(), env: process.env, windowsHide: true });
    let stdout = '', stderr = '', timedOut = false;
    const max = 256 * 1024;
    child.stdout.on('data', d => { if (stdout.length < max) stdout += String(d).slice(0, max-stdout.length); });
    child.stderr.on('data', d => { if (stderr.length < max) stderr += String(d).slice(0, max-stderr.length); });
    const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGTERM'); } catch {} }, timeoutMs);
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ ok: code === 0 && !timedOut, exitCode: code, signal, stdout: stdout.trim(), stderr: stderr.trim(), timedOut }); });
    child.on('error', (err) => { clearTimeout(timer); resolve({ ok: false, exitCode: null, signal: null, stdout, stderr: (stderr+'\n'+err.message).trim(), timedOut }); });
  });
}

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function buildCommand(payload) {
  const { action, service } = payload || {};
  const runtime = service?.runtime || service?.config?.runtime || 'systemd';
  const name = service?.service_name;
  const cfg = service?.config || {};
  if (!name && !cfg.command) return null;
  if (runtime === 'pm2') {
    if (action === 'status') return ['pm2', ['describe', name]];
    if (action === 'start') return ['pm2', ['start', name]];
    if (action === 'stop') return ['pm2', ['stop', name]];
    if (action === 'restart') return ['pm2', ['restart', name]];
    if (action === 'kill') return ['pm2', ['delete', name]];
    if (action === 'logs') return ['pm2', ['logs', name, '--lines', '100', '--nostream']];
  }
  if (runtime === 'systemd') {
    if (action === 'status') return ['systemctl', ['status', name, '--no-pager']];
    if (action === 'start') return ['systemctl', ['start', name]];
    if (action === 'stop') return ['systemctl', ['stop', name]];
    if (action === 'restart') return ['systemctl', ['restart', name]];
    if (action === 'kill') return ['systemctl', ['kill', name]];
    if (action === 'logs') return ['journalctl', ['-u', name, '-n', '100', '--no-pager']];
  }
  if (runtime === 'docker') {
    if (action === 'status') return ['docker', ['inspect', '--format', '{{json .State}}', name]];
    if (action === 'start') return ['docker', ['start', name]];
    if (action === 'stop') return ['docker', ['stop', name]];
    if (action === 'restart') return ['docker', ['restart', name]];
    if (action === 'kill') return ['docker', ['kill', name]];
    if (action === 'logs') return ['docker', ['logs', '--tail', '100', name]];
  }
  if (runtime === 'windows-service') {
    const q = `'${String(name).replace(/'/g, "''")}'`;
    if (action === 'status') return ['powershell', ['-NoProfile','-Command',`Get-Service -Name ${q} | Select-Object Name,Status,StartType | ConvertTo-Json -Compress`]];
    if (action === 'start') return ['powershell', ['-NoProfile','-Command',`Start-Service -Name ${q}; Get-Service -Name ${q} | Select-Object Name,Status | ConvertTo-Json -Compress`]];
    if (action === 'stop') return ['powershell', ['-NoProfile','-Command',`Stop-Service -Name ${q} -Force; Get-Service -Name ${q} | Select-Object Name,Status | ConvertTo-Json -Compress`]];
    if (action === 'restart') return ['powershell', ['-NoProfile','-Command',`Restart-Service -Name ${q} -Force; Get-Service -Name ${q} | Select-Object Name,Status | ConvertTo-Json -Compress`]];
  }
  return null;
}

const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true, service: 'monitor-service-agent' });
  if (req.method !== 'POST' || req.url !== '/v1/agent/services/action') return json(res, 404, { ok: false, message: 'Not found' });
  if (TOKEN) {
    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${TOKEN}`) return json(res, 401, { ok: false, message: 'Unauthorized' });
  }
  let body = '';
  for await (const chunk of req) body += chunk;
  let payload;
  try { payload = JSON.parse(body || '{}'); } catch { return json(res, 400, { ok: false, message: 'Invalid JSON' }); }
  const action = payload?.action;
  if (!ALLOWED.has(action)) return json(res, 403, { ok: false, message: 'Action not allowed' });
  const cmd = buildCommand(payload);
  if (!cmd) return json(res, 400, { ok: false, message: 'Unsupported action/runtime/service' });
  if (payload?.dryRun) return json(res, 200, { ok: true, dryRun: true, command: cmd[0] + ' ' + cmd[1].join(' ') });
  const result = await run(cmd[0], cmd[1], payload?.service?.working_directory);
  return json(res, 200, { ...result, command: cmd[0] + ' ' + cmd[1].join(' ') });
});

server.listen(PORT, () => console.log(`[monitor-service-agent] listening on :${PORT}`));
