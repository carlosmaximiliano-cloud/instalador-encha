import { afterEach, describe, expect, it, vi } from "vitest";
import { pairStart } from "./license-pairing";

const RESPOSTA = { session_id: "s", codigo: "ABC", expira_em: 123 };

function simulaFetch(): { corpo: () => Record<string, unknown> } {
  const f = vi.fn(async () => new Response(JSON.stringify(RESPOSTA), { status: 200, headers: { "content-type": "application/json" } }));
  vi.stubGlobal("fetch", f);
  return { corpo: () => JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body) };
}

afterEach(() => vi.unstubAllGlobals());

describe("pairStart — produto opcional (Ciclo 119 F4.2)", () => {
  it("sem produto o corpo é, byte a byte, o do EnchaT", async () => {
    const { corpo } = simulaFetch();
    await pairStart("https://console.exemplo", { fingerprint: "f".repeat(32), versaoApp: "1", edicao: "free" });
    expect(corpo()).toEqual({ fingerprint: "f".repeat(32), versao_app: "1", edicao: "free", suporta_selecao: true, cpf_depois: true });
    expect("produto" in corpo()).toBe(false);
  });

  it("com produto pinfy o corpo leva produto: pinfy", async () => {
    const { corpo } = simulaFetch();
    await pairStart("https://console.exemplo", { fingerprint: "f".repeat(32), versaoApp: "1", edicao: "full", produto: "pinfy" });
    expect(corpo().produto).toBe("pinfy");
  });
});

describe("pairStart — país opcional (vendas S1, campo aditivo de licenses/pair/start)", () => {
  it("com pais o corpo leva pais; sem pais, nada muda", async () => {
    const a = simulaFetch();
    await pairStart("https://console.exemplo", { fingerprint: "f".repeat(32), versaoApp: "1", edicao: "free", pais: "PT" });
    expect(a.corpo().pais).toBe("PT");
    vi.unstubAllGlobals();
    const b = simulaFetch();
    await pairStart("https://console.exemplo", { fingerprint: "f".repeat(32), versaoApp: "1", edicao: "free" });
    expect("pais" in b.corpo()).toBe(false);
  });

  it("país fora da lista do contrato nunca vai ao Console", async () => {
    const { corpo } = simulaFetch();
    await pairStart("https://console.exemplo", { fingerprint: "f".repeat(32), versaoApp: "1", edicao: "free", pais: "br" });
    expect("pais" in corpo()).toBe(false);
  });
});
