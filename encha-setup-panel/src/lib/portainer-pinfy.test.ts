import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// F4 (correção da rodada 1): createService e getSwarmNetworkByName reais, com o fetch do undici simulado
// (nunca bate em rede). O 409 do createService é o que a orquestração do Pinfy precisa ver como erro.

type Resp = { status: number; body?: unknown };

async function carregar(respostas: Resp[]) {
  const chamadas: { url: string; init: { method?: string; headers?: Record<string, string>; body?: string } }[] = [];
  const fetchMock = vi.fn(async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string }) => {
    chamadas.push({ url, init });
    const r = respostas.shift() ?? { status: 500 };
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  });
  vi.doMock("undici", async (importOriginal) => ({ ...(await importOriginal<typeof import("undici")>()), fetch: fetchMock }));
  return { mod: await import("./portainer"), chamadas };
}

describe("portainer — peças reais do Pinfy", () => {
  beforeEach(() => vi.resetModules());
  afterEach(() => vi.doUnmock("undici"));

  it("createService responde 409 (nome em uso) como PortainerError 409 e leva o X-Registry-Auth", async () => {
    const { mod, chamadas } = await carregar([{ status: 409, body: { message: "name conflicts with an existing object" } }]);
    const erro = await mod.createService("tok", 1, { Name: "encha_tracker_pinfy" } as never, { "X-Registry-Auth": "e30=" }).catch((e) => e);
    expect(erro).toBeInstanceOf(mod.PortainerError);
    expect((erro as { status: number }).status).toBe(409);
    expect(chamadas[0].init.method).toBe("POST");
    expect(chamadas[0].init.headers?.["X-Registry-Auth"]).toBe("e30=");
    expect(chamadas[0].url).toContain("/docker/services/create");
  });

  it("getSwarmNetworkByName: 404 -> null; nome divergente -> null; rede certa -> a rede; 500 propaga", async () => {
    const a = await carregar([{ status: 404, body: { message: "network not found" } }]);
    expect(await a.mod.getSwarmNetworkByName("tok", 1, "encha_tracker_encha_tracker_net")).toBeNull();
    vi.resetModules();
    const b = await carregar([{ status: 200, body: { Id: "abc", Name: "outra_rede" } }]);
    expect(await b.mod.getSwarmNetworkByName("tok", 1, "encha_tracker_encha_tracker_net")).toBeNull();
    vi.resetModules();
    const c = await carregar([{ status: 200, body: { Id: "abc", Name: "encha_tracker_encha_tracker_net" } }]);
    expect(await c.mod.getSwarmNetworkByName("tok", 1, "encha_tracker_encha_tracker_net")).toMatchObject({ Id: "abc" });
    expect(c.chamadas[0].url).toContain("scope=swarm");
    vi.resetModules();
    const d = await carregar([{ status: 500, body: {} }]);
    await expect(d.mod.getSwarmNetworkByName("tok", 1, "x")).rejects.toThrow();
  });
});
