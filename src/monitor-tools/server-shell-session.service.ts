import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';

type ShellId = 'pwsh' | 'powershell' | 'cmd' | 'bash' | 'sh' | 'zsh' | 'wsl-bash' | 'node' | 'python';

type Session = {
  id: string;
  shell: ShellId;
  cwd: string;
  createdAt: number;
  lastActivityAt: number;
  process: ChildProcessWithoutNullStreams;
  output: string[];
  totalOutputBytes: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  closed: boolean;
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
  private readonly maxOutputBytes = 1024 * 1024; // 1MB buffer per session

  constructor(private readonly config: ConfigService, private readonly audit: AuditService) {}

  private ensureEnabled() {
    if (this.config.get<boolean>('monitorShell.enabled') !== true) {
      throw new ForbiddenException('Monitor shell is disabled. Set MONITOR_SHELL_ENABLED=true to enable.');
    }
  }

  list() {
    return Array.from(this.sessions.values()).map((s) => ({
      id: s.id, shell: s.shell, cwd: s.cwd, createdAt: s.createdAt, lastActivityAt: s.lastActivityAt,
      closed: s.closed, exitCode: s.exitCode, signal: s.signal,
    }));
  }

  async start(actor: AuthenticatedUser, body: { shell?: string; cwd?: string }) {
    this.ensureEnabled();
    this.cleanup();
    if (this.sessions.size >= this.maxSessions) throw new BadRequestException('Too many active shell sessions');

    const shell = String(body?.shell || '').trim() as ShellId;
    const spec = SHELL_ARGS[shell];
    if (!spec) throw new BadRequestException(`Unsupported shell: ${shell}`);
    const resolvedExe = shell === 'node' ? process.execPath : which(spec().exe);
    if (!resolvedExe) throw new BadRequestException(`Shell not available on this server: ${shell}`);

    const cwd = body?.cwd ? resolve(process.cwd(), String(body.cwd)) : process.cwd();
    if (!existsSync(cwd)) throw new BadRequestException(`cwd does not exist: ${cwd}`);

    const { args } = spec();
    const child = spawn(resolvedExe, args, {
      cwd,
      env: process.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const session: Session = {
      id: randomUUID(),
      shell,
      cwd,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      process: child,
      output: [],
      totalOutputBytes: 0,
      exitCode: null,
      signal: null,
      closed: false,
    };

    const push = (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      session.output.push(text);
      session.totalOutputBytes += Buffer.byteLength(text);
      while (session.totalOutputBytes > this.maxOutputBytes && session.output.length > 1) {
        const removed = session.output.shift() || '';
        session.totalOutputBytes -= Buffer.byteLength(removed);
      }
      session.lastActivityAt = Date.now();
    };

    child.stdout.on('data', push);
    child.stderr.on('data', push);
    child.on('close', (code, signal) => {
      session.exitCode = code;
      session.signal = signal;
      session.closed = true;
      session.lastActivityAt = Date.now();
      session.output.push(`\n[session exited code=${code} signal=${signal ?? ''}]\n`);
    });
    child.on('error', (err) => {
      session.closed = true;
      session.lastActivityAt = Date.now();
      session.output.push(`\n[session error] ${String(err?.message || err)}\n`);
    });

    this.sessions.set(session.id, session);
    await this.audit.log({
      actorId: actor.id, actorName: actor.name, actorType: actor.role,
      source: 'api', action: 'monitor.shell.session.start', entityType: 'monitor_shell_session', entityId: session.id,
      details: { shell, cwd } as any,
    });

    return { sessionId: session.id, shell, cwd, pid: child.pid ?? null };
  }

  write(actor: AuthenticatedUser, id: string, input: string) {
    this.ensureEnabled();
    const s = this.get(id);
    if (s.closed) throw new BadRequestException('Session is closed');
    if (typeof input !== 'string') throw new BadRequestException('input is required');
    s.process.stdin.write(input);
    s.lastActivityAt = Date.now();
    return { ok: true };
  }

  read(_actor: AuthenticatedUser, id: string, cursor = 0) {
    this.ensureEnabled();
    const s = this.get(id);
    const safeCursor = Math.max(0, Math.min(Number(cursor) || 0, s.output.length));
    const chunks = s.output.slice(safeCursor);
    return {
      sessionId: s.id,
      shell: s.shell,
      cwd: s.cwd,
      closed: s.closed,
      exitCode: s.exitCode,
      signal: s.signal,
      cursor: safeCursor,
      nextCursor: s.output.length,
      output: chunks.join(''),
    };
  }

  async stop(actor: AuthenticatedUser, id: string) {
    this.ensureEnabled();
    const s = this.get(id);
    if (!s.closed) {
      try { s.process.kill('SIGTERM'); } catch {}
      setTimeout(() => { try { if (!s.closed) s.process.kill('SIGKILL'); } catch {} }, 1500).unref?.();
    }
    s.closed = true;
    s.lastActivityAt = Date.now();
    await this.audit.log({
      actorId: actor.id, actorName: actor.name, actorType: actor.role,
      source: 'api', action: 'monitor.shell.session.stop', entityType: 'monitor_shell_session', entityId: s.id,
      details: { shell: s.shell } as any,
    });
    return { ok: true };
  }

  private get(id: string) {
    const s = this.sessions.get(id);
    if (!s) throw new NotFoundException('Shell session not found');
    return s;
  }

  private cleanup() {
    const now = Date.now();
    for (const [id, s] of this.sessions.entries()) {
      const idleMs = now - s.lastActivityAt;
      if ((s.closed && idleMs > 5 * 60 * 1000) || idleMs > 30 * 60 * 1000) {
        try { if (!s.closed) s.process.kill('SIGKILL'); } catch {}
        this.sessions.delete(id);
      }
    }
  }

  onModuleDestroy() {
    for (const s of this.sessions.values()) {
      try { if (!s.closed) s.process.kill('SIGKILL'); } catch {}
    }
    this.sessions.clear();
  }
}
