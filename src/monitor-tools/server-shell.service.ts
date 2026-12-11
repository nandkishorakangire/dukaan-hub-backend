import { BadRequestException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';

type ShellId = 'pwsh' | 'powershell' | 'cmd' | 'bash' | 'sh' | 'zsh' | 'wsl-bash' | 'node' | 'python';

type ShellDef = {
  id: ShellId;
  label: string;
  executable: string;
  args: (command: string) => string[];
  platforms?: NodeJS.Platform[];
};

const SHELLS: ShellDef[] = [
  { id: 'pwsh', label: 'PowerShell 7 (pwsh)', executable: 'pwsh', args: (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', c] },
  { id: 'powershell', label: 'Windows PowerShell', executable: 'powershell', args: (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', c], platforms: ['win32'] },
  { id: 'cmd', label: 'Command Prompt (cmd)', executable: 'cmd', args: (c) => ['/d', '/s', '/c', c], platforms: ['win32'] },
  { id: 'bash', label: 'Bash', executable: 'bash', args: (c) => ['-lc', c] },
  { id: 'sh', label: 'sh', executable: 'sh', args: (c) => ['-lc', c], platforms: ['linux', 'darwin', 'freebsd', 'openbsd'] },
  { id: 'zsh', label: 'zsh', executable: 'zsh', args: (c) => ['-lc', c], platforms: ['linux', 'darwin'] },
  { id: 'wsl-bash', label: 'WSL Bash', executable: 'wsl.exe', args: (c) => ['-e', 'bash', '-lc', c], platforms: ['win32'] },
  { id: 'node', label: 'Node.js (-e)', executable: process.execPath, args: (c) => ['-e', c] },
  { id: 'python', label: 'Python (-c)', executable: 'python', args: (c) => ['-c', c] },
];

function which(executable: string): string | null {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const r = spawnSync(cmd, [executable], { encoding: 'utf8', windowsHide: true, timeout: 5000 });
    if (r.status === 0) {
      const line = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean);
      if (line) return line;
    }
  } catch {
    // fall through to known-path probe
  }

  // Fallback for minimal serverless/container environments where `which` may be unavailable.
  const candidates = process.platform === 'win32'
    ? []
    : [`/bin/${executable}`, `/usr/bin/${executable}`, `/usr/local/bin/${executable}`];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

function clamp(n: number, min: number, max: number) { return Math.max(min, Math.min(max, n)); }

@Injectable()
export class ServerShellService {
  private readonly logger = new Logger(ServerShellService.name);

  constructor(private readonly config: ConfigService, private readonly audit: AuditService) {}

  getEnv() {
    const enabled = this.config.get<boolean>('monitorShell.enabled') === true;
    const allowed = this.config.get<string[]>('monitorShell.allowed') ?? [];
    const shells = SHELLS
      .map((s) => {
        const platformOk = !s.platforms || s.platforms.includes(process.platform);
        const resolved = platformOk ? (s.id === 'node' ? process.execPath : which(s.executable)) : null;
        return { id: s.id, label: s.label, executable: s.executable, available: !!resolved, resolvedPath: resolved };
      });
    return {
      enabled,
      mode: allowed.length > 0 ? 'allowlist' : 'full',
      allowedCommandPrefixes: allowed,
      platform: process.platform,
      arch: process.arch,
      cwd: process.cwd(),
      defaultShell: this.defaultShellId(shells),
      shells,
      limits: {
        timeoutMs: this.timeoutMs(),
        maxOutputKb: this.maxOutputKb(),
      },
      warning: 'Shell execution is high-risk. Enable only for trusted admins and keep audited.',
    };
  }

  async exec(actor: AuthenticatedUser, body: { shell?: string; command?: string; cwd?: string; timeoutMs?: number }) {
    if (this.config.get<boolean>('monitorShell.enabled') !== true) {
      throw new ForbiddenException('Monitor shell is disabled. Set MONITOR_SHELL_ENABLED=true to enable.');
    }
    const command = String(body?.command ?? '').trim();
    if (!command) throw new BadRequestException('command is required');
    if (command.length > 20000) throw new BadRequestException('command is too long');

    const allowed = this.config.get<string[]>('monitorShell.allowed') ?? [];
    if (allowed.length > 0) {
      const ok = allowed.some((prefix) => command === prefix || command.startsWith(prefix));
      if (!ok) throw new ForbiddenException('Command is not allowed by MONITOR_SHELL_ALLOWED_COMMANDS allowlist.');
    }

    const env = this.getEnv();
    const shellId = (body?.shell || env.defaultShell || '').toString() as ShellId;
    const def = SHELLS.find((s) => s.id === shellId);
    if (!def) throw new BadRequestException(`Unsupported shell: ${shellId}`);
    const shellInfo = env.shells.find((s) => s.id === shellId);
    if (!shellInfo?.available || !shellInfo.resolvedPath) {
      throw new BadRequestException(`Shell not available on this server: ${shellId}`);
    }

    const cwd = body?.cwd ? resolve(process.cwd(), String(body.cwd)) : process.cwd();
    if (!existsSync(cwd)) throw new BadRequestException(`cwd does not exist: ${cwd}`);

    const timeoutMs = clamp(Number(body?.timeoutMs ?? this.timeoutMs()) || this.timeoutMs(), 1000, this.timeoutMs());
    const maxBytes = this.maxOutputKb() * 1024;

    const started = Date.now();
    const result = await this.run(shellInfo.resolvedPath, def.args(command), cwd, timeoutMs, maxBytes);

    await this.audit.log({
      actorId: actor.id,
      actorName: actor.name,
      actorType: actor.role,
      source: 'api',
      action: 'monitor.shell.exec',
      entityType: 'monitor_shell',
      entityId: shellId,
      details: {
        shell: shellId,
        command,
        cwd,
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        truncated: result.truncated,
        durationMs: result.durationMs,
        stdoutBytes: result.stdoutBytes,
        stderrBytes: result.stderrBytes,
      } as any,
    });

    this.logger.warn(`monitor.shell.exec by ${actor.id} (${shellId}) exit=${result.exitCode} duration=${result.durationMs}ms`);

    return {
      ok: result.exitCode === 0 && !result.timedOut,
      shell: shellId,
      command,
      cwd,
      ...result,
    };
  }

  private run(exe: string, args: string[], cwd: string, timeoutMs: number, maxBytes: number) {
    return new Promise<{
      exitCode: number | null;
      signal: NodeJS.Signals | null;
      timedOut: boolean;
      truncated: boolean;
      durationMs: number;
      stdout: string;
      stderr: string;
      stdoutBytes: number;
      stderrBytes: number;
    }>((resolvePromise) => {
      const child = spawn(exe, args, { cwd, windowsHide: true, env: process.env });
      let stdout = '';
      let stderr = '';
      let stdoutBytes = 0;
      let stderrBytes = 0;
      let truncated = false;
      let timedOut = false;
      const started = Date.now();

      const append = (kind: 'out' | 'err', chunk: Buffer) => {
        const total = stdoutBytes + stderrBytes;
        if (total >= maxBytes) { truncated = true; return; }
        const remaining = maxBytes - total;
        const slice = chunk.length > remaining ? chunk.subarray(0, remaining) : chunk;
        if (slice.length !== chunk.length) truncated = true;
        const text = slice.toString('utf8');
        if (kind === 'out') { stdout += text; stdoutBytes += slice.length; }
        else { stderr += text; stderrBytes += slice.length; }
      };

      child.stdout.on('data', (d: Buffer) => append('out', d));
      child.stderr.on('data', (d: Buffer) => append('err', d));

      const timer = setTimeout(() => {
        timedOut = true;
        try { child.kill('SIGTERM'); } catch {}
        setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 2000).unref?.();
      }, timeoutMs);

      child.on('error', (err) => {
        clearTimeout(timer);
        resolvePromise({
          exitCode: null, signal: null, timedOut, truncated,
          durationMs: Date.now() - started,
          stdout, stderr: stderr + (stderr ? '\n' : '') + String(err?.message || err),
          stdoutBytes, stderrBytes,
        });
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        resolvePromise({
          exitCode: code, signal, timedOut, truncated,
          durationMs: Date.now() - started,
          stdout, stderr, stdoutBytes, stderrBytes,
        });
      });
    });
  }

  private defaultShellId(shells: Array<{ id: string; available: boolean }>) {
    const preferred = process.platform === 'win32'
      ? ['pwsh', 'powershell', 'cmd', 'bash', 'node']
      : ['bash', 'zsh', 'sh', 'pwsh', 'node'];
    for (const id of preferred) if (shells.find((s) => s.id === id && s.available)) return id;
    return shells.find((s) => s.available)?.id ?? 'node';
  }

  private timeoutMs() { return Number(this.config.get<number>('monitorShell.timeoutMs') ?? 120000); }
  private maxOutputKb() { return Number(this.config.get<number>('monitorShell.maxOutputKb') ?? 256); }
}
