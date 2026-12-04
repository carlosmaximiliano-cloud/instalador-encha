import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

// vendas S2 — EnchaT Grátis sem pareamento (plano "Vendas unificadas pela
// Cakto"; contrato/vendas-v1 › gratis). Com a release do EnchaT Grátis a
// instalar >= ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE, o painel NÃO pareia por
// WhatsApp+CPF: ele mesmo pede a licença Grátis ao Console
// (POST /api/v1/vendas/gratis) e usa a chave no pull privado e no LICENSE_KEY.
// Abaixo da mínima, o pareamento atual continua (e sem licença não instala).

let tmpDir: string;

beforeEach(() => {
  vi.resetModules();
  tmpDir = mkdtempSync(path.join(tmpdir(), "encha-setup-vendas-s2-"));
  process.env.DB_PATH = path.join(tmpDir, "panel.db");
  process.env.MASTER_KEY_PATH = path.join(tmpDir, "master.key");
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
  delete process.env.MASTER_KEY_PATH;
  for (const m of ["./portainer", "./release-info", "./host-dirs", "./host-dados-existentes", "./registry-pull", "./vendas-gratis", "@/lib/session", "@/lib/locale", "@/lib/release-info"]) {
    vi.doUnmock(m);
  }
  vi.unstubAllGlobals();
});

const FP = "ab".repeat(16);

describe("pedirLicencaGratis — cliente de POST /api/v1/vendas/gratis", () => {
  function stub(status: number, corpo: unknown) {
    const chamadas: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        chamadas.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return new Response(typeof corpo === "string" ? corpo : JSON.stringify(corpo), { status });
      })
    );
    return chamadas;
  }

  it("manda exatamente os campos do contrato e devolve a chave", async () => {
    const chamadas = stub(200, { chave: "ENCHAT-GRATIS-0001", plano: "gratis", nova: true });
    const { pedirLicencaGratis } = await import("./vendas-gratis");
    const r = await pedirLicencaGratis("https://console.exemplo/", {
      produto: "enchat",
      installId: "c".repeat(32),
      fingerprint: FP,
      versaoApp: "1.2.3",
      edicao: "free",
      pais: "PT",
    });
    expect(r).toEqual({ chave: "ENCHAT-GRATIS-0001", plano: "gratis", nova: true });
    expect(chamadas[0].url).toBe("https://console.exemplo/api/v1/vendas/gratis");
    expect(chamadas[0].body).toEqual({
      produto: "enchat",
      install_id: "c".repeat(32),
      fingerprint: FP,
      versao_app: "1.2.3",
      edicao: "free",
      pais: "PT",
    });
  });

  it("Pinfy: sem edicao; país inválido nunca vai; versao_app cortada em 32", async () => {
    const chamadas = stub(200, { chave: "PINFY-1", plano: "pinfy_gratis", nova: false });
    const { pedirLicencaGratis } = await import("./vendas-gratis");
    await pedirLicencaGratis("https://c.x", { produto: "pinfy", installId: "d".repeat(32), fingerprint: FP, versaoApp: "x".repeat(40), pais: "br" });
    expect(chamadas[0].body).toEqual({ produto: "pinfy", install_id: "d".repeat(32), fingerprint: FP, versao_app: "x".repeat(32) });
  });

  it.each([
    [429, { erro: "limite_excedido", mensagem: "m", tentar_em_seg: 3600 }, "limite_excedido", 429],
    [400, { erro: "pais_invalido", mensagem: "m" }, "pais_invalido", 400],
    [400, { erro: "install_id_invalido", mensagem: "m" }, "recusado", 400],
    [503, { erro: "indisponivel", mensagem: "m" }, "server", 503],
    [500, "pane", "server", 500],
    [200, { plano: "gratis" }, "contract", undefined],
    [200, "não é json", "malformed", undefined],
  ])("HTTP %s %j → reason %s", async (status, corpo, reason, httpStatus) => {
    stub(status, corpo);
    const { pedirLicencaGratis, VendasGratisError } = await import("./vendas-gratis");
    const p = pedirLicencaGratis("https://c.x", { produto: "enchat", installId: "c".repeat(32), fingerprint: FP, versaoApp: "1", edicao: "free" });
    await expect(p).rejects.toBeInstanceOf(VendasGratisError);
    await expect(p).rejects.toMatchObject({ reason, httpStatus });
  });

  it("limite_excedido carrega tentar_em_seg", async () => {
    stub(429, { erro: "limite_excedido", mensagem: "m", tentar_em_seg: 120 });
    const { pedirLicencaGratis } = await import("./vendas-gratis");
    await expect(
      pedirLicencaGratis("https://c.x", { produto: "enchat", installId: "c".repeat(32), fingerprint: FP, versaoApp: "1", edicao: "free" })
    ).rejects.toMatchObject({ tentarEmSeg: 120 });
  });

  it("install_id: 32 hex, estável por (stack, fingerprint), diferente entre stacks e entre fingerprints", async () => {
    const { installIdDaInstalacao } = await import("./vendas-gratis");
    const a = installIdDaInstalacao("enchat", FP);
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(installIdDaInstalacao("enchat", FP)).toBe(a);
    expect(installIdDaInstalacao("pinfy", FP)).not.toBe(a);
    expect(installIdDaInstalacao("enchat", "cd".repeat(16))).not.toBe(a);
  });
});

describe("portão por versão do Grátis livre (constante única)", () => {
  it("a mínima é uma constante semver; abaixo dela, pareamento; igual ou acima, Grátis automático", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE, enchatGratisLivre } = await import("./stacks/gratis-automatico");
    expect(ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE).toMatch(/^\d+\.\d+\.\d+$/);
    expect(enchatGratisLivre(ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE)).toBe(true);
    expect(enchatGratisLivre("0.5.1")).toBe(false);
    expect(enchatGratisLivre(undefined)).toBe(false);
    expect(enchatGratisLivre("latest")).toBe(false);
    expect(enchatGratisLivre("1.0.0", "1.0.0")).toBe(true);
    expect(enchatGratisLivre("1.0.1", "1.0.0")).toBe(true);
    expect(enchatGratisLivre("0.9.9", "1.0.0")).toBe(false);
  });

  it("o EnchaT declara gratisAutomatico para o produto enchat, edição free, e o schema não exige mais licença", async () => {
    const { enchat } = await import("./stacks/enchat");
    expect(enchat.gratisAutomatico).toMatchObject({ produto: "enchat", edicao: "free", targetField: "chave_licenca" });
    expect(enchat.schema.safeParse({ url_enchat: "crm.exemplo.com", pais: "BR" }).success).toBe(true);
  });
});

// Install de ponta a ponta do EnchaT real (stack do registro), com Portainer,
// release, registry e Console falsos.
async function instalarEnchat(opts: { tag: string; values?: Record<string, unknown>; gratis?: () => Promise<unknown> }) {
  const eventos: string[] = [];
  const yamls: string[] = [];
  const pulls: { chave: string; fingerprint?: string }[] = [];
  vi.doMock("./portainer", async (orig) => ({
    ...(await orig<typeof import("./portainer")>()),
    discoverContext: vi.fn(async () => ({ endpointId: 1, swarmId: "w" })),
    ensureSwarmVolume: vi.fn(async () => undefined),
    listStacks: vi.fn(async () => []),
    inspectImage: vi.fn(async () => ({ Config: { Labels: {} } })),
    listDockerSecrets: vi.fn(async () => []),
    listStackServices: vi.fn(async () => []),
    createDockerSecret: vi.fn(async () => ({ ID: "s" })),
    deploySwarmStack: vi.fn(async (a: { yaml: string }) => {
      eventos.push("deploy");
      yamls.push(a.yaml);
      return { Id: 7 };
    }),
  }));
  vi.doMock("./release-info", async (orig) => ({
    ...(await orig<typeof import("./release-info")>()),
    fetchLatestRelease: vi.fn(async () => {
      eventos.push("release");
      return { version: opts.tag, imageRepo: "ghcr.io/enchainterno/enchat-free", imageTag: opts.tag, obrigatoria: false };
    }),
  }));
  vi.doMock("./registry-pull", () => ({
    resolveRegistryAndPullImages: vi.fn(async (a: { chave: string; fingerprint?: string }) => {
      eventos.push("pull");
      pulls.push({ chave: a.chave, fingerprint: a.fingerprint });
    }),
  }));
  vi.doMock("./host-dirs", () => ({ ensureHostDirs: vi.fn(async () => undefined) }));
  vi.doMock("./host-dados-existentes", () => ({ hostTemArquivo: vi.fn(async () => false) }));
  vi.doMock("./vendas-gratis", async (orig) => ({
    ...(await orig<typeof import("./vendas-gratis")>()),
    pedirLicencaGratis: vi.fn(async () => {
      eventos.push("gratis");
      return opts.gratis ? opts.gratis() : { chave: "ENCHAT-GRATIS-AUTO-1", plano: "gratis", nova: true };
    }),
  }));
  const { installStack } = await import("./installer");
  const { pedirLicencaGratis } = await import("./vendas-gratis");
  const r = await installStack({
    stackId: "enchat",
    values: opts.values ?? { url_enchat: "crm.exemplo.com", pais: "PT" },
    swarmCtx: { networkName: "rede", serverName: "vps", email: "" },
    token: "t",
    user: "u",
    ip: "1.1.1.1",
  });
  return { r, eventos, yamls, pulls, pedirLicencaGratis: pedirLicencaGratis as unknown as ReturnType<typeof vi.fn> };
}

describe("installStack (EnchaT) — Grátis automático pela versão da release", () => {
  it("release >= mínima, sem chave nem pareamento: pede a Grátis (produto/edição/país/versão/install_id/fingerprint) ANTES do pull e usa a chave no pull e no LICENSE_KEY", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    const { r, eventos, yamls, pulls, pedirLicencaGratis } = await instalarEnchat({ tag: min });
    expect(r.ok).toBe(true);
    expect(eventos.indexOf("gratis")).toBeGreaterThan(eventos.indexOf("release"));
    expect(eventos.indexOf("gratis")).toBeLessThan(eventos.indexOf("pull"));
    const [base, params] = pedirLicencaGratis.mock.calls[0] as [string, Record<string, string>];
    expect(base).toBe("https://console.enchat.pro");
    const { installIdDaInstalacao } = await import("./vendas-gratis");
    expect(params).toMatchObject({ produto: "enchat", edicao: "free", pais: "PT", versaoApp: min });
    expect(params.fingerprint).toMatch(/^[0-9a-f]{32}$/);
    expect(params.installId).toBe(installIdDaInstalacao("enchat", params.fingerprint));
    expect(pulls[0]).toEqual({ chave: "ENCHAT-GRATIS-AUTO-1", fingerprint: params.fingerprint });
    // A chave vai ao app (LICENSE_KEY em texto ou como segredo do Docker) e o
    // ENCHAT_MACHINE_ID do YAML gera o MESMO fingerprint vinculado no gratis.
    const { fingerprintEnchat } = await import("./enchat-fingerprint");
    const machineId = yamls[0].match(/ENCHAT_MACHINE_ID: "([^"]*)"/)![1];
    expect(fingerprintEnchat(machineId, "enchat-app")).toBe(params.fingerprint);
    expect(yamls[0]).toContain('ENCHAT_PAIS: "PT"');
  });

  it("chave nunca é gravada: stack_secrets não guarda a chave Grátis", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    await instalarEnchat({ tag: min });
    const { getDb } = await import("./db");
    const { decryptSecret } = await import("./crypto");
    const row = getDb().prepare("SELECT encrypted_envs FROM stack_secrets WHERE stack_name = ?").get("enchat") as { encrypted_envs: string };
    expect(decryptSecret(row.encrypted_envs)).not.toContain("ENCHAT-GRATIS-AUTO-1");
    // Nem no audit_log (lido por qualquer admin do painel): o ato fica, a chave não.
    const audit = getDb().prepare("SELECT action, meta FROM audit_log").all() as { action: string; meta: string | null }[];
    expect(audit.some((a) => a.action === "license.gratis")).toBe(true);
    expect(JSON.stringify(audit)).not.toContain("ENCHAT-GRATIS-AUTO-1");
  });

  it("release abaixo da mínima, sem chave nem pareamento: recusa com 400 licenca_obrigatoria, sem pedir Grátis, sem pull, sem deploy", async () => {
    const { r, eventos } = await instalarEnchat({ tag: "0.5.1" });
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(400);
    expect(r.reason).toBe("licenca_obrigatoria");
    expect(eventos).not.toContain("gratis");
    expect(eventos).not.toContain("pull");
    expect(eventos).not.toContain("deploy");
  });

  it("chave colada à mão continua valendo (não pede Grátis), em qualquer versão", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    const { r, eventos, pulls } = await instalarEnchat({ tag: min, values: { url_enchat: "crm.exemplo.com", pais: "BR", chave_licenca: "CHAVE-MANUAL-1234" } });
    expect(r.ok).toBe(true);
    expect(eventos).not.toContain("gratis");
    expect(pulls[0].chave).toBe("CHAVE-MANUAL-1234");
  });

  it("Console recusa o Grátis (429): a instalação falha com 429 e nada sobe", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    const { VendasGratisError } = await import("./vendas-gratis");
    const { r, eventos } = await instalarEnchat({
      tag: min,
      gratis: async () => {
        throw new VendasGratisError("limite_excedido", "limite", 429, 60);
      },
    });
    expect(r.ok).toBe(false);
    expect(r.httpStatus).toBe(429);
    expect(r.reason).toBe("limite_excedido");
    expect(eventos).not.toContain("pull");
    expect(eventos).not.toContain("deploy");
  });

  it("reinstalar pede com o MESMO install_id (o Console devolve a mesma Grátis)", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    const a = await instalarEnchat({ tag: min });
    const idA = (a.pedirLicencaGratis.mock.calls[0][1] as { installId: string }).installId;
    vi.resetModules();
    const b = await instalarEnchat({ tag: min });
    const idB = (b.pedirLicencaGratis.mock.calls[0][1] as { installId: string }).installId;
    expect(idB).toBe(idA);
  });
});

describe("GET /api/stacks/[id]/licenca — o wizard sabe se precisa parear", () => {
  async function modo(id: string, release: () => Promise<unknown>) {
    vi.doMock("@/lib/session", () => ({ readSession: vi.fn(async () => ({ user: "tester" })) }));
    vi.doMock("@/lib/locale", async (orig) => ({ ...(await orig<typeof import("@/lib/locale")>()), resolveLocale: vi.fn(async () => "pt") }));
    vi.doMock("@/lib/release-info", async (orig) => ({
      ...(await orig<typeof import("@/lib/release-info")>()),
      fetchLatestReleaseCached: vi.fn(release),
    }));
    const { GET } = await import("@/app/api/stacks/[id]/licenca/route");
    const res = await GET(new Request(`http://p/api/stacks/${id}/licenca`), { params: Promise.resolve({ id }) });
    return { status: res.status, body: (await res.json()) as { modo?: string } };
  }

  it("release >= mínima → gratis_automatico", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE: min } = await import("./stacks/gratis-automatico");
    const r = await modo("enchat", async () => ({ version: min, imageRepo: "ghcr.io/enchainterno/enchat-free", imageTag: min, obrigatoria: false }));
    expect(r).toEqual({ status: 200, body: { modo: "gratis_automatico" } });
  });

  it("release abaixo da mínima → pareamento", async () => {
    const r = await modo("enchat", async () => ({ version: "0.5.1", imageRepo: "ghcr.io/enchainterno/enchat-free", imageTag: "0.5.1", obrigatoria: false }));
    expect(r.body).toEqual({ modo: "pareamento" });
  });

  it("Console fora do ar → pareamento (o caminho de sempre, nunca trava o wizard)", async () => {
    const r = await modo("enchat", async () => {
      throw new Error("rede");
    });
    expect(r.body).toEqual({ modo: "pareamento" });
  });

  it("sem sessão → 401, sem consultar a release", async () => {
    const release = vi.fn(async () => ({}));
    vi.doMock("@/lib/session", () => ({ readSession: vi.fn(async () => null) }));
    vi.doMock("@/lib/locale", async (orig) => ({ ...(await orig<typeof import("@/lib/locale")>()), resolveLocale: vi.fn(async () => "pt") }));
    vi.doMock("@/lib/release-info", async (orig) => ({ ...(await orig<typeof import("@/lib/release-info")>()), fetchLatestReleaseCached: release }));
    const { GET } = await import("@/app/api/stacks/[id]/licenca/route");
    const res = await GET(new Request("http://p/api/stacks/enchat/licenca"), { params: Promise.resolve({ id: "enchat" }) });
    expect(res.status).toBe(401);
    expect(release).not.toHaveBeenCalled();
  });

  it("stack sem pareamento nem Grátis automático → 404", async () => {
    const r = await modo("n8n", async () => ({}));
    expect(r.status).toBe(404);
  });
});

// A 1ª release do EnchaT Grátis com Grátis automática e país no setup sai
// como 0.5.3 (decisão de 2026-12-04); até a 0.5.2 há pareamento.
describe("versão mínima do EnchaT Grátis sem pareamento", () => {
  it("é 0.5.3: até a 0.5.2 pareia, 0.5.3 em diante pede a Grátis sozinho", async () => {
    const { ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE, enchatGratisLivre } = await import("./stacks/gratis-automatico");
    expect(ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE).toBe("0.5.3");
    expect(enchatGratisLivre("0.5.1")).toBe(false);
    expect(enchatGratisLivre("0.5.2")).toBe(false);
    expect(enchatGratisLivre("0.5.3")).toBe(true);
    expect(enchatGratisLivre("0.5.10")).toBe(true);
    expect(enchatGratisLivre("0.6.0")).toBe(true);
    expect(enchatGratisLivre("1.0.0")).toBe(true);
    expect(enchatGratisLivre("0.5.3-beta.1")).toBe(false);
  });
});
