// Turns the browser's device info into the readable summary stored in
// stats.device_info (the same fields the v2 admin dashboard shows).

import { UAParser } from "ua-parser-js";

const str = (value: unknown, max = 512) => (typeof value === "string" ? value.slice(0, max) : "");

export function describeDevice(raw: unknown): string {
  const device = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const ua = UAParser(str(device.userAgent));

  return JSON.stringify({
    lang: str(device.lang, 32),
    mobile: device.mobile === true,
    screenSize: str(device.screenSize, 32),
    browserName: ua.browser.name,
    browserVersion: ua.browser.version,
    browserType: ua.browser.type,
    cpuChip: ua.cpu.architecture,
    device: [ua.device.type, [ua.device.vendor, ua.device.model].filter(Boolean).join(" ")].filter(Boolean).join(" - "),
    engine: [ua.engine.name, ua.engine.version].filter(Boolean).join(" - "),
    os: [ua.os.name, ua.os.version].filter(Boolean).join(" - "),
  });
}
