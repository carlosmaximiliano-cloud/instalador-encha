import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parse } from "yaml";
import type { SwarmContext } from "./types";

// vendas S3 — stack do Pinfy avulso (opção 88), desenho da Fase 5 de
// Pinfy API/docs/PLANO-LICENCIAMENTO-PINFY-CONSOLE.md: domínio do cliente pelo
// Traefik, Postgres dedicado, sem docker.sock, sem pareamento (licença Grátis
// pedida pelo painel em vendas/gratis, produto pinfy), PINFY_MACHINE_ID,
// PINFY_PAIS, PANEL_PASSWORD, e atualização pelo botão (updateViaRelease) com
// a imagem ghcr.io/c4rl31r4/zap-api resolvida pelo Console.

const RELEASE = { version: "0.1.0", imageRepo: "ghcr.io/c4rl31r4/zap-api", imageTag: "0.1.0", obrigatoria: false };
const MACHINE = "f".repeat(32);

function ctx(over: Partial<SwarmContext> = {}): SwarmContext {
  return { networkName: "enchanet", serverName: "vps", email: "", release: RELEASE, machineId: MACHINE, versaoSegredos: "1700000000", ...over };
}

async function pinfyDef() {
  const { getStack } = await import("./registry");
  const def = getStack("pinfy");
  expect(def).toBeDefined();
  return def!;
}

const VALORES = { dominio_pinfy: "zap.exemplo.com", pais: "AR", chave_pinfy: "PINFY-GRATIS-0001" };

async function gerar(values: Record<string, unknown> = VALORES, c: SwarmContext = ctx()) {
  const def = await pinfyDef();
  const secrets = Object.fromEntries(def.generateSecrets!(values).map((s) => [s.name, s.value]));
  return { def, secrets, yaml: def.generateYaml(values, secrets, c), doc: parse(def.generateYaml(values, secrets, c)) };
}

describe("stack pinfy — registro e contrato com o installer", () => {
  it("opção 88, instalada pelo painel, com release pinfy/full e Grátis automático do produto pinfy", async () => {
    const def = await pinfyDef();
    expect(def.optionNumber).toBe(88);
    expect(def.installVia).toBe("panel");
    expect(def.release).toEqual({ baseUrl: "https://console.enchat.pro", app: "pinfy", edicao: "full", canal: "stable" });
    expect(def.gratisAutomatico).toMatchObject({ consoleBaseUrl: "https://console.enchat.pro", produto: "pinfy", targetField: "chave_pinfy" });
    expect(def.gratisAutomatico!.edicao).toBeUndefined();
    expect(def.gratisAutomatico!.versaoOk).toBeUndefined(); // sempre: o Pinfy avulso nasce sem pareamento
    expect(def.pairing).toBeUndefined();
    expect(def.appHostname).toBe("pinfy-app");
    expect(def.transientFields).toContain("chave_pinfy");
    expect(def.fields.some((f) => f.name === "chave_pinfy")).toBe(false);
  });

  it("credencial do registro próprio do Pinfy (nunca o ghcr.io do EnchaT/Tracker) e chave relida do env no update", async () => {
    const def = await pinfyDef();
    expect(def.registryAuth).toMatchObject({
      registryHost: "ghcr.io/c4rl31r4",
      registryName: "GHCR Encha Pinfy",
      exchangeUrl: "https://console.enchat.pro/api/v1/pinfy/registry-auth",
      licenseField: "chave_pinfy",
      licenseEnvVar: "PINFY_CHAVE",
      licenseEnvService: "pinfy_app",
    });
    expect(def.registryAuth!.images({}, RELEASE)).toEqual(["ghcr.io/c4rl31r4/zap-api:0.1.0"]);
    expect(def.updateViaRelease!(RELEASE)).toEqual([{ service: "pinfy_app", image: "ghcr.io/c4rl31r4/zap-api:0.1.0" }]);
    expect(def.updatableImages).toBeUndefined();
  });

  it("campos: domínio e País obrigatórios; schema recusa domínio inválido e país fora da lista", async () => {
    const def = await pinfyDef();
    expect(def.fields.map((f) => [f.name, f.kind])).toEqual([
      ["dominio_pinfy", "domain"],
      ["pais", "country"],
    ]);
    expect(def.schema.safeParse({ dominio_pinfy: "zap.exemplo.com", pais: "AR" }).success).toBe(true);
    expect(def.schema.safeParse({ dominio_pinfy: "não", pais: "AR" }).success).toBe(false);
    expect(def.schema.safeParse({ dominio_pinfy: "zap.exemplo.com", pais: "ar" }).success).toBe(false);
    expect(def.schema.safeParse({ dominio_pinfy: "zap.exemplo.com" }).success).toBe(false);
  });

  it("segredos gerados: senha do painel, chave da API e chave da sessão são mostrados uma vez; senha do banco não", async () => {
    const def = await pinfyDef();
    const gerados = def.generateSecrets!({});
    const mostrar = gerados.filter((g) => g.reveal).map((g) => g.name).sort();
    expect(mostrar).toEqual(["pinfy_master_key", "pinfy_panel_password", "pinfy_session_key"]);
    expect(gerados.find((g) => g.name === "pinfy_db_password")?.reveal).toBeFalsy();
    expect(def.protegeDadosExistentes).toMatchObject({ arquivoNoHost: "/var/enchat/pinfy-postgres/PG_VERSION" });
  });
});

describe("stack pinfy — YAML", () => {
  it("app no domínio do cliente pelo Traefik (porta 3000), hostname fixo pinfy-app, imagem da release", async () => {
    const { doc } = await gerar();
    const app = doc.services.pinfy_app;
    expect(app.image).toBe("ghcr.io/c4rl31r4/zap-api:0.1.0");
    expect(app.hostname).toBe("pinfy-app");
    expect(app.networks).toEqual(expect.arrayContaining(["enchanet", "pinfy_net"]));
    const labels: string[] = app.deploy.labels;
    expect(labels).toContain("traefik.enable=true");
    expect(labels).toContain("traefik.http.routers.pinfy.rule=Host(`zap.exemplo.com`)");
    expect(labels).toContain("traefik.http.routers.pinfy.tls.certresolver=letsencryptresolver");
    expect(labels).toContain("traefik.http.services.pinfy.loadbalancer.server.port=3000");
  });

  it("uma instância só: réplica 1 e update stop-first (duas abririam as mesmas sessões do WhatsApp)", async () => {
    const { doc } = await gerar();
    const deploy = doc.services.pinfy_app.deploy;
    expect(deploy.replicas).toBe(1);
    expect(deploy.update_config).toEqual({ order: "stop-first" });
  });

  it("env: PINFY_MACHINE_ID, PINFY_PAIS, PINFY_CHAVE (texto, relida no update), LICENSE_SERVER_URL; segredos por *_FILE", async () => {
    const { doc } = await gerar();
    const env = doc.services.pinfy_app.environment;
    expect(env.PINFY_MACHINE_ID).toBe(MACHINE);
    expect(env.PINFY_PAIS).toBe("AR");
    expect(env.PINFY_CHAVE).toBe("PINFY-GRATIS-0001");
    expect(env.LICENSE_SERVER_URL).toBe("https://console.enchat.pro");
    expect(env.PORT).toBe("3000");
    for (const nome of ["DATABASE_URL", "MASTER_KEY", "PANEL_PASSWORD", "SESSION_KEY"]) {
      expect(env[nome]).toBeUndefined();
      expect(env[`${nome}_FILE`]).toMatch(/^\/run\/secrets\/pinfy_/);
    }
  });

  it("PINFY_PAIS só sai com um código da lista (ausente ou inválido: sem a linha, e o YAML continua válido)", async () => {
    for (const pais of [undefined, "ar", 'BR"\n  x: "y']) {
      const { yaml, doc } = await gerar({ ...VALORES, pais });
      expect(yaml).not.toContain("PINFY_PAIS");
      expect(doc.services.pinfy_app.environment.PINFY_PAIS).toBeUndefined();
    }
  });

  it("nenhum segredo em texto no YAML; nenhum docker.sock; nenhuma porta publicada", async () => {
    const { yaml, secrets } = await gerar();
    for (const [nome, valor] of Object.entries(secrets)) {
      expect(yaml, nome).not.toContain(valor);
    }
    expect(yaml).not.toContain("docker.sock");
    expect(yaml).not.toMatch(/^\s+ports:/m);
  });

  it("Postgres dedicado em /var/enchat/pinfy-postgres, senha por POSTGRES_PASSWORD_FILE, rede interna só da stack", async () => {
    const { doc, def } = await gerar();
    const pg = doc.services.pinfy_postgres;
    expect(pg.image).toBe("postgres:16-alpine");
    expect(pg.volumes).toEqual(["/var/enchat/pinfy-postgres:/var/lib/postgresql/data"]);
    expect(pg.environment.POSTGRES_PASSWORD_FILE).toBe("/run/secrets/pinfy_db_password");
    expect(pg.networks).toEqual(["pinfy_net"]);
    expect(def.hostDirs).toEqual(["/var/enchat/pinfy-postgres"]);
  });

  it("os segredos do Docker que o installer cria batem com os referenciados (nome versionado)", async () => {
    const { def, secrets, doc } = await gerar();
    const specs = def.dockerSecrets!(VALORES, secrets, ctx());
    const nomesTopo = Object.values(doc.secrets as Record<string, { name: string }>).map((s) => s.name).sort();
    expect(specs.map((s) => s.name).sort()).toEqual(nomesTopo);
    expect(specs.every((s) => s.name.endsWith("_1700000000"))).toBe(true);
    const url = specs.find((s) => s.base === "pinfy_database_url")!.value;
    expect(url).toBe(`postgresql://pinfy:${secrets.pinfy_db_password}@pinfy_postgres:5432/pinfy?sslmode=disable`);
  });

  it("valor com aspas/quebra no domínio não injeta YAML", async () => {
    const { yaml } = await gerar({ ...VALORES, dominio_pinfy: 'a.com`\n  x: "y' });
    expect(() => parse(yaml)).not.toThrow();
    expect(yaml).not.toContain('\n  x: "y');
  });
});

describe("release-info: a mensagem de 'nada publicado' nomeia o produto certo", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each([
    ["pinfy", "Pinfy"],
    ["enchat", "EnchaT"],
    ["tracker", "Encha Tracker"],
  ])("app=%s → %s", async (app, nome) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "no_release_published" }), { status: 404 })));
    const { fetchLatestRelease } = await import("../release-info");
    await expect(fetchLatestRelease("https://c.x", app, "full", "stable")).rejects.toThrow(`Nenhuma versão do ${nome} foi publicada`);
  });

  it("o Pinfy avulso só aceita ghcr.io/c4rl31r4/zap-api (contrato-version-console)", async () => {
    const { imageRepoPermitido } = await import("../release-info");
    expect(imageRepoPermitido("pinfy", "full", "ghcr.io/c4rl31r4/zap-api")).toBe(true);
    expect(imageRepoPermitido("pinfy", "full", "ghcr.io/enchainterno/pinfy")).toBe(false);
    expect(imageRepoPermitido("pinfy", "free", "ghcr.io/c4rl31r4/zap-api")).toBe(false);
  });
});

// Instalação de ponta a ponta pela stack real, com Console/Portainer falsos.
let tmpDir: string;
beforeEach(() => {
  tmpDir = mkdtempSync(path.join(tmpdir(), "encha-setup-pinfy-"));
  process.env.DB_PATH = path.join(tmpDir, "panel.db");
  process.env.MASTER_KEY_PATH = path.join(tmpDir, "master.key");
});
afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.DB_PATH;
  delete process.env.MASTER_KEY_PATH;
  for (const m of ["../portainer", "../release-info", "../host-dirs", "../host-dados-existentes", "../registry-pull", "../vendas-gratis"]) vi.doUnmock(m);
});

describe("installStack (pinfy) — sem pareamento, Grátis pedido pelo painel", () => {
  it("pede a Grátis (produto pinfy, sem edição, país) com o fingerprint do pinfy-app e sobe com a chave", async () => {
    vi.resetModules();
    const yamls: string[] = [];
    const pulls: { chave: string; fingerprint?: string; images: string[] }[] = [];
    vi.doMock("../portainer", async (orig) => ({
      ...(await orig<typeof import("../portainer")>()),
      discoverContext: vi.fn(async () => ({ endpointId: 1, swarmId: "w" })),
      listStacks: vi.fn(async () => []),
      listDockerSecrets: vi.fn(async () => []),
      listStackServices: vi.fn(async () => []),
      createDockerSecret: vi.fn(async () => ({ ID: "s" })),
      deploySwarmStack: vi.fn(async (a: { yaml: string }) => {
        yamls.push(a.yaml);
        return { Id: 9 };
      }),
    }));
    vi.doMock("../release-info", async (orig) => ({
      ...(await orig<typeof import("../release-info")>()),
      fetchLatestRelease: vi.fn(async () => RELEASE),
    }));
    vi.doMock("../registry-pull", () => ({
      resolveRegistryAndPullImages: vi.fn(async (a: { chave: string; fingerprint?: string; images: string[] }) => {
        pulls.push({ chave: a.chave, fingerprint: a.fingerprint, images: a.images });
      }),
    }));
    vi.doMock("../host-dirs", () => ({ ensureHostDirs: vi.fn(async () => undefined) }));
    vi.doMock("../host-dados-existentes", () => ({ hostTemArquivo: vi.fn(async () => false) }));
    vi.doMock("../vendas-gratis", async (orig) => ({
      ...(await orig<typeof import("../vendas-gratis")>()),
      pedirLicencaGratis: vi.fn(async () => ({ chave: "PINFY-GRATIS-XYZ", plano: "pinfy_gratis", nova: true })),
    }));
    const { installStack } = await import("../installer");
    const { pedirLicencaGratis, installIdDaInstalacao } = await import("../vendas-gratis");
    const { fingerprintEnchat } = await import("../enchat-fingerprint");
    const r = await installStack({
      stackId: "pinfy",
      values: { dominio_pinfy: "zap.exemplo.com", pais: "MX" },
      swarmCtx: { networkName: "enchanet", serverName: "vps", email: "" },
      token: "t",
      user: "u",
      ip: "1.1.1.1",
    });
    expect(r.ok).toBe(true);
    const [base, pedido] = (pedirLicencaGratis as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [string, Record<string, unknown>];
    expect(base).toBe("https://console.enchat.pro");
    expect(pedido).toMatchObject({ produto: "pinfy", pais: "MX", versaoApp: "0.1.0" });
    expect("edicao" in pedido).toBe(false);
    expect(pedido.installId).toBe(installIdDaInstalacao("pinfy", String(pedido.fingerprint)));
    expect(pulls[0]).toEqual({ chave: "PINFY-GRATIS-XYZ", fingerprint: pedido.fingerprint, images: ["ghcr.io/c4rl31r4/zap-api:0.1.0"] });
    const env = parse(yamls[0]).services.pinfy_app.environment;
    expect(env.PINFY_CHAVE).toBe("PINFY-GRATIS-XYZ");
    expect(env.PINFY_PAIS).toBe("MX");
    expect(fingerprintEnchat(env.PINFY_MACHINE_ID, "pinfy-app")).toBe(pedido.fingerprint);
  });
});
