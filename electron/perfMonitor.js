'use strict';

const os = require('os');
const { app, powerMonitor } = require('electron');

let prevCpuSnapshot = null;

function readCpuTimesAggregate() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    if (!cpu || !cpu.times) continue;
    idle += cpu.times.idle;
    total +=
      cpu.times.user +
      cpu.times.nice +
      cpu.times.sys +
      cpu.times.idle +
      cpu.times.irq;
  }
  return { idle, total, model: cpus[0]?.model || '' };
}

function sampleCpuPercent() {
  const curr = readCpuTimesAggregate();
  if (!prevCpuSnapshot) {
    prevCpuSnapshot = curr;
    return { cpuPercent: 0, cpuModel: curr.model };
  }
  const idleDiff = curr.idle - prevCpuSnapshot.idle;
  const totalDiff = curr.total - prevCpuSnapshot.total;
  prevCpuSnapshot = curr;

  if (totalDiff <= 0) {
    return { cpuPercent: 0, cpuModel: curr.model };
  }
  const busy = Math.max(0, Math.min(100, Math.round(((totalDiff - idleDiff) / totalDiff) * 100)));
  return { cpuPercent: busy, cpuModel: curr.model };
}

function getPerformanceMetrics(activeGameStartedAtMs = null) {
  const { cpuPercent, cpuModel } = sampleCpuPercent();
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const ramTotalGb = Number((totalBytes / (1024 * 1024 * 1024)).toFixed(1));
  const ramUsedGb = Number((usedBytes / (1024 * 1024 * 1024)).toFixed(1));
  const ramPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 100) : 0;

  let launcherRamMb = 0;
  try {
    const metrics = app.getAppMetrics();
    let workingSetKb = 0;
    for (const m of metrics) {
      workingSetKb += m?.memory?.workingSetSize || 0;
    }
    launcherRamMb = Math.round(workingSetKb / 1024);
  } catch {
    launcherRamMb = Math.round(process.memoryUsage().rss / (1024 * 1024));
  }

  let onBattery = null;
  try {
    onBattery = Boolean(powerMonitor.isOnBatteryPower());
  } catch {
    onBattery = null;
  }

  const sessionSeconds =
    typeof activeGameStartedAtMs === 'number' && activeGameStartedAtMs > 0
      ? Math.max(0, Math.floor((Date.now() - activeGameStartedAtMs) / 1000))
      : 0;

  return {
    cpuPercent,
    ramUsedGb,
    ramTotalGb,
    ramPercent,
    launcherRamMb,
    onBattery,
    batteryPercent: null,
    sessionSeconds,
    cpuModel,
    sampledAt: Date.now(),
  };
}

module.exports = {
  getPerformanceMetrics,
};
