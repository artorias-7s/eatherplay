export interface WebHidCollectionInfo {
  usagePage?: number;
  usage?: number;
  outputReports?: Array<{ reportId?: number }>;
}

export interface WebHidDeviceLike {
  opened: boolean;
  vendorId: number;
  productId: number;
  productName?: string;
  collections?: WebHidCollectionInfo[];
  open: () => Promise<void>;
  close: () => Promise<void>;
  sendReport: (reportId: number, data: Uint8Array) => Promise<void>;
}

interface NavigatorHidLike {
  getDevices: () => Promise<WebHidDeviceLike[]>;
  requestDevice: (options: {
    filters: Array<{ vendorId?: number; productId?: number }>;
  }) => Promise<WebHidDeviceLike[]>;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

type ExtendedGamepad = Gamepad & {
  vibrationActuator?: {
    effects?: string[];
    playEffect?: (
      type: string,
      params: {
        startDelay: number;
        duration: number;
        weakMagnitude?: number;
        strongMagnitude?: number;
        leftTrigger?: number;
        rightTrigger?: number;
      },
    ) => Promise<string>;
  };
  hapticActuators?: {
    pulse?: (value: number, duration: number) => Promise<boolean>;
  }[];
};

const HID_VENDOR_COMPAT = 0x054c;
const HID_VENDOR_XINPUT = 0x045e;
const SUPPORTED_HID_VENDORS = new Set([HID_VENDOR_COMPAT, HID_VENDOR_XINPUT]);

const NEXTGEN_BT_PIDS = new Set([0x0ce6, 0x0df2]);
const CLASSIC_BT_PIDS = new Set([0x05c4, 0x09cc]);

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeBtHidCrc32(
  seedByte: number,
  reportId: number,
  payloadWithoutCrc: Uint8Array,
): number {
  let crc = 0xffffffff;
  crc = CRC32_TABLE[(crc ^ seedByte) & 0xff] ^ (crc >>> 8);
  crc = CRC32_TABLE[(crc ^ reportId) & 0xff] ^ (crc >>> 8);
  for (let i = 0; i < payloadWithoutCrc.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ payloadWithoutCrc[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function clampUnit(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function buildNextGenBtReport31(weakMag: number, strongMag: number): Uint8Array {
  const data = new Uint8Array(77);
  data[0] = 0x02;
  data[1] = 0x03;
  data[2] = 0x00;
  data[3] = Math.round(clampUnit(weakMag) * 255);
  data[4] = Math.round(clampUnit(strongMag) * 255);

  const crc = computeBtHidCrc32(0xa2, 0x31, data.subarray(0, 73));
  data[73] = crc & 0xff;
  data[74] = (crc >>> 8) & 0xff;
  data[75] = (crc >>> 16) & 0xff;
  data[76] = (crc >>> 24) & 0xff;
  return data;
}

function buildNextGenUsbReport02(weakMag: number, strongMag: number): Uint8Array {
  const data = new Uint8Array(47);
  data[0] = 0x03;
  data[1] = 0x00;
  data[2] = Math.round(clampUnit(weakMag) * 255);
  data[3] = Math.round(clampUnit(strongMag) * 255);
  return data;
}

function buildClassicBtReport11(weakMag: number, strongMag: number): Uint8Array {
  const data = new Uint8Array(77);
  data[0] = 0xc0;
  data[1] = 0x00;
  data[2] = 0x01;
  data[5] = Math.round(clampUnit(weakMag) * 255);
  data[6] = Math.round(clampUnit(strongMag) * 255);

  const crc = computeBtHidCrc32(0xa2, 0x11, data.subarray(0, 73));
  data[73] = crc & 0xff;
  data[74] = (crc >>> 8) & 0xff;
  data[75] = (crc >>> 16) & 0xff;
  data[76] = (crc >>> 24) & 0xff;
  return data;
}

function buildClassicUsbReport05(weakMag: number, strongMag: number): Uint8Array {
  const data = new Uint8Array(31);
  data[0] = 0x01;
  data[3] = Math.round(clampUnit(weakMag) * 255);
  data[4] = Math.round(clampUnit(strongMag) * 255);
  return data;
}

function getHidManager(): NavigatorHidLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { hid?: NavigatorHidLike };
  return nav.hid ?? null;
}

function hasOutputReport(device: WebHidDeviceLike, reportId: number): boolean {
  if (!Array.isArray(device.collections)) return false;
  return device.collections.some(
    (c) =>
      Array.isArray(c.outputReports) &&
      c.outputReports.some((r) => Number(r.reportId) === reportId),
  );
}

function isGamepadCollection(device: WebHidDeviceLike): boolean {
  if (!Array.isArray(device.collections) || device.collections.length === 0) {
    return true;
  }
  return device.collections.some(
    (c) =>
      Number(c.usagePage) === 1 &&
      (Number(c.usage) === 5 || Number(c.usage) === 4),
  );
}

class HapticsEngine {
  private enabled = true;
  private activePadIndex: number | null = null;
  private hidDevices: WebHidDeviceLike[] = [];
  private hidInitialized = false;
  private hidStopTimers = new Map<WebHidDeviceLike, number>();
  private lastMicroPulseAt = 0;
  private bluetoothFallbackActive = false;

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    if (!enabled) {
      void this.stopAllHidRumble();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setActivePadIndex(index: number | null) {
    this.activePadIndex = index;
  }

  getHidDeviceCount(): number {
    return this.hidDevices.length;
  }

  getActiveTransportLabel(): string {
    if (this.hidDevices.length > 0 && this.bluetoothFallbackActive) {
      return 'Bluetooth WebHID';
    }
    if (this.hidDevices.length > 0) {
      return 'Gamepad + WebHID Ready';
    }
    return 'Standard Gamepad';
  }

  private deduplicateHidDevices(devices: WebHidDeviceLike[]): WebHidDeviceLike[] {
    const byKey = new Map<string, WebHidDeviceLike>();
    for (const dev of devices) {
      if (!SUPPORTED_HID_VENDORS.has(dev.vendorId) || !isGamepadCollection(dev)) {
        continue;
      }
      const key = `${dev.vendorId}:${dev.productId}:${dev.productName || ''}`;
      const existing = byKey.get(key);
      if (!existing) {
        byKey.set(key, dev);
        continue;
      }
      const existingHasBt = hasOutputReport(existing, 0x31) || hasOutputReport(existing, 0x11);
      const nextHasBt = hasOutputReport(dev, 0x31) || hasOutputReport(dev, 0x11);
      if (nextHasBt && !existingHasBt) {
        byKey.set(key, dev);
      }
    }
    return Array.from(byKey.values());
  }

  private async refreshAuthorizedHidDevices(): Promise<WebHidDeviceLike[]> {
    const hid = getHidManager();
    if (!hid) {
      this.hidDevices = [];
      return [];
    }

    if (!this.hidInitialized) {
      this.hidInitialized = true;
      hid.addEventListener?.('connect', () => {
        void this.refreshAuthorizedHidDevices();
      });
      hid.addEventListener?.('disconnect', () => {
        void this.refreshAuthorizedHidDevices();
      });
    }

    try {
      const devices = await hid.getDevices();
      const filtered = this.deduplicateHidDevices(devices);
      this.hidDevices = filtered;
      return filtered;
    } catch {
      return this.hidDevices;
    }
  }

  async pairBluetoothController(): Promise<{
    paired: boolean;
    deviceName: string | null;
    transport: string;
    message: string;
  }> {
    const hid = getHidManager();
    if (!hid) {
      return {
        paired: false,
        deviceName: null,
        transport: 'unavailable',
        message: 'WebHID is not supported in this runtime.',
      };
    }

    try {
      const picked = await hid.requestDevice({
        filters: [
          { vendorId: HID_VENDOR_COMPAT },
          { vendorId: HID_VENDOR_XINPUT },
        ],
      });
      const matching = picked.filter((d) => SUPPORTED_HID_VENDORS.has(d.vendorId));
      const all = await this.refreshAuthorizedHidDevices();
      const target = matching[0] || all[0] || picked[0] || null;
      if (!target) {
        return {
          paired: false,
          deviceName: null,
          transport: 'none',
          message:
            'No Bluetooth HID controller selected. Connect your wireless controller in Windows first.',
        };
      }

      if (!target.opened) {
        await target.open();
      }
      if (!this.hidDevices.includes(target)) {
        this.hidDevices = [target, ...this.hidDevices];
      }

      if (this.enabled) {
        await this.sendHidPulse(target, 220, 0.72, 0.78);
      }

      return {
        paired: true,
        deviceName: target.productName || 'Wireless Controller',
        transport: 'WebHID',
        message: `Calibrated Bluetooth WebHID rumble for ${target.productName || 'Wireless Controller'}.`,
      };
    } catch (err) {
      return {
        paired: false,
        deviceName: null,
        transport: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to open Bluetooth HID controller.',
      };
    }
  }

  private async ensureOpened(device: WebHidDeviceLike): Promise<boolean> {
    try {
      if (!device.opened) {
        await device.open();
      }
      return device.opened;
    } catch {
      return false;
    }
  }

  private async dispatchHidPacket(
    device: WebHidDeviceLike,
    weakMag: number,
    strongMag: number,
  ): Promise<boolean> {
    if (device.vendorId !== HID_VENDOR_COMPAT) {
      return false;
    }

    const opened = await this.ensureOpened(device);
    if (!opened) return false;

    const pid = Number(device.productId);
    const isNextGen = NEXTGEN_BT_PIDS.has(pid) || hasOutputReport(device, 0x31) || hasOutputReport(device, 0x02);
    const isClassic = CLASSIC_BT_PIDS.has(pid) || hasOutputReport(device, 0x11) || hasOutputReport(device, 0x05);

    if (isNextGen) {
      const preferBt = hasOutputReport(device, 0x31) || !hasOutputReport(device, 0x02);
      if (preferBt) {
        try {
          await device.sendReport(0x31, buildNextGenBtReport31(weakMag, strongMag));
          return true;
        } catch {
          try {
            await device.sendReport(0x02, buildNextGenUsbReport02(weakMag, strongMag));
            return true;
          } catch {
            return false;
          }
        }
      }
      try {
        await device.sendReport(0x02, buildNextGenUsbReport02(weakMag, strongMag));
        return true;
      } catch {
        return false;
      }
    }

    if (isClassic) {
      const preferBt = hasOutputReport(device, 0x11) || !hasOutputReport(device, 0x05);
      if (preferBt) {
        try {
          await device.sendReport(0x11, buildClassicBtReport11(weakMag, strongMag));
          return true;
        } catch {
          try {
            await device.sendReport(0x05, buildClassicUsbReport05(weakMag, strongMag));
            return true;
          } catch {
            return false;
          }
        }
      }
      try {
        await device.sendReport(0x05, buildClassicUsbReport05(weakMag, strongMag));
        return true;
      } catch {
        return false;
      }
    }

    try {
      await device.sendReport(0x31, buildNextGenBtReport31(weakMag, strongMag));
      return true;
    } catch {
      try {
        await device.sendReport(0x11, buildClassicBtReport11(weakMag, strongMag));
        return true;
      } catch {
        return false;
      }
    }
  }

  private async sendHidPulse(
    device: WebHidDeviceLike,
    durationMs: number,
    weakMag: number,
    strongMag: number,
  ): Promise<boolean> {
    const existingTimer = this.hidStopTimers.get(device);
    if (existingTimer !== undefined) {
      window.clearTimeout(existingTimer);
      this.hidStopTimers.delete(device);
    }

    const ok = await this.dispatchHidPacket(device, weakMag, strongMag);
    if (!ok) return false;

    this.bluetoothFallbackActive = true;
    const clampedMs = Math.max(18, Math.min(2000, durationMs));
    const timer = window.setTimeout(() => {
      this.hidStopTimers.delete(device);
      void this.dispatchHidPacket(device, 0, 0);
    }, clampedMs);
    this.hidStopTimers.set(device, timer);
    return true;
  }

  private async stopAllHidRumble(): Promise<void> {
    for (const [device, timer] of this.hidStopTimers.entries()) {
      window.clearTimeout(timer);
      this.hidStopTimers.delete(device);
      void this.dispatchHidPacket(device, 0, 0);
    }
  }

  private triggerLayer1GamepadApi(
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number,
  ): { fired: boolean; hasBluetoothCompatPad: boolean } {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) {
      return { fired: false, hasBluetoothCompatPad: false };
    }

    const pads = navigator.getGamepads();
    const ordered: ExtendedGamepad[] = [];

    if (this.activePadIndex !== null && pads[this.activePadIndex]?.connected) {
      ordered.push(pads[this.activePadIndex] as ExtendedGamepad);
    }
    for (let i = 0; i < pads.length; i += 1) {
      const p = pads[i];
      if (p && p.connected && i !== this.activePadIndex) {
        ordered.push(p as ExtendedGamepad);
      }
    }

    let fired = false;
    let hasBluetoothCompatPad = false;

    for (const gp of ordered) {
      const isCompatHidId = /054c|wireless controller/i.test(gp.id);
      if (isCompatHidId) {
        hasBluetoothCompatPad = true;
      }

      const actuator = gp.vibrationActuator;
      if (actuator?.playEffect) {
        fired = true;
        actuator
          .playEffect('dual-rumble', {
            startDelay: 0,
            duration: durationMs,
            weakMagnitude: clampUnit(weakMagnitude),
            strongMagnitude: clampUnit(strongMagnitude),
          })
          .catch(() => {
            if (isCompatHidId) {
              void this.triggerLayer2HidFallback(durationMs, weakMagnitude, strongMagnitude);
            }
          });
        break;
      }

      const legacyActuator = gp.hapticActuators?.[0];
      if (legacyActuator?.pulse) {
        fired = true;
        const strength = Math.max(clampUnit(weakMagnitude), clampUnit(strongMagnitude));
        legacyActuator.pulse(strength, durationMs).catch(() => undefined);
        break;
      }
    }

    return { fired, hasBluetoothCompatPad };
  }

  private async triggerLayer2HidFallback(
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number,
  ): Promise<boolean> {
    const devices =
      this.hidDevices.length > 0
        ? this.hidDevices
        : await this.refreshAuthorizedHidDevices();

    if (devices.length === 0) {
      return false;
    }

    const target =
      devices.find((d) => hasOutputReport(d, 0x31) || hasOutputReport(d, 0x11)) || devices[0];
    return this.sendHidPulse(target, durationMs, weakMagnitude, strongMagnitude);
  }

  private hasBluetoothHidDevice(): boolean {
    return this.hidDevices.some(
      (d) => hasOutputReport(d, 0x31) || hasOutputReport(d, 0x11),
    );
  }

  triggerRumble(
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number,
  ): boolean {
    if (!this.enabled || typeof navigator === 'undefined') return false;

    if (this.hasBluetoothHidDevice()) {
      void this.triggerLayer2HidFallback(durationMs, weakMagnitude, strongMagnitude);
      return true;
    }

    const { fired } = this.triggerLayer1GamepadApi(
      durationMs,
      weakMagnitude,
      strongMagnitude,
    );

    if (!fired && this.hidDevices.length > 0) {
      void this.triggerLayer2HidFallback(durationMs, weakMagnitude, strongMagnitude);
      return true;
    }

    return fired;
  }

  async triggerRumbleAsync(
    durationMs: number,
    weakMagnitude: number,
    strongMagnitude: number,
  ): Promise<{ fired: boolean; transport: string }> {
    if (!this.enabled || typeof navigator === 'undefined') {
      return { fired: false, transport: 'disabled' };
    }

    const devices =
      this.hidDevices.length > 0
        ? this.hidDevices
        : await this.refreshAuthorizedHidDevices();

    const btTarget = devices.find(
      (d) => hasOutputReport(d, 0x31) || hasOutputReport(d, 0x11),
    );
    if (btTarget) {
      const sent = await this.sendHidPulse(btTarget, durationMs, weakMagnitude, strongMagnitude);
      if (sent) {
        return { fired: true, transport: 'Bluetooth WebHID' };
      }
    }

    const { fired: layer1Fired } = this.triggerLayer1GamepadApi(
      durationMs,
      weakMagnitude,
      strongMagnitude,
    );
    if (layer1Fired) {
      return { fired: true, transport: 'Gamepad Vibration Actuator' };
    }

    if (devices.length > 0) {
      const sent = await this.sendHidPulse(devices[0], durationMs, weakMagnitude, strongMagnitude);
      if (sent) {
        return { fired: true, transport: 'Bluetooth WebHID' };
      }
    }

    return { fired: false, transport: 'none' };
  }

  private fireMicroPulse(
    durationMs = 34,
    weakMagnitude = 0.35,
    strongMagnitude = 0.15,
  ) {
    if (!this.enabled) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastMicroPulseAt < 75) return;
    this.lastMicroPulseAt = now;
    this.triggerRumble(durationMs, weakMagnitude, strongMagnitude);
  }

  pulseNav() {
    this.fireMicroPulse(30, 0.35, 0.15);
  }

  pulseConfirm() {
    this.fireMicroPulse(42, 0.35, 0.15);
  }

  pulseNotification() {
    this.fireMicroPulse(40, 0.35, 0.15);
  }

  pulseTest(): boolean {
    return this.triggerRumble(240, 0.78, 0.85);
  }

  async pulseTestDetailed(): Promise<{ fired: boolean; transport: string }> {
    return this.triggerRumbleAsync(240, 0.78, 0.85);
  }
}

export const hapticsEngine = new HapticsEngine();
