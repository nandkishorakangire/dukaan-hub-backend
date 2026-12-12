import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ConnectedSocket, MessageBody, OnGatewayConnection, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

type PtyProc = { id: string; proc: any; shell: string; cwd: string; buffer: string[]; ownerUserId: string; cols: number; rows: number };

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

const SHELLS: Record<string, { exe: string; args: string[] }> = {
  bash: { exe: 'bash', args: ['-i'] },
  sh: { exe: 'sh', args: ['-i'] },
  zsh: { exe: 'zsh', args: ['-i'] },
  pwsh: { exe: 'pwsh', args: ['-NoLogo'] },
  powershell: { exe: 'powershell', args: ['-NoLogo'] },
  cmd: { exe: 'cmd', args: [] },
};

@WebSocketGateway({ path: '/realtime/v1/socket.io', namespace: '/monitor-shell', cors: { origin: true, credentials: true }, transports: ['websocket', 'polling'] })
export class MonitorShellGateway implements OnGatewayConnection, OnModuleDestroy {
  @WebSocketServer() server!: Server;
  private readonly logger = new Logger(MonitorShellGateway.name);
  private readonly sessions = new Map<string, PtyProc>();

  constructor(private readonly jwt: JwtService, private readonly config: ConfigService) {}

  async handleConnection(client: Socket) {
    try {
      if (this.config.get<boolean>('monitorShell.enabled') !== true) throw new Error('Shell disabled');
      const token = (client.handshake.auth as any)?.token || String(client.handshake.headers.authorization || '').replace(/^Bearer\s+/i, '');
      if (!token) throw new Error('Missing token');
      const secret = this.config.get<string>('monitorAuth.jwtSecret') || '';
      const payload: any = await this.jwt.verifyAsync(token, { secret });
      if (!payload?.sub) throw new Error('Invalid token');
      (client.data as any).monitorUser = { id: payload.sub, role: payload.role, email: payload.email, name: payload.name };
      client.emit('shell:ready', { ok: true });
    } catch (err) {
      client.emit('shell:error', { message: err instanceof Error ? err.message : 'Unauthorized' });
      client.disconnect(true);
    }
  }

  @SubscribeMessage('shell:start')
  async start(@ConnectedSocket() client: Socket, @MessageBody() body: { shell?: string; cwd?: string; cols?: number; rows?: number; sessionId?: string }) {
    const user = (client.data as any).monitorUser;
    if (!user) return client.emit('shell:error', { message: 'Unauthorized' });

    const requestedId = String(body?.sessionId || '');
    if (requestedId && this.sessions.has(requestedId)) {
      const existing = this.sessions.get(requestedId)!;
      if (existing.ownerUserId === user.id) {
        (client.data as any).shellSessionId = requestedId;
        client.join(`shell:${requestedId}`);
        client.emit('shell:started', { sessionId: requestedId, shell: existing.shell, cwd: existing.cwd, resumed: true });
        if (existing.buffer.length) client.emit('shell:data', { sessionId: requestedId, data: existing.buffer.join('') });
        return;
      }
    }

    const shellId = String(body?.shell || 'bash');
    const spec = SHELLS[shellId] || { exe: shellId, args: [] };
    const exe = shellId === 'node' ? process.execPath : (which(spec.exe) || spec.exe);
    const cwd = body?.cwd && existsSync(String(body.cwd)) ? String(body.cwd) : process.cwd();
    const id = randomUUID();
    const cols = Math.max(20, Number(body?.cols || 120));
    const rows = Math.max(10, Number(body?.rows || 30));

    let proc: any;
    const push = (data: string) => {
      const s = this.sessions.get(id);
      if (!s) return;
      s.buffer.push(data);
      if (s.buffer.length > 2000) s.buffer.splice(0, s.buffer.length - 2000);
      this.server.to(`shell:${id}`).emit('shell:data', { sessionId: id, data });
    };

    try {
      // @ts-ignore
      const pty = await import('node-pty');
      proc = pty.spawn(exe, spec.args, { name: 'xterm-color', cols, rows, cwd, env: process.env as any });
      proc.onData((data: string) => push(data));
      proc.onExit(({ exitCode, signal }: any) => {
        this.server.to(`shell:${id}`).emit('shell:exit', { sessionId: id, exitCode, signal });
        this.sessions.delete(id);
      });
    } catch {
      const child = spawn(exe, spec.args, { cwd, env: process.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
      child.stdout.on('data', (d: Buffer) => push(d.toString('utf8')));
      child.stderr.on('data', (d: Buffer) => push(d.toString('utf8')));
      child.on('close', (code, signal) => { this.server.to(`shell:${id}`).emit('shell:exit', { sessionId: id, exitCode: code, signal }); this.sessions.delete(id); });
      proc = { write: (d: string) => child.stdin.write(d), resize: () => {}, kill: () => { try { child.kill('SIGTERM'); } catch {} } };
    }

    this.sessions.set(id, { id, proc, shell: shellId, cwd, buffer: [], ownerUserId: user.id, cols, rows });
    (client.data as any).shellSessionId = id;
    client.join(`shell:${id}`);
    client.emit('shell:started', { sessionId: id, shell: shellId, cwd, resumed: false });
  }

  @SubscribeMessage('shell:attach')
  async attach(@ConnectedSocket() client: Socket, @MessageBody() body: { sessionId?: string }) {
    const user = (client.data as any).monitorUser;
    const id = String(body?.sessionId || '');
    const s = this.sessions.get(id);
    if (!s || s.ownerUserId !== user?.id) return client.emit('shell:error', { message: 'Session not found', sessionId: id });
    (client.data as any).shellSessionId = id;
    client.join(`shell:${id}`);
    client.emit('shell:started', { sessionId: id, shell: s.shell, cwd: s.cwd, resumed: true });
    if (s.buffer.length) client.emit('shell:data', { sessionId: id, data: s.buffer.join('') });
  }

  @SubscribeMessage('shell:input')
  input(@ConnectedSocket() client: Socket, @MessageBody() body: { sessionId?: string; data?: string }) {
    const id = String(body?.sessionId || (client.data as any).shellSessionId || '');
    const s = this.sessions.get(id);
    if (!s) return client.emit('shell:error', { message: 'Session not found' });
    s.proc.write(String(body?.data ?? ''));
  }

  @SubscribeMessage('shell:resize')
  resize(@ConnectedSocket() client: Socket, @MessageBody() body: { sessionId?: string; cols?: number; rows?: number }) {
    const id = String(body?.sessionId || (client.data as any).shellSessionId || '');
    const s = this.sessions.get(id);
    if (!s?.proc?.resize) return;
    try { s.proc.resize(Math.max(20, Number(body?.cols || 120)), Math.max(10, Number(body?.rows || 30))); } catch {}
  }

  @SubscribeMessage('shell:stop')
  stop(@ConnectedSocket() client: Socket, @MessageBody() body: { sessionId?: string }) {
    const id = String(body?.sessionId || (client.data as any).shellSessionId || '');
    const s = this.sessions.get(id);
    if (!s) return;
    try { s.proc.kill(); } catch {}
    this.sessions.delete(id);
    this.server.to(`shell:${id}`).emit('shell:exit', { sessionId: id, exitCode: null, signal: 'SIGTERM' });
  }

  onModuleDestroy() {
    for (const s of this.sessions.values()) { try { s.proc.kill(); } catch {} }
    this.sessions.clear();
  }
}
