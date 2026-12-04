import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import type { StackDefinition, SwarmContext } from "./stacks/types";

// vendas S1 — o país da instalação no painel (plano "Vendas unificadas pela
// Cakto", contrato/vendas-v1 do repo ENCHAT):
//   - campo `pais` obrigatório (kind "country") nas stacks EnchaT Grátis,
//     Encha Tracker e Pinfy avulso, com o código exato da lista do contrato;
//   - sugestão: o país que a CLI gravou em /root/dados_vps/encha_pais
//     (/app/vps-context), senão o idioma (pt → BR);
//   - o país vai ao Console no tracker/ativar (campo aditivo `pais`) e no env
//     das stacks (ENCHAT_PAIS, PINFY_PAIS).

let tmpDir: string;

beforeEach(() => {
  vi.resetModules();
  tmpDir = mkdtempSync(path.join(tmpdir(), "encha-setup-vendas-s1-"));
  process.env.DB_PATH = path.join(tmpDir, "panel.db");
  process.env.MASTER_KEY_PATH = path.join(tmpDir, "master.key");
  process.env.VPS_CONTEXT_DIR = tmpDir;
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
  delete process.env.MASTER_KEY_PATH;
  delete process.env.VPS_CONTEXT_DIR;
  vi.doUnmock("./portainer");
  vi.doUnmock("./release-info");
  vi.doUnmock("./tracker-ativacao");
  vi.doUnmock("./host-dirs");
  vi.doUnmock("./stacks/registry");
  vi.doUnmock("@/lib/session");
  vi.doUnmock("@/lib/locale");
  vi.unstubAllGlobals();
});

describe("readInstallPais — /app/vps-context/encha_pais gravado pela CLI", () => {
  it("lê o código válido; ignora inválido, minúsculo e ausente", async () => {
    const { readInstallPais } = await import("./pais-instalacao");
    expect(readInstallPais()).toBeNull();
    writeFileSync(path.join(tmpDir, "encha_pais"), "PT\n");
    expect(readInstallPais()).toBe("PT");
    writeFileSync(path.join(tmpDir, "encha_pais"), "pt\n");
    expect(readInstallPais()).toBeNull();
    writeFileSync(path.join(tmpDir, "encha_pais"), "XX");
    expect(readInstallPais()).toBeNull();
  });
});

describe("campo País nas stacks de produto vendido pela Cakto", () => {
  it.each(["enchat", "encha-tracker"])("%s tem o campo pais obrigatório (kind country)", async (id) => {
    const { getStack } = await import("./stacks/registry");
    const def = getStack(id)!;
    expect(def).toBeDefined();
    const campo = def.fields.find((f) => f.name === "pais");
    expect(campo?.kind).toBe("country");
    expect(campo?.optional).toBeFalsy();
    expect(campo?.regra).toBe("pais");
  });

  it.each(["enchat", "encha-tracker"])("%s: o schema recusa país ausente, minúsculo ou fora da lista", async (id) => {
    const { getStack } = await import("./stacks/registry");
    const shape = getStack(id)!.schema as z.ZodTypeAny;
    const campoPais = (v: unknown) => {
      const r = shape.safeParse({ pais: v });
      if (r.success) return true;
      return !r.error.issues.some((i) => i.path[0] === "pais");
    };
    expect(campoPais("BR")).toBe(true);
    expect(campoPais("GB")).toBe(true);
    expect(campoPais(undefined)).toBe(false);
    expect(campoPais("br")).toBe(false);
    expect(campoPais("UK")).toBe(false);
    expect(campoPais("*")).toBe(false);
    expect(campoPais(" BR")).toBe(false);
  });

  it("a regra 'pais' do wizard recusa o mesmo que o servidor", async () => {
    const { falhasDoCampo } = await import("./validacao-campos");
    const campo = { name: "pais", kind: "country", regra: "pais" as const };
    expect(falhasDoCampo(campo, "BR")).toEqual([]);
    expect(falhasDoCampo(campo, "")).toEqual(["obrigatorio"]);
    expect(falhasDoCampo(campo, "UK")).toEqual(["pais_invalido"]);
  });

  it("EnchaT: ENCHAT_PAIS vai no env do enchat_app", async () => {
    const { enchat } = await import("./stacks/enchat");
    const ctx: SwarmContext = {
      networkName: "rede",
      serverName: "vps",
      email: "",
      release: { version: "1.2.3", imageRepo: "ghcr.io/enchainterno/enchat-free", imageTag: "1.2.3", obrigatoria: false },
      machineId: "m".repeat(32),
    };
    const secrets = Object.fromEntries((enchat.generateSecrets!({}) ?? []).map((s) => [s.name, s.value]));
    const yaml = enchat.generateYaml({ url_enchat: "crm.exemplo.com", chave_licenca: "CHAVE-X-123", pais: "PT" }, secrets, ctx);
    const app = yaml.split("\n  enchat_updater:")[0];
    expect(app).toContain('      ENCHAT_PAIS: "PT"');
  });
});

describe("tracker/ativar leva o país (campo aditivo `pais`)", () => {
  it("manda `pais` no corpo quando informado, e não manda quando ausente", async () => {
    const corpos: Record<string, unknown>[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        corpos.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ chave: "TRACKER-CHAVE-1234" }), { status: 200 });
      })
    );
    const { ativarTrackerPorEmail } = await import("./tracker-ativacao");
    await ativarTrackerPorEmail("https://c.x", "a@b.com", "fp", "1", "AR");
    await ativarTrackerPorEmail("https://c.x", "a@b.com", "fp", "1");
    expect(corpos[0]).toEqual({ email: "a@b.com", fingerprint: "fp", versao_app: "1", pais: "AR" });
    expect(corpos[1]).toEqual({ email: "a@b.com", fingerprint: "fp", versao_app: "1" });
  });

  it("installStack repassa o país do formulário ao tracker/ativar", async () => {
    const stack: StackDefinition = {
      id: "fake-tracker-s1",
      name: "Fake",
      description: "",
      category: "analytics",
      icon: "x",
      dependsOn: [],
      optionNumber: 997,
      appHostname: "fake-app",
      transientFields: ["chave_licenca", "email_ativacao"],
      fields: [],
      schema: z.object({ email_ativacao: z.string().email(), chave_licenca: z.string().optional(), pais: z.string() }),
      emailActivation: { consoleBaseUrl: "https://console.exemplo.com", sourceField: "email_ativacao", targetField: "chave_licenca" },
      generateYaml: () => 'version: "3.7"\nservices:\n  app:\n    image: fake:1\n',
    };
    vi.doMock("./stacks/registry", () => ({ getStack: (id: string) => (id === stack.id ? stack : undefined) }));
    vi.doMock("./portainer", () => ({
      deploySwarmStack: vi.fn(async () => ({ Id: "s1" })),
      discoverContext: vi.fn(async () => ({ endpointId: 1, swarmId: "w" })),
      ensureMysqlDatabase: vi.fn(),
      ensurePostgresDatabase: vi.fn(),
      ensurePostgresExtension: vi.fn(),
      ensureSwarmVolume: vi.fn(),
      listStacks: vi.fn(async () => []),
    }));
    vi.doMock("./tracker-ativacao", async (orig) => ({
      ...(await orig<typeof import("./tracker-ativacao")>()),
      ativarTrackerPorEmail: vi.fn(async () => ({ chave: "CHAVE-T-1234" })),
    }));
    vi.doMock("./host-dirs", () => ({ ensureHostDirs: vi.fn() }));
    const { installStack } = await import("./installer");
    const { ativarTrackerPorEmail } = await import("./tracker-ativacao");
    const r = await installStack({
      stackId: stack.id,
      values: { email_ativacao: "a@b.com", pais: "UY" },
      swarmCtx: { networkName: "rede", serverName: "vps", email: "" },
      token: "t",
      user: "u",
      ip: "1.1.1.1",
    });
    expect(r.ok).toBe(true);
    expect(ativarTrackerPorEmail).toHaveBeenCalledWith("https://console.exemplo.com", "a@b.com", expect.any(String), expect.any(String), "UY");
  });
});

describe("GET /api/stacks/[id]/schema — sugestão do campo País", () => {
  async function campoPais(locale: "pt" | "en" | "es") {
    vi.doMock("@/lib/session", () => ({ readSession: vi.fn(async () => ({ user: "tester" })) }));
    vi.doMock("@/lib/locale", async (orig) => ({
      ...(await orig<typeof import("@/lib/locale")>()),
      resolveLocale: vi.fn(async () => locale),
    }));
    const { GET } = await import("@/app/api/stacks/[id]/schema/route");
    const res = await GET(new Request("http://p/api/stacks/encha-tracker/schema"), {
      params: Promise.resolve({ id: "encha-tracker" }),
    });
    const body = (await res.json()) as { fields: { name: string; default?: string; label: string; helpText?: string }[] };
    return body.fields.find((f) => f.name === "pais")!;
  }

  it("sem arquivo da CLI: pt sugere BR, en não sugere", async () => {
    expect((await campoPais("pt")).default).toBe("BR");
    vi.resetModules();
    expect((await campoPais("en")).default).toBeUndefined();
  });

  it("o país gravado pela CLI vence a sugestão do idioma", async () => {
    writeFileSync(path.join(tmpDir, "encha_pais"), "MZ\n");
    expect((await campoPais("pt")).default).toBe("MZ");
    vi.resetModules();
    expect((await campoPais("en")).default).toBe("MZ");
  });

  it("rótulo e dica no idioma da tela (UX.md › Textos: instalacao.pais / instalacao.pais_dica)", async () => {
    const en = await campoPais("en");
    expect(en.label).toBe("Country");
    expect(en.helpText).toBe("Sets the plans and prices this installation sees.");
    vi.resetModules();
    const es = await campoPais("es");
    expect(es.label).toBe("País");
    expect(es.helpText).toBe("Define los planes y precios que ve esta instalación.");
  });
});
