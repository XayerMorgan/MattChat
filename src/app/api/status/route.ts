import { NextResponse } from "next/server";
import { APP_BRAND, APP_VERSION } from "@/lib/appMeta";
import { connectionManager } from "@/lib/connections.server";
import { getHostConfig } from "@/lib/host.server";
import { resolveApiKey } from "@/lib/keys";
import { DEFAULT_LM_STUDIO_BASE_URL } from "@/lib/providers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Public host status — safe for any client.
 * Used to show Local vs Server mode and capacity.
 */
export async function GET() {
  const status = connectionManager.publicStatus();
  const cfg = getHostConfig();
  const lmKey = resolveApiKey("lmstudio");
  return NextResponse.json({
    ...status,
    brand: APP_BRAND,
    version: APP_VERSION,
    allowClientBaseUrl: cfg.allowClientBaseUrl,
    lmStudioDefaultBaseUrl: lmKey.baseUrl || DEFAULT_LM_STUDIO_BASE_URL,
  });
}
