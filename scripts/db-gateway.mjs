#!/usr/bin/env node
/**
 * Single-file DB gateway ("main car") for SQLite file DBs.
 * Centralizes SQLite file access/communication/protection for shared mounted volumes.
 *
 * Features: token auth, basic rate limit, per-DB serialized write queue, WAL/busy_timeout pragmas,
 * health/status, controlled SQL execution endpoint.
 *
 * Env:
 *   DB_GATEWAY_PORT=8787
 *   DB_GATEWAY_TOKEN=change-me
 *   DB_GATEWAY_ALLOW_DB_PATHS=./prisma/admin-personal/local/admin-personal.db,./prisma/monitor/local/monitor.db
 *   DB_GATEWAY_RATE_LIMIT_PER_MIN=120
 *
 * Run:
 *   node scripts/db-gateway.mjs
 */
import http from 'node:http';
import { URL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const PORT = Number(process.env.DB_GATEWAY_PORT || 8787);
const TOKEN = process.env.DB_GATEWAY_TOKEN || '';
const ALLOW = new Set((process.env.DB_GATEWAY_ALLOW_DB_PATHS || './admin-personal.db,./monitor.db')
  .split(',').map((s) => s.trim()).filter(Boolean).map((p) => path.resolve(p)));
const RATE_LIMIT = Number(process.env.DB_GATEWAY_RATE_LIMIT_PER_MIN || 120);

const dbs = new Map(); // path -> { db, queue: Promise }
const rate = new Map(); // ip -> {count, resetAt}

function allowPath(p) { return ALLOW.has(path.resolve(p)); }
function getDb(filePath) {
  const full = path.resolve(filePath);
  if (!allowPath(full)) throw Object.assign(new Error('DB path not allowed'), { status: 403 });
  if (!dbs.has(full)) {
    fs.mkdirSync(path.dirname(full), { recursive: true });
    const db = new DatabaseSync(full);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA foreign_keys = ON;');
    dbs.set(full, { db, queue: Promise.resolve() });
  }
  return dbs.get(full);
}

function rateLimit(ip) {
  const now = Date.now();
  const cur = rate.get(ip);
  if (!cur || cur.resetAt <= now) { rate.set(ip, { count: 1, resetAt: now + 60000 }); return; }
  if (cur.count >= RATE_LIMIT) throw Object.assign(new Error('Rate limit exceeded'), { status: 429 });
  cur.count++;
}

function auth(req) {
  if (!TOKEN) return; // local-dev mode
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : (req.headers['x-db-gateway-token'] || '');
  if (token !== TOKEN) throw Object.assign(new Error('Unauthorized'), { status: 401 });
}

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks).toString('utf8') || '{}';
  return JSON.parse(raw);
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

const server = http.createServer(async (req, res) => {
  try {
    rateLimit(req.socket.remoteAddress || 'unknown');
    auth(req);
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (req.method === 'GET' && url.pathname === '/health') {
      return send(res, 200, { ok: true, dbs: [...dbs.keys()], allowed: [...ALLOW], mode: 'node:sqlite' });
    }
    if (req.method === 'POST' && url.pathname === '/query') {
      const body = await readJson(req);
      const dbPath = String(body.path || '');
      const sql = String(body.sql || '');
      const params = Array.isArray(body.params) ? body.params : [];
      const mode = body.mode === 'write' ? 'write' : 'read';
      if (!sql) throw Object.assign(new Error('sql is required'), { status: 400 });
      const entry = getDb(dbPath);
      const exec = () => {
        const stmt = entry.db.prepare(sql);
        if (mode === 'write') {
          const info = stmt.run(...params);
          return { changes: Number(info?.changes ?? 0), lastInsertRowid: info?.lastInsertRowid?.toString?.() ?? null };
        }
        return { rows: stmt.all(...params) };
      };
      // Serialize all operations per DB file for safety.
      const result = await (entry.queue = entry.queue.then(exec, exec));
      return send(res, 200, { ok: true, result });
    }
    return send(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    return send(res, e?.status || 500, { ok: false, error: e?.message || String(e) });
  }
});

server.listen(PORT, () => console.log(`DB gateway listening on :${PORT} (allowed DBs: ${ALLOW.size}, mode=node:sqlite)`));
