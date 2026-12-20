// Records a page_view event for every page except the noindex (admin) ones.
// The server drops events from bots.

import type { AnalyticsRequest } from "../../shared/types.ts";
import { postJSON } from "./api.ts";
import { connectionType, deviceInfo, visitorId } from "./visitor.ts";

function referrerDomain(): string | null {
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : "";
    return host && host !== location.hostname ? host : null;
  } catch {
    return null;
  }
}

if (!document.querySelector('meta[name="robots"][content~="noindex"]')) {
  const event: AnalyticsRequest = {
    type: "page_view",
    uuid: visitorId(),
    path: location.pathname,
    referrer: referrerDomain(),
    device: deviceInfo(),
    connection: connectionType(),
  };
  postJSON("/api/analytics", event, { keepalive: true }).catch(() => {});
}
