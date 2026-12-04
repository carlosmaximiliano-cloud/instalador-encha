import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";

// vendas S1 (auditoria): a rota repassa o `pais` do corpo ao pairStart — sem
// isto, o teste de license-pairing.ts passa e o país nunca chega ao Console.
// SQLite temporário real (pairing-store, audit, rate limit); Console falso.
let tmpDir: string;
beforeEach(() => {
  vi.resetModules();
  tmpDir = mkdtempSync(path.join(tmpdir(), "encha-setup-pair-start-route-"));
  process.env.DB_PATH = path.join(tmpDir, "panel.db");
  process.env.MASTER_KEY_PATH = path.join(tmpDir, "master.key");
});
afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
  delete process.env.MASTER_KEY_PATH;
  for (const m of ["@/lib/auth/require-token", "@/lib/csrf", "@/lib/locale", "@/lib/release-info", "@/lib/license-pairing"]) vi.doUnmock(m);
});

function req(body: unknown): NextRequest {
  return new NextRequest("https://painel.exemplo.com/api/license/pair/start", {
    method: "POST",
    headers: { origin: "https://painel.exemplo.com", host: "painel.exemplo.com", "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function mocks() {
  vi.doMock("@/lib/auth/require-token", () => ({
    requireSessionToken: vi.fn(async () => ({ session: { user: "tester" }, token: "tok" })),
  }));
  vi.doMock("@/lib/csrf", () => ({
    verifyCsrf: vi.fn(async () => true),
    verifyOrigin: vi.fn(() => true),
    getClientIp: vi.fn(() => "127.0.0.1"),
  }));
  vi.doMock("@/lib/locale", () => ({ resolveLocale: vi.fn(async () => "pt") }));
  vi.doMock("@/lib/release-info", async (orig) => ({
    ...(await orig<typeof import("@/lib/release-info")>()),
    fetchLatestRelease: vi.fn(async () => {
      throw new Error("sem rede no teste");
    }),
  }));
  const pairStart = vi.fn(async () => ({ sessionId: "s".repeat(32), codigo: "ENCHAT-AAAAAA", expiraEm: Math.floor(Date.now() / 1000) + 900 }));
  vi.doMock("@/lib/license-pairing", async (orig) => ({ ...(await orig<typeof import("@/lib/license-pairing")>()), pairStart }));
  return { pairStart };
}

describe("POST /api/license/pair/start — país (vendas S1)", () => {
  it("repassa o país do corpo ao pairStart", async () => {
    const { pairStart } = await mocks();
    const { POST } = await import("./route");
    const res = await POST(req({ stackId: "enchat", pais: "PT" }));
    expect(res.status).toBe(200);
    expect(pairStart).toHaveBeenCalledOnce();
    expect((pairStart.mock.calls[0] as unknown[])[1]).toMatchObject({ pais: "PT" });
  });

  it("sem país no corpo, o pairStart não recebe país", async () => {
    const { pairStart } = await mocks();
    const { POST } = await import("./route");
    const res = await POST(req({ stackId: "enchat" }));
    expect(res.status).toBe(200);
    expect((pairStart.mock.calls[0] as unknown[])[1]).toMatchObject({ pais: undefined });
  });
});
