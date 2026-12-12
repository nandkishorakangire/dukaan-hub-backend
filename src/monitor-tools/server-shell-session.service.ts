import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { DbAdapter } from '../db/db.service';
import { MonitorPrismaService } from '../monitor-auth/monitor-prisma.service';

type ShellId = 'pwsh' | 'powershell' | 'cmd' | 'bash' | 'sh' | 'zsh' | 'wsl-bash' | 'node' | 'python';

type Session = {
  id: string;
  userId: string;
  shell: ShellId;
  cwd: string;
  createdAt: number;
  lastActivityAt: number;
  process: ChildProcessWithoutNullStreams | null;
  output: string[];
  totalOutputBytes: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  closed: boolean;
  lastSeq: number;
};

const SHELL_ARGS: Record<ShellId, () => { exe: string; args: string[] }> = {
  pwsh: () => ({ exe: 'pwsh', args: ['-NoLogo', '-NoExit', '-Command', '-'] }),
  powershell: () => ({ exe: 'powershell', args: ['-NoLogo', '-NoExit', '-Command', '-'] }),
  cmd: () => ({ exe: 'cmd', args: ['/d', '/k'] }),
  bash: () => ({ exe: 'bash', args: ['-i'] }),
  sh: () => ({ exe: 'sh', args: ['-i'] }),
  zsh: () => ({ exe: 'zsh', args: ['-i'] }),
  'wsl-bash': () => ({ exe: 'wsl.exe', args: ['-e', 'bash', '-li'] }),
  node: () => ({ exe: process.execPath, args: ['-i'] }),
  python: () => ({ exe: 'python', args: ['-i'] }),
};

function which(executable: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const r = require('node:child_process').spawnSync(cmd, [executable], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (r.status === 0) {
      const line = (r.stdout || '').split(/\r?\n/).map((s: string) => s.trim()).find(Boolean);
      if (line) return line;
    }
  } catch {}
  const candidates = process.platform === 'win32' ? [] : [`/bin/${executable}`, `/usr/bin/${executable}`, `/usr/local/bin/${executable}`];
  for (const p of candidates) if (existsSync(p)) return p;
  return null;
}

@Injectable()
export class ServerShellSessionService implements OnModuleDestroy {
  private readonly logger = new Logger(ServerShellSessionService.name);
  private readonly sessions = new Map<string, Session>();
  private readonly maxSessions = 20;
  private readonly maxOutputBytes = 1024 * 1024; // 1MB in-memory buffer per session
  private readonly db: DbAdapter;

  constructor(
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    monitorPrisma: MonitorPrismaService,
  ) {
    this.db = new DbAdapter(monitorPrisma);
  }

  private ensureEnabled() {
    if (this.config.get<boolean>('monitorShell.enabled') !== true) {
      throw new ForbiddenException('Monitor shell is disabled. Set MONITOR_SHELL_ENABLED=true to enable.');
    }
  }

  async list(actor: AuthenticatedUser) {
    this.ensureEnabled();
    await this.markStaleSessions();
    const rows = await this.db.findMany('monitorShellSession', {
      where: { monitor_user_id: actor.id },
      orderBy: { updated_at: 'desc' },
      take: 20,
    }).catch(() => []);
    return rows.map((s: any) => ({
      id: s.id, shell: s.shell, cwd: s.cwd, status: s.status, pid: s.pid,
      createdAt: s.created_at, updatedAt: s.updated_at, lastActivityAt: s.last_activity_at,
      exitCode: s.exit_code, signal: s.signal,
      attached: this.sessions.has(s.id) && !this.sessions.get(s.id)?.closed,
    }));
  }

  async start(actor: AuthenticatedUser, body: { shell?: string; cwd?: string }) {
    this.ensureEnabled();
    await this.cleanup();
    if (this.sessions.size >= this.maxSessions) throw new BadRequestException('Too many active shell sessions');

    const shell = String(body?.shell || '').trim() as ShellId;
    const spec = SHELL_ARGS[shell];
    if (!spec) throw new BadRequestException(`Unsupported shell: ${shell}`);
    const resolvedExe = shell === 'node' ? process.execPath : which(spec().exe);
    if (!resolvedExe) throw new BadRequestException(`Shell not available on this server: ${shell}`);

    const cwd = body?.cwd ? resolve(process.cwd(), String(body.cwd)) : process.cwd();
    if (!existsSync(cwd)) throw new BadRequestException(`cwd does not exist: ${cwd}`);

    const { args } = spec();
    const child = spawn(resolvedExe, args, { cwd, env: process.env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const id = randomUUID();
    const now = new Date();

    await this.db.create('monitorShellSession', {
      data: {
        id, monitor_user_id: actor.id, shell, cwd, status: 'active', pid: child.pid ?? null,
        last_output_seq: 0, created_at: now, updated_at: now, last_activity_at: now,
      },
    }).catch(() => undefined);

    const session: Session = {
      id, userId: actor.id, shell, cwd, createdAt: Date.now(), lastActivityAt: Date.now(),
      process: child, output: [], totalOutputBytes: 0, exitCode: null, signal: null, closed: false, lastSeq: 0,
    };

    const push = async (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      session.output.push(text);
      session.totalOutputBytes += Buffer.byteLength(text);
      while (session.totalOutputBytes > this.maxOutputBytes && session.output.length > 1) {
        const removed = session.output.shift() || '';
        session.totalOutputBytes -= Buffer.byteLength(removed);
      }
      session.lastActivityAt = Date.now();
      session.lastSeq += 1;
      const seq = session.lastSeq;
      await this.db.create('monitorShellSessionOutput', { data: { id: randomUUID(), session_id: id, seq, data: text } }).catch(() => undefined);
      await this.db.updateOne('monitorShellSession', { where: { id }, data: { updated_at: new Date(), last_activity_at: new Date(), last_output_seq: seq } }).catch(() => undefined);
    };

    child.stdout.on('data', (d: Buffer) => { void push(d); });
    child.stderr.on('data', (d: Buffer) => { void push(d); });
    child.on('close', (code, signal) => {
      session.exitCode = code; session.signal = signal; session.closed = true; session.lastActivityAt = Date.now();
      session.output.push(`\n[session exited code=${code} signal=${signal ?? ''}]\n`);
      void this.db.updateOne('monitorShellSession', { where: { id }, data: { status: 'closed', exit_code: code, signal: signal ?? null, ended_at: new Date(), updated_at: new Date(), last_activity_at: new Date() } }).catch(() => undefined);
    });
    child.on('error', (err) => {
      session.closed = true; session.lastActivityAt = Date.now();
      session.output.push(`\n[session error] ${String(err?.message || err)}\n`);
      void this.db.updateOne('monitorShellSession', { where: { id }, data: { status: 'lost', ended_at: new Date(), updated_at: new Date(), last_activity_at: new Date() } }).catch(() => undefined);
    });

    this.sessions.set(id, session);
    await this.audit.log({
      actorId: actor.id, actorName: actor.name, actorType: actor.role,
      source: 'api', action: 'monitor.shell.session.start', entityType: 'monitor_shell_session', entityId: id,
      details: { shell, cwd } as any,
    });

    return { sessionId: id, shell, cwd, pid: child.pid ?? null, status: 'active' };
  }

  async write(actor: AuthenticatedUser, id: string, input: string) {
    this.ensureEnabled();
    const s = await this.getActiveSession(actor, id);
    if (typeof input !== 'string') throw new BadRequestException('input is required');
    s.process!.stdin.write(input);
    s.lastActivityAt = Date.now();
    await this.db.updateOne('monitorShellSession', { where: { id: s.id }, data: { updated_at: new Date(), last_activity_at: new Date() } }).catch(() => undefined);
    return { ok: true };
  }

  async read(actor: AuthenticatedUser, id: string, cursor = 0) {
    this.ensureEnabled();
    const mem = this.sessions.get(id);
    if (mem && mem.userId === actor.id) {
      const safeCursor = Math.max(0, Math.min(Number(cursor) || 0, mem.output.length));
      const chunks = mem.output.slice(safeCursor);
      return {
        sessionId: mem.id, shell: mem.shell, cwd: mem.cwd, closed: mem.closed,
        exitCode: mem.exitCode, signal: mem.signal, cursor: safeCursor, nextCursor: mem.output.length,
        output: chunks.join(''), status: mem.closed ? 'closed' : 'active', attached: true,
      };
    }

    // Resume from DB when in-memory process is gone (reload / instance change).
    const row: any = await this.db.findOne('monitorShellSession', { where: { id } }).catch(() => null);
    if (!row || row.monitor_user_id !== actor.id) throw new NotFoundException('Shell session not found');
    const safeCursor = Math.max(0, Number(cursor) || 0);
    const outs: any[] = await this.db.findMany('monitorShellSessionOutput', {
      where: { session_id: id, seq: { gt: safeCursor } },
      orderBy: { seq: 'asc' },
      take: 500,
    }).catch(() => []);
    const output = outs.map((o) => o.data).join('');
    const nextCursor = outs.length ? outs[outs.length - 1].seq : safeCursor;
    return {
      sessionId: row.id, shell: row.shell, cwd: row.cwd, closed: row.status !== 'active',
      exitCode: row.exit_code ?? null, signal: row.signal ?? null,
      cursor: safeCursor, nextCursor, output,
      status: row.status, attached: false, canResume: row.status !== 'closed',
    };
  }

  async stop(actor: AuthenticatedUser, id: string) {
    this.ensureEnabled();
    const mem = this.sessions.get(id);
    if (mem && mem.userId === actor.id) {
      if (!mem.closed && mem.process) {
        try { mem.process.kill('SIGTERM'); } catch {}
        setTimeout(() => { try { if (!mem.closed && mem.process) mem.process.kill('SIGKILL'); } catch {} }, 1500).unref?.();
      }
      mem.closed = true; mem.lastActivityAt = Date.now();
    } else {
      const row: any = await this.db.findOne('monitorShellSession', { where: { id } }).catch(() => null);
      if (!row || row.monitor_user_id !== actor.id) throw new NotFoundException('Shell session not found');
    }
    await this.db.updateOne('monitorShellSession', { where: { id }, data: { status: 'closed', ended_at: new Date(), updated_at: new Date(), last_activity_at: new Date() } }).catch(() => undefined);
    await this.audit.log({
      actorId: actor.id, actorName: actor.name, actorType: actor.role,
      source: 'api', action: 'monitor.shell.session.stop', entityType: 'monitor_shell_session', entityId: id,
      details: { shell: mem?.shell } as any,
    });
    return { ok: true };
  }

  async resume(actor: AuthenticatedUser, id: string) {
    this.ensureEnabled();
    const row: any = await this.db.findOne('monitorShellSession', { where: { id } }).catch(() => null);
    if (!row || row.monitor_user_id !== actor.id) throw new NotFoundException('Shell session not found');
    if (this.sessions.has(id) && !this.sessions.get(id)?.closed) {
      return { sessionId: id, shell: row.shell, cwd: row.cwd, pid: this.sessions.get(id)?.process?.pid ?? null, status: 'active', resumed: true, attached: true };
    }
    // Process is gone (reload/serverless). Recreate a new process at last known cwd.
    return this.start(actor, { shell: row.shell, cwd: row.cwd });
  }

  private async getActiveSession(actor: AuthenticatedUser, id: string) {
    const s = this.sessions.get(id);
    if (!s || s.userId !== actor.id) {
      // If DB session exists but process is gone, ask client to resume.
      const row: any = await this.db.findOne('monitorShellSession', { where: { id } }).catch(() => null);
      if (row && row.monitor_user_id === actor.id) throw new BadRequestException('Session process is not attached. Resume session first.');
      throw new NotFoundException('Shell session not found');
    }
    if (s.closed) throw new BadRequestException('Session is closed');
    return s;
  }

  private async markStaleSessions() {
    // Best-effort: mark active DB sessions as lost when no in-memory process exists.
    // (Only meaningful on long-running servers; on Vercel memory is ephemeral.)
    try {
      const rows: any[] = await this.db.findMany('monitorShellSession', { where: { status: 'active' }, take: 50 }).catch(() => []);
      for (const row of rows) {
        if (!this.sessions.has(row.id)) {
          await this.db.updateOne('monitorShellSession', { where: { id: row.id }, data: { status: 'lost', updated_at: new Date() } }).catch(() => undefined);
        }
      }
    } catch {}
  }

  private async cleanup() {
    const now = Date.now();
    for (const [id, s] of this.sessions.entries()) {
      const idleMs = now - s.lastActivityAt;
      if ((s.closed && idleMs > 5 * 60 * 1000) || idleMs > 30 * 60 * 1000) {
        try { if (!s.closed && s.process) s.process.kill('SIGKILL'); } catch {}
        this.sessions.delete(id);
      }
    }
  }

  onModuleDestroy() {
    for (const s of this.sessions.values()) {
      try { if (!s.closed && s.process) s.process.kill('SIGKILL'); } catch {}
    }
    this.sessions.clear();
  }
}
