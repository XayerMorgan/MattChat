import { NextResponse } from "next/server";
import fs from "fs";
import {
  deleteKey,
  getKeyStorePath,
  getKeyStoreRelativePath,
  listKeySlotsPublic,
  upsertKey,
  upsertKeys,
  type KeySlotId,
  type UpsertKeyInput,
} from "@/lib/keys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** List key slots with masked secrets only */
export async function GET() {
  const storePath = getKeyStorePath();
  const exists = fs.existsSync(storePath);
  let updatedAt: string | undefined;
  if (exists) {
    try {
      updatedAt = fs.statSync(storePath).mtime.toISOString();
    } catch {
      /* ignore */
    }
  }
  return NextResponse.json({
    ok: true,
    slots: listKeySlotsPublic(),
    storage: {
      relativePath: getKeyStoreRelativePath(),
      exists,
      updatedAt,
      gitignored: true,
      note: "Keys and base URLs are saved on this machine only and are not committed to git.",
    },
  });
}

/** Save / update a key or batch of keys */
export async function PUT(request: Request) {
  try {
    const body = await request.json();
    const rawItems: unknown[] = Array.isArray(body)
      ? body
      : Array.isArray(body?.items)
        ? body.items
        : body?.id
          ? [body]
          : [];

    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: "id or items array is required" },
        { status: 400 }
      );
    }

    const inputs: UpsertKeyInput[] = [];
    for (const item of rawItems) {
      const obj = (item || {}) as Record<string, unknown>;
      const id = obj.id as KeySlotId;
      if (id) {
        inputs.push({
          id,
          apiKey: typeof obj.apiKey === "string" ? obj.apiKey : undefined,
          clearKey: Boolean(obj.clearKey),
          baseUrl: typeof obj.baseUrl === "string" ? obj.baseUrl : undefined,
          label: typeof obj.label === "string" ? obj.label : undefined,
        });
      }
    }

    if (inputs.length === 0) {
      return NextResponse.json(
        { error: "No valid key inputs provided" },
        { status: 400 }
      );
    }

    if (inputs.length === 1) {
      const slot = upsertKey(inputs[0]);
      return NextResponse.json({ ok: true, slot, slots: listKeySlotsPublic() });
    }

    const slots = upsertKeys(inputs);
    return NextResponse.json({ ok: true, slots });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id") as KeySlotId | null;
    if (!id) {
      return NextResponse.json({ error: "id is required" }, { status: 400 });
    }
    deleteKey(id);
    return NextResponse.json({ ok: true, slots: listKeySlotsPublic() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
