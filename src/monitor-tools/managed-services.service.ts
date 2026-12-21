import { BadRequestException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import os from 'node:os';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedUser } from '../common/types/authenticated-user';
import { DbAdapter } from '../db/db.service';
import { MonitorPrismaService } from '../monitor-auth/monitor-prisma.service';

type Runtime = 'pm2' | 'systemd' | 'docker' | 'windows-service' | 'remote-agent' | 'kubernetes';
type Action = 'status' | 'start' | 'stop' | 'restart' | 'kill' | 'logs' | 'ports' | 'health' | 'rollout';

type ServiceRow = {
  id: string; name: string; slug: string; runtime: Runtime; enabled: boolean; host?: string | null;
  working_directory?: string | null; service_name?: string | null; command?: string | null;
  args_json?: string | null; env_json?: string | null; port?: number | null; health_url?: string | null;
  log_command?: string | null; stop_command?: string | null; restart_command?: string | null;
  start_command?: string | null; kill_command?: string | null; config_json?: string | null; tags_json?: string | null;
  created_at: any; updated_at: any;
};

function slugify(v: string) {
  return String(v || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || `svc-${Date.now()}`;
}
function parseJson<T>(v: any, fallback: T): T { try { return v ? JSON.parse(String(v)) : fallback; } catch { return fallback; } }
function nowIso() { return new Date().toISOString(); }

@Injectable()
export class ManagedServicesService {
  private readonly logger = new Logger(ManagedServicesService.name);
  private readonly db: DbAdapter;
  constructor(private readonly monitorPrisma: MonitorPrismaService, private readonly audit: AuditService, private readonly config: ConfigService) {
    const svc = monitorPrisma as any;
    this.db = new DbAdapter(new Proxy({} as any, {
      get(_t, prop) {
        if (prop === '$transaction') return (...args: any[]) => svc.client.$transaction(...args);
        if (prop === '$queryRawUnsafe') return (...args: any[]) => svc.client.$queryRawUnsafe(...args);
        if (prop === '$executeRawUnsafe') return (...args: any[]) => svc.client.$executeRawUnsafe(...args);
        return svc.client?.[prop as any];
      },
    }));
  }

  private normalize(body: any, partial = false): Partial<ServiceRow> {
    const runtime = String(body?.runtime ?? '').trim() as Runtime;
    const runtimes: Runtime[] = ['pm2', 'systemd', 'docker', 'windows-service', 'remote-agent', 'kubernetes'];
    if (!partial || body?.runtime !== undefined) {
      if (!runtimes.includes(runtime)) throw new BadRequestException(`runtime must be one of: ${runtimes.join(', ')}`);
    }
    const name = body?.name !== undefined ? String(body.name).trim() : undefined;
    if (!partial && !name) throw new BadRequestException('name is required');
    const serviceName = body?.service_name !== undefined ? String(body.service_name || '').trim() || null : undefined;
    if (!partial && !serviceName && !body?.start_command && !body?.command) {
      // service_name is preferred; command/start_command can be fallback for pm2/docker
    }
    const port = body?.port === undefined || body?.port === null || body?.port === '' ? undefined : Number(body.port);
    if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new BadRequestException('port must be a valid integer');
    const out: any = {};
    if (name !== undefined) { out.name = name; out.slug = slugify(body?.slug || name); }
    if (runtime) out.runtime = runtime;
    if (body?.enabled !== undefined) out.enabled = !!body.enabled;
    if (body?.host !== undefined) out.host = String(body.host || '').trim() || null;
    if (body?.working_directory !== undefined) out.working_directory = String(body.working_directory || '').trim() || null;
    if (body?.service_name !== undefined) out.service_name = serviceName;
    if (body?.command !== undefined) out.command = String(body.command || '').trim() || null;
    if (body?.args_json !== undefined) out.args_json = body.args_json ? JSON.stringify(body.args_json) : null;
    if (body?.env_json !== undefined) out.env_json = body.env_json ? JSON.stringify(body.env_json) : null;
    if (port !== undefined) out.port = port;
    if (body?.health_url !== undefined) out.health_url = String(body.health_url || '').trim() || null;
    if (body?.log_command !== undefined) out.log_command = String(body.log_command || '').trim() || null;
    if (body?.stop_command !== undefined) out.stop_command = String(body.stop_command || '').trim() || null;
    if (body?.restart_command !== undefined) out.restart_command = String(body.restart_command || '').trim() || null;
    if (body?.start_command !== undefined) out.start_command = String(body.start_command || '').trim() || null;
    if (body?.kill_command !== undefined) out.kill_command = String(body.kill_command || '').trim() || null;
    if (body?.config_json !== undefined) out.config_json = body.config_json ? JSON.stringify(body.config_json) : null;
    if (body?.tags_json !== undefined) out.tags_json = body.tags_json ? JSON.stringify(body.tags_json) : null;
    return out;
  }

  async list() {
    const rows = await this.db.findMany('monitorManagedService', { orderBy: { updated_at: 'desc' } });
    return (rows as ServiceRow[]).map((r) => this.serialize(r));
  }

  async get(id: string) {
    const row = await this.db.findOne('monitorManagedService', { where: { id } });
    if (!row) throw new NotFoundException('Service not found');
    return this.serialize(row as ServiceRow);
  }

  async create(actor: AuthenticatedUser, body: any) {
    const data = this.normalize(body, false);
    const row = await this.db.create('monitorManagedService', {
      data: {
        id: randomUUID(),
        name: data.name,
        slug: data.slug,
        runtime: data.runtime,
        enabled: data.enabled ?? true,
        host: data.host ?? null,
        working_directory: data.working_directory ?? null,
        service_name: data.service_name ?? null,
        command: data.command ?? null,
        args_json: data.args_json ?? null,
        env_json: data.env_json ?? null,
        port: data.port ?? null,
        health_url: data.health_url ?? null,
        log_command: data.log_command ?? null,
        stop_command: data.stop_command ?? null,
        restart_command: data.restart_command ?? null,
        start_command: data.start_command ?? null,
        kill_command: data.kill_command ?? null,
        config_json: data.config_json ?? null,
        tags_json: data.tags_json ?? null,
      },
    });
    await this.auditAction(actor, 'monitor.service.create', row.id, { name: row.name, runtime: row.runtime });
    return this.serialize(row as ServiceRow);
  }

  async update(actor: AuthenticatedUser, id: string, body: any) {
    await this.getRaw(id);
    const data = this.normalize(body, true);
    if (!Object.keys(data).length) return this.get(id);
    const row = await this.db.updateOne('monitorManagedService', { where: { id }, data });
    await this.auditAction(actor, 'monitor.service.update', id, { fields: Object.keys(data) });
    return this.serialize(row as ServiceRow);
  }

  async remove(actor: AuthenticatedUser, id: string) {
    await this.getRaw(id);
    await this.db.deleteOne('monitorManagedService', { where: { id } });
    await this.auditAction(actor, 'monitor.service.delete', id, {});
    return { ok: true };
  }

  async action(actor: AuthenticatedUser, id: string, action: Action, opts?: { dryRun?: boolean }): Promise<any> {
    const svc = await this.getRaw(id);
    this.ensureActionAllowed(actor, svc, action);
    if (!svc.enabled && !['status', 'logs', 'ports', 'health'].includes(action)) throw new BadRequestException('Service is disabled');

    if ((svc.runtime as Runtime) === 'remote-agent') {
      return this.runRemoteAgentAction(actor, svc, action, !!opts?.dryRun);
    }

    const def = this.buildCommand(svc, action);
    if (!def) {
      if (action === 'health') return this.healthCheck(actor, svc);
      throw new BadRequestException(`Action "${action}" is not configured/supported for runtime "${svc.runtime}"`);
    }
    if (opts?.dryRun) {
      return { service: this.serialize(svc), action, dryRun: true, ok: true, command: this.redactText([def.cmd, ...def.args].join(' ')), cwd: svc.working_directory || process.cwd() };
    }
    const result = await this.execCommand(def.cmd, def.args, svc.working_directory || process.cwd(), def.timeoutMs ?? 30000);
    const safeResult = { ...result, stdout: this.redactText(result.stdout), stderr: this.redactText(result.stderr), command: this.redactText(result.command) };
    await this.auditAction(actor, `monitor.service.${action}`, id, { runtime: svc.runtime, serviceName: svc.service_name, ok: result.ok, exitCode: result.exitCode, dryRun: !!opts?.dryRun });
    return { service: this.serialize(svc), action, ...safeResult };
  }

  async status(actor: AuthenticatedUser, id: string) {
    return this.action(actor, id, 'status');
  }

  async dryRun(actor: AuthenticatedUser, id: string, action: Action) {
    return this.action(actor, id, action, { dryRun: true });
  }

  async requestApproval(actor: AuthenticatedUser, id: string, action: Action, reason?: string) {
    await this.getRaw(id);
    const row = await this.db.create('monitorServiceActionApproval', { data: { id: randomUUID(), service_id: id, action, requested_by: actor.id, status: 'pending', reason: reason || null, payload_json: JSON.stringify({ requestedBy: actor.email || actor.name }) } });
    await this.auditAction(actor, 'monitor.service.approval.request', id, { action, approvalId: row.id });
    return row;
  }
  async listApprovals(status?: string) {
    return this.db.findMany('monitorServiceActionApproval', { where: status ? { status } : {}, orderBy: { created_at: 'desc' } as any });
  }
  async approve(actor: AuthenticatedUser, approvalId: string) {
    const row = await this.db.findOne('monitorServiceActionApproval', { where: { id: approvalId } });
    if (!row) throw new NotFoundException('Approval not found');
    const updated = await this.db.updateOne('monitorServiceActionApproval', { where: { id: approvalId }, data: { status: 'approved', approved_by: actor.id } });
    await this.auditAction(actor, 'monitor.service.approval.approve', row.service_id, { approvalId });
    return updated;
  }
  async reject(actor: AuthenticatedUser, approvalId: string, reason?: string) {
    const row = await this.db.findOne('monitorServiceActionApproval', { where: { id: approvalId } });
    if (!row) throw new NotFoundException('Approval not found');
    const updated = await this.db.updateOne('monitorServiceActionApproval', { where: { id: approvalId }, data: { status: 'rejected', approved_by: actor.id, reason: reason || row.reason || null } });
    await this.auditAction(actor, 'monitor.service.approval.reject', row.service_id, { approvalId, reason });
    return updated;
  }
  async executeApproval(actor: AuthenticatedUser, approvalId: string) {
    const row: any = await this.db.findOne('monitorServiceActionApproval', { where: { id: approvalId } });
    if (!row) throw new NotFoundException('Approval not found');
    if (row.status !== 'approved') throw new BadRequestException('Approval must be approved before execution');
    const result = await this.action(actor, row.service_id, row.action);
    await this.db.updateOne('monitorServiceActionApproval', { where: { id: approvalId }, data: { status: 'executed' } });
    return { approvalId, result };
  }
  async recordMetricSnapshot(serviceId: string | null, payload: any) {
    const hostMetrics = await this.metrics();
    const memPct = hostMetrics.memory.totalBytes ? (hostMetrics.memory.usedBytes / hostMetrics.memory.totalBytes) * 100 : null;
    return this.db.create('monitorServiceMetricSnapshot', { data: { id: randomUUID(), service_id: serviceId, host: hostMetrics.host.hostname, cpu_load_1: hostMetrics.host.loadAvg?.[0] ?? null, mem_used_pct: memPct, status_ok: payload?.ok ?? null, payload_json: JSON.stringify(payload || {}) } });
  }
  async listMetricSnapshots(serviceId?: string) {
    return this.db.findMany('monitorServiceMetricSnapshot', { where: serviceId ? { service_id: serviceId } : {}, orderBy: { created_at: 'desc' } as any, take: 100 } as any);
  }

  async metrics() {
    const cpu = os.cpus();
    const totalMem = os.totalmem();
    const freeMem = os.freemem();
    const load = os.loadavg();
    return {
      host: { hostname: os.hostname(), platform: os.platform(), arch: os.arch(), uptimeSec: os.uptime(), loadAvg: load },
      cpu: { cores: cpu.length, model: cpu[0]?.model || null },
      memory: { totalBytes: totalMem, freeBytes: freeMem, usedBytes: totalMem - freeMem },
      process: { pid: process.pid, uptimeSec: process.uptime(), memory: process.memoryUsage() },
      timestamp: new Date().toISOString(),
    };
  }

  async serviceMetrics(actor: AuthenticatedUser, id: string) {
    const svc = await this.getRaw(id);
    const status = await this.action(actor, id, 'status').catch((e) => ({ ok: false, stderr: e?.message || String(e), stdout: '' }));
    const ports = svc.port ? await this.action(actor, id, 'ports').catch((e) => ({ ok: false, stderr: e?.message || String(e), stdout: '' })) : null;
    const health = svc.health_url ? await this.action(actor, id, 'health').catch((e) => ({ ok: false, stderr: e?.message || String(e), stdout: '' })) : null;
    return { service: this.serialize(svc), status, ports, health, hostMetrics: await this.metrics() };
  }

  async restartWithDependencies(actor: AuthenticatedUser, id: string) {
    const svc = await this.getRaw(id);
    const all = (await this.db.findMany('monitorManagedService', {})) as ServiceRow[];
    const map = new Map(all.map((s) => [s.id, s]));
    const bySlug = new Map(all.map((s) => [s.slug, s]));
    const order: ServiceRow[] = [];
    const seen = new Set<string>();
    const visit = (s: ServiceRow) => {
      if (seen.has(s.id)) return;
      seen.add(s.id);
      const deps = parseJson<any>(s.config_json, {}).dependsOn || [];
      for (const dep of deps) {
        const ds = map.get(String(dep)) || bySlug.get(String(dep));
        if (ds) visit(ds);
      }
      order.push(s);
    };
    visit(svc);
    const results = [] as any[];
    for (const s of order) {
      results.push(await this.action(actor, s.id, 'restart'));
    }
    return { ok: results.every((r) => r.ok), order: order.map((s) => ({ id: s.id, name: s.name, slug: s.slug })), results };
  }

  private async getRaw(id: string): Promise<ServiceRow> {
    const row = await this.db.findOne('monitorManagedService', { where: { id } });
    if (!row) throw new NotFoundException('Service not found');
    return row as ServiceRow;
  }

  private serialize(r: ServiceRow) {
    const config = parseJson(r.config_json, {});
    const env = parseJson(r.env_json, {});
    return {
      ...r,
      args: parseJson(r.args_json, []),
      env: this.redactObject(env),
      config: this.redactObject(config),
      tags: parseJson(r.tags_json, []),
    };
  }

  private redactObject(input: any): any {
    if (Array.isArray(input)) return input.map((v) => this.redactObject(v));
    if (!input || typeof input !== 'object') return input;
    const out: any = {};
    for (const [k, v] of Object.entries(input)) {
      if (/token|secret|password|api.?key|authorization|cookie/i.test(k)) out[k] = '[REDACTED]';
      else out[k] = this.redactObject(v);
    }
    return out;
  }

  private redactText(text: string) {
    if (!text) return text;
    return String(text)
      .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
      .replace(/(api[_-]?key\s*[=:]\s*)([^\s"']+)/gi, '$1[REDACTED]')
      .replace(/(password\s*[=:]\s*)([^\s"']+)/gi, '$1[REDACTED]')
      .replace(/(token\s*[=:]\s*)([^\s"']+)/gi, '$1[REDACTED]');
  }

  private ensureControlEnabled() {
    if (this.config.get<boolean>('monitorServiceControl.enabled') === false) return;
    // enabled by default; explicit false disables
  }

  private ensureActionAllowed(actor: AuthenticatedUser, svc: ServiceRow, action: Action) {
    this.ensureControlEnabled();
    if (String((actor as any).role) !== 'system_admin') throw new ForbiddenException('System admin role required');
    const cfg = parseJson<any>(svc.config_json, {});
    const deniedActions: string[] = cfg.deniedActions || [];
    if (deniedActions.includes(action)) throw new ForbiddenException(`Action "${action}" is disabled for this service`);
    const allowedRuntimes = (this.config.get<string[]>('monitorServiceControl.allowedRuntimes') || []).filter(Boolean);
    if (allowedRuntimes.length && !allowedRuntimes.includes(String(svc.runtime))) {
      throw new ForbiddenException(`Runtime "${svc.runtime}" is not allowed by MONITOR_SERVICE_ALLOWED_RUNTIMES`);
    }
  }

  private async auditAction(actor: AuthenticatedUser, action: string, entityId: string, details: any) {
    await this.audit.log({
      actorId: actor.id, actorName: actor.name, actorType: actor.role,
      source: 'api', action, entityType: 'monitor_managed_service', entityId, details,
    } as any);
  }

  private buildCommand(svc: ServiceRow, action: Action): { cmd: string; args: string[]; timeoutMs?: number } | null {
    const name = svc.service_name || '';
    const override = (svc as any)[`${action}_command`] as string | null | undefined;
    if (override) return this.shellLine(override);

    switch (svc.runtime as Runtime) {
      case 'pm2':
        if (!name && !svc.command) return null;
        if (action === 'status') return { cmd: 'pm2', args: ['describe', name || svc.slug] };
        if (action === 'start') return name ? { cmd: 'pm2', args: ['start', name] } : (svc.command ? this.shellLine(svc.command) : null);
        if (action === 'stop') return name ? { cmd: 'pm2', args: ['stop', name] } : null;
        if (action === 'restart') return name ? { cmd: 'pm2', args: ['restart', name] } : null;
        if (action === 'kill') return name ? { cmd: 'pm2', args: ['delete', name] } : null;
        if (action === 'logs') return { cmd: 'pm2', args: ['logs', name || svc.slug, '--lines', '100', '--nostream'] };
        if (action === 'ports') return this.portsCommand(svc);
        return null;
      case 'systemd':
        if (!name) return null;
        if (action === 'status') return { cmd: 'systemctl', args: ['status', name, '--no-pager'] };
        if (action === 'start') return { cmd: 'systemctl', args: ['start', name] };
        if (action === 'stop') return { cmd: 'systemctl', args: ['stop', name] };
        if (action === 'restart') return { cmd: 'systemctl', args: ['restart', name] };
        if (action === 'kill') return { cmd: 'systemctl', args: ['kill', name] };
        if (action === 'logs') return { cmd: 'journalctl', args: ['-u', name, '-n', '100', '--no-pager'] };
        if (action === 'ports') return this.portsCommand(svc);
        return null;
      case 'docker':
        if (!name) return null;
        if (action === 'status') return { cmd: 'docker', args: ['inspect', '--format', '{{json .State}}', name] };
        if (action === 'start') return { cmd: 'docker', args: ['start', name] };
        if (action === 'stop') return { cmd: 'docker', args: ['stop', name] };
        if (action === 'restart') return { cmd: 'docker', args: ['restart', name] };
        if (action === 'kill') return { cmd: 'docker', args: ['kill', name] };
        if (action === 'logs') return { cmd: 'docker', args: ['logs', '--tail', '100', name] };
        if (action === 'ports') return { cmd: 'docker', args: ['port', name] };
        return null;
      case 'windows-service':
        if (!name) return null;
        if (action === 'status') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Get-Service -Name ${psQuote(name)} | Select-Object Name,Status,StartType | ConvertTo-Json -Compress`] };
        if (action === 'start') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Start-Service -Name ${psQuote(name)}; Get-Service -Name ${psQuote(name)} | Select-Object Name,Status | ConvertTo-Json -Compress`] };
        if (action === 'stop') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Stop-Service -Name ${psQuote(name)} -Force; Get-Service -Name ${psQuote(name)} | Select-Object Name,Status | ConvertTo-Json -Compress`] };
        if (action === 'restart') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Restart-Service -Name ${psQuote(name)} -Force; Get-Service -Name ${psQuote(name)} | Select-Object Name,Status | ConvertTo-Json -Compress`] };
        if (action === 'kill') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `$s=Get-Service -Name ${psQuote(name)} -ErrorAction Stop; if($s.Status -ne 'Stopped'){ $p=(Get-CimInstance Win32_Service -Filter "Name='${name.replace(/'/g, "''")}'").ProcessId; if($p){ Stop-Process -Id $p -Force -ErrorAction SilentlyContinue } }; Get-Service -Name ${psQuote(name)} | Select-Object Name,Status | ConvertTo-Json -Compress`] };
        if (action === 'logs') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Get-EventLog -LogName Application -Source ${psQuote(name)} -Newest 50 -ErrorAction SilentlyContinue | Select-Object TimeGenerated,EntryType,Message | ConvertTo-Json -Compress`] };
        if (action === 'ports') return this.portsCommand(svc);
        return null;
      case 'kubernetes': {
        const cfg = parseJson<any>(svc.config_json, {});
        const ns = cfg.namespace || 'default';
        const kind = cfg.kind || 'deployment';
        const resource = name || cfg.resource;
        if (!resource) return null;
        const kubectl = cfg.kubectl || 'kubectl';
        const ctx = cfg.context ? ['--context', String(cfg.context)] : [];
        const base = [kubectl, ...ctx, '-n', String(ns)];
        if (action === 'status') return { cmd: base[0], args: [...base.slice(1), 'get', kind, resource, '-o', 'wide'] };
        if (action === 'start') return { cmd: base[0], args: [...base.slice(1), 'scale', `${kind}/${resource}`, '--replicas=' + String(cfg.replicas ?? 1)] };
        if (action === 'stop') return { cmd: base[0], args: [...base.slice(1), 'scale', `${kind}/${resource}`, '--replicas=0'] };
        if (action === 'restart') return { cmd: base[0], args: [...base.slice(1), 'rollout', 'restart', `${kind}/${resource}`] };
        if (action === 'kill') return { cmd: base[0], args: [...base.slice(1), 'delete', 'pod', '-l', String(cfg.selector || `app=${resource}`), '--force', '--grace-period=0'] };
        if (action === 'logs') return { cmd: base[0], args: [...base.slice(1), 'logs', `${kind}/${resource}`, '--tail=100'] };
        if (action === 'ports') return { cmd: base[0], args: [...base.slice(1), 'get', 'svc', '-o', 'wide'] };
        if (action === 'health') return { cmd: base[0], args: [...base.slice(1), 'rollout', 'status', `${kind}/${resource}`, '--timeout=20s'] };
        if (action === 'rollout') return { cmd: base[0], args: [...base.slice(1), 'rollout', 'status', `${kind}/${resource}`, '--watch=false'] };
        return null;
      }
      case 'remote-agent':
        return null; // handled specially
      default:
        return null;
    }
  }

  private portsCommand(svc: ServiceRow) {
    if (svc.port) {
      if (process.platform === 'win32') return { cmd: 'powershell', args: ['-NoProfile', '-Command', `Get-NetTCPConnection -LocalPort ${Number(svc.port)} -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,State,OwningProcess | ConvertTo-Json -Compress`] };
      return { cmd: 'sh', args: ['-lc', `ss -ltnp | grep ':${Number(svc.port)} ' || netstat -ltnp 2>/dev/null | grep ':${Number(svc.port)} ' || true`] };
    }
    return this.shellLine(process.platform === 'win32' ? 'Get-NetTCPConnection -State Listen | Select-Object -First 30 LocalAddress,LocalPort,OwningProcess | ConvertTo-Json -Compress' : "ss -ltnp | head -n 30 || netstat -ltnp | head -n 30");
  }

  private async runRemoteAgentAction(actor: AuthenticatedUser, svc: ServiceRow, action: Action, dryRun: boolean) {
    const cfg = parseJson<any>(svc.config_json, {});
    const agentUrl = String(cfg.agentUrl || '').replace(/\/$/, '');
    if (!agentUrl) throw new BadRequestException('remote-agent runtime requires config_json.agentUrl');
    const payload = { action, service: { id: svc.id, slug: svc.slug, name: svc.name, service_name: svc.service_name, port: svc.port, config: cfg }, dryRun };
    if (dryRun) return { service: this.serialize(svc), action, dryRun: true, ok: true, command: `POST ${agentUrl}/v1/agent/services/action`, payload };
    const res = await fetch(`${agentUrl}/v1/agent/services/action`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(cfg.agentToken ? { authorization: `Bearer ${cfg.agentToken}` } : {}) },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    const data = await res.json().catch(async () => ({ stdout: await res.text().catch(() => '') }));
    const result = { ok: res.ok && data?.ok !== false, action, exitCode: data?.exitCode ?? (res.ok ? 0 : 1), signal: null, stdout: data?.stdout || JSON.stringify(data), stderr: data?.stderr || '', timedOut: false, durationMs: data?.durationMs || 0, command: `POST ${agentUrl}/v1/agent/services/action` };
    await this.auditAction(actor, `monitor.service.${action}`, svc.id, { runtime: svc.runtime, serviceName: svc.service_name, ok: result.ok, remote: true });
    return { service: this.serialize(svc), ...result, remote: data };
  }

  private async healthCheck(actor: AuthenticatedUser, svc: ServiceRow): Promise<any> {
    if (svc.health_url) {
      try {
        const res = await fetch(svc.health_url, { signal: AbortSignal.timeout(10000) });
        const text = await res.text().catch(() => '');
        const result = { ok: res.ok, action: 'health', exitCode: res.ok ? 0 : 1, signal: null, stdout: text.slice(0, 2000), stderr: '', timedOut: false, durationMs: 0, command: `GET ${svc.health_url}`, httpStatus: res.status };
        await this.auditAction(actor, 'monitor.service.health', svc.id, { ok: result.ok, httpStatus: res.status });
        return { service: this.serialize(svc), ...result };
      } catch (e: any) {
        return { service: this.serialize(svc), ok: false, action: 'health', exitCode: 1, signal: null, stdout: '', stderr: e?.message || String(e), timedOut: false, durationMs: 0, command: `GET ${svc.health_url}` };
      }
    }
    // fallback: status command as health signal
    const status: any = await this.action(actor, svc.id, 'status');
    return { ...status, action: 'health' };
  }

  private shellLine(command: string) {
    if (process.platform === 'win32') return { cmd: 'powershell', args: ['-NoProfile', '-Command', command] };
    return { cmd: 'sh', args: ['-lc', command] };
  }

  private execCommand(cmd: string, args: string[], cwd: string, timeoutMs: number) {
    return new Promise<{ ok: boolean; exitCode: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean; durationMs: number; command: string }>((resolvePromise) => {
      const started = Date.now();
      const child = spawn(cmd, args, { cwd: existsSync(cwd) ? cwd : process.cwd(), env: process.env, windowsHide: true });
      let stdout = ''; let stderr = ''; let timedOut = false;
      const max = 256 * 1024;
      child.stdout.on('data', (d) => { if (stdout.length < max) stdout += String(d).slice(0, max - stdout.length); });
      child.stderr.on('data', (d) => { if (stderr.length < max) stderr += String(d).slice(0, max - stderr.length); });
      const timer = setTimeout(() => { timedOut = true; try { child.kill('SIGTERM'); } catch {} setTimeout(() => { try { child.kill('SIGKILL'); } catch {} }, 1500).unref?.(); }, timeoutMs);
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        resolvePromise({ ok: code === 0 && !timedOut, exitCode: code, signal: signal as any, stdout: stdout.trim(), stderr: stderr.trim(), timedOut, durationMs: Date.now() - started, command: [cmd, ...args].join(' ') });
      });
      child.on('error', (err) => {
        clearTimeout(timer);
        resolvePromise({ ok: false, exitCode: null, signal: null, stdout: stdout.trim(), stderr: (stderr + '\n' + err.message).trim(), timedOut, durationMs: Date.now() - started, command: [cmd, ...args].join(' ') });
      });
    });
  }
}

function psQuote(v: string) { return `'${String(v).replace(/'/g, "''")}'`; }
