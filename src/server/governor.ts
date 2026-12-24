import { execFile } from 'node:child_process';
import { cpus, platform } from 'node:os';
import type { Runtime, Settings } from '../shared/contracts.ts';

/** Watches the computer while work is running, and says when new work has to wait. Samples nothing when idle. */
export class Governor {
  private lastCpu = cpuTimes();
  private lastSample = 0;
  loadPercent: number | null = null;
  memoryPressure: Runtime['measured']['memoryPressure'] = 'unknown';
  private highSince: number | null = null;

  sample(maxLoadPercent: number, now = Date.now()): void {
    if (now - this.lastSample < 2000) return;
    const cpu = cpuTimes();
    const total = cpu.total - this.lastCpu.total;
    // A gap means HIVE was idle. The average over that time says nothing about now.
    if (total > 0 && now - this.lastSample < 10_000) this.loaded(Math.round(100 * (1 - (cpu.idle - this.lastCpu.idle) / total)), maxLoadPercent, now);
    else this.idle();
    this.lastCpu = cpu;
    this.lastSample = now;
    if (platform() === 'darwin') {
      execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 1000 }, (error, out) => {
        const level = Number(out);
        this.memoryPressure = error ? 'unknown' : level >= 4 ? 'critical' : level >= 2 ? 'warn' : 'normal';
      });
    }
  }

  /** Notes a measured load, and since when it has been above the limit. */
  loaded(percent: number, maxLoadPercent: number, now = Date.now()): void {
    this.loadPercent = percent;
    if (percent > maxLoadPercent) this.highSince ??= now;
    else this.highSince = null;
  }

  /** The reason to start nothing new, or null. */
  hold(settings: Settings, now = Date.now()): string | null {
    if (!settings.pauseOnPressure) return null;
    if (this.memoryPressure === 'critical' || this.memoryPressure === 'warn') return 'This computer is low on memory. New tasks wait until it recovers.';
    // Short peaks are normal. Only lasting load holds work back.
    if (this.highSince !== null && now - this.highSince > 8000) return `The processor has been above ${settings.maxLoadPercent}% for a while. New tasks wait until it calms down.`;
    return null;
  }

  idle(): void { this.loadPercent = null; this.highSince = null; }
}

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const { times } of cpus()) { idle += times.idle; total += times.user + times.nice + times.sys + times.idle + times.irq; }
  return { idle, total };
}

/** Low power mode halves the work and never keeps a model in memory. */
export function effectiveLimits(s: Settings): { workers: number; model: number; tools: number; keepAlive: string } {
  const cores = Math.max(1, cpus().length - 2);
  return s.lowPower
    ? { workers: Math.min(2, s.maxWorkers), model: 1, tools: 1, keepAlive: '0' }
    : { workers: s.maxWorkers, model: s.maxModelSlots, tools: Math.min(s.maxWorkers, cores), keepAlive: '2m' };
}
