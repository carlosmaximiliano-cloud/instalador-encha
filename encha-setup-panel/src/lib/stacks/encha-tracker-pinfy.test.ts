import { describe, expect, it } from "vitest";
import { enchaTracker } from "./encha-tracker";
import {
  BASES_SEGREDOS_PINFY,
  PINFY_ALIASES_REDE,
  PINFY_HEALTHZ_URL,
  PINFY_IMAGEM_REPO,
  PINFY_REGISTRY_NOME,
  PINFY_REGISTRY_URL,
  PINFY_SERVICO_SWARM,
  PINFY_VERSAO_MINIMA_APP,
  PinfyArquivoError,
  aplicarPinfyNoArquivo,
  removerPinfyDoArquivo,
  segredosDockerDoPinfy,
  specAppComPinfy,
  specAppSemPinfy,
  specUpdaterComPinfy,
  specUpdaterSemPinfy,
  urlBancoPinfy,
} from "./encha-tracker-pinfy";
import { fingerprintEnchat } from "../enchat-fingerprint";
import type { PinfyContext, SwarmContext } from "./types";

const values = { dominio_tracker: "tracker.exemplo.com", email_ativacao: "c@exemplo.com", senha_admin: "SenhaForte#123" };
const secrets = { tracker_master_key: "mk-fake", postgres_password: "pg-fake", updater_token: "up-fake" };
const MACHINE = "0123456789abcdef0123456789abcdef";

const pinfy: PinfyContext = {
  imageRepo: PINFY_IMAGEM_REPO,
  imageTag: "2.0.1",
  machineId: MACHINE,
  fingerprint: fingerprintEnchat(MACHINE, "pinfy-app"),
  chave: "CHAVE-PINFY-1234",
  versaoSegredos: "1758900000",
};

const ctxBase: SwarmContext = {
  networkName: "rede_traefik",
  serverName: "vps-teste",
  email: "operador@exemplo.com",
  release: { version: "1.2.3", imageRepo: "ghcr.io/conta-tracker/encha-tracker", imageTag: "1.2.3", obrigatoria: false },
  machineId: "aaaabbbbccccddddaaaabbbbccccdddd",
  fingerprint: "58132042721689d3e6fb25654444e5b7",
  versaoSegredos: "1758900000",
};

const ligado = () => enchaTracker.generateYaml(values, secrets, { ...ctxBase, pinfy });
const desligado = () => enchaTracker.generateYaml(values, secrets, ctxBase);

// O bloco de um serviço (recuo 2) do YAML renderizado.
function bloco(yaml: string, nome: string): string {
  const linhas = yaml.split("\n");
  const i = linhas.indexOf(`  ${nome}:`);
  expect(i, `serviço ${nome} ausente`).toBeGreaterThan(-1);
  let f = linhas.length;
  for (let j = i + 1; j < linhas.length; j++) if (/^\S/.test(linhas[j]) || /^ {2}[A-Za-z_]+:\s*$/.test(linhas[j])) { f = j; break; }
  return linhas.slice(i, f).join("\n");
}

describe("encha-tracker com o plugin Pinfy — render", () => {
  it("plugin desligado: nenhuma menção ao pinfy e nenhum bloco secrets", () => {
    const y = desligado();
    expect(y).not.toMatch(/pinfy/i);
    expect(y).not.toMatch(/secrets:/);
    expect(enchaTracker.generateYaml(values, secrets, { ...ctxBase, pinfy: undefined })).toBe(y);
  });

  it("pinfy sem Traefik, porta nem docker.sock", () => {
    const b = bloco(ligado(), "pinfy");
    expect(b).not.toMatch(/traefik/i);
    expect(b).not.toMatch(/labels:/);
    expect(b).not.toMatch(/^ {4}ports:/m);
    expect(b).not.toMatch(/docker\.sock/);
    expect(b).not.toMatch(/rede_traefik/);
    expect(b).toMatch(/networks:\n {6}encha_tracker_net:\n {8}aliases:\n {10}- pinfy-app\n {4}environment:/);
  });

  it("pinfy-app resolve pela rede interna: alias exato em encha_tracker_net, nenhuma outra rede", () => {
    // `hostname:` não cria nome no DNS da overlay; o que resolve http://pinfy-app:3000 é o alias de rede.
    const b = bloco(ligado(), "pinfy");
    const redes = b.match(/^ {4}networks:\n((?: {6}.*\n?)+)/m)![1];
    expect(redes).toBe("      encha_tracker_net:\n        aliases:\n          - pinfy-app\n");
    expect(b).toContain("hostname: pinfy-app");
    expect(PINFY_HEALTHZ_URL).toBe("http://pinfy-app:3000/api/health");
    expect(PINFY_ALIASES_REDE).toEqual(["pinfy-app", "pinfy"]);
  });

  it("pinfy: hostname fixo, tag fixada, stop-first, any sem max_attempts", () => {
    const b = bloco(ligado(), "pinfy");
    expect(b).toContain(`image: ${PINFY_IMAGEM_REPO}:2.0.1`);
    expect(b).not.toMatch(/:latest/);
    expect(b).toContain("hostname: pinfy-app");
    expect(b).toMatch(/order: stop-first/);
    expect(b).toMatch(/condition: any/);
    expect(b).not.toMatch(/max_attempts/);
    expect(b).toMatch(/node\.role == manager/);
  });

  it("pinfy: PINFY_MACHINE_ID em texto e segredos por _FILE (nenhum valor de segredo no YAML)", () => {
    const y = ligado();
    const b = bloco(y, "pinfy");
    expect(b).toContain(`PINFY_MACHINE_ID: "${MACHINE}"`);
    for (const nome of ["PINFY_CHAVE", "DATABASE_URL", "MASTER_KEY", "PANEL_PASSWORD", "SESSION_KEY"]) {
      expect(b).toMatch(new RegExp(`${nome}_FILE: "/run/secrets/encha_tracker_pinfy_`));
    }
    expect(b).toContain('LICENSE_SERVER_URL: "https://console.enchat.pro"');
    expect(y).toMatch(/\nsecrets:\n/);
    for (const base of BASES_SEGREDOS_PINFY) expect(y).toContain(`  ${base}:\n    external: true\n    name: ${base}_1758900000\n`);
  });

  it("app ganha as duas envs _FILE e os dois segredos montados", () => {
    const b = bloco(ligado(), "app");
    expect(b).toContain('TRACKER_PINFY_MASTER_KEY_FILE: "/run/secrets/encha_tracker_pinfy_master_key"');
    expect(b).toContain('TRACKER_PINFY_DB_SENHA_FILE: "/run/secrets/encha_tracker_pinfy_db_senha"');
    expect(b).toMatch(/secrets:\n {6}- source: encha_tracker_pinfy_master_key\n {8}target: encha_tracker_pinfy_master_key\n {8}uid: "1000"/);
    expect(desligado()).not.toContain("TRACKER_PINFY");
  });

  it("updater ganha as cinco envs do contrato da F3, com o fingerprint de fingerprintEnchat", () => {
    const b = bloco(ligado(), "updater");
    expect(b).toContain(`PINFY_SERVICE: "${PINFY_SERVICO_SWARM}"`);
    expect(b).toContain(`PINFY_IMAGEM_PADRAO: "${PINFY_IMAGEM_REPO}"`);
    expect(b).toContain(`PINFY_HEALTHZ_URL: "${PINFY_HEALTHZ_URL}"`);
    expect(b).toContain('PINFY_CHAVE: "CHAVE-PINFY-1234"');
    expect(b).toContain(`PINFY_FINGERPRINT: "${fingerprintEnchat(MACHINE, "pinfy-app")}"`);
    expect(PINFY_HEALTHZ_URL).toBe("http://pinfy-app:3000/api/health");
  });

  it("o resto do YAML não muda: ligado menos os blocos do plugin é o desligado", () => {
    let y = ligado();
    y = y.replace(/\n {2}# Plugin WhatsApp[\s\S]*?(?=\nvolumes:)/, "");
    y = y.replace(/\nsecrets:\n[\s\S]*$/, "");
    y = y.replace(/ {6}TRACKER_PINFY_[A-Z_]+: .*\n/g, "").replace(/ {6}PINFY_[A-Z_]+: .*\n/g, "");
    y = y.replace(/ {4}secrets:\n(?: {6}- source:.*\n {8}.*\n {8}.*\n {8}.*\n {8}.*\n)+/, "");
    expect(y).toBe(desligado());
  });
});

describe("pinfy — constantes e segredos", () => {
  it("registro próprio do Pinfy: nunca o ghcr.io do Tracker", () => {
    expect(PINFY_REGISTRY_NOME).toBe("GHCR Encha Pinfy");
    expect(PINFY_REGISTRY_URL).toBe("ghcr.io/c4rl31r4");
    expect(PINFY_REGISTRY_URL).not.toBe("ghcr.io");
    expect(PINFY_REGISTRY_NOME).not.toBe(enchaTracker.registryAuth?.registryName);
    expect(PINFY_IMAGEM_REPO.startsWith(`${PINFY_REGISTRY_URL}/`)).toBe(true);
  });

  it("versão mínima do app é um semver", () => {
    expect(PINFY_VERSAO_MINIMA_APP).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("segredosDockerDoPinfy: nomes versionados, banco do schema pinfy, nenhum valor perdido", () => {
    const specs = segredosDockerDoPinfy(pinfy, { masterKey: "MK", dbSenha: "DB", panelPassword: "PP", sessionKey: "SK", chave: "CH" });
    expect(specs.map((s) => s.name)).toEqual(BASES_SEGREDOS_PINFY.map((b) => `${b}_1758900000`));
    expect(specs.find((s) => s.base === "encha_tracker_pinfy_database_url")?.value).toBe(urlBancoPinfy("DB"));
    expect(urlBancoPinfy("DB")).toBe("postgresql://pinfy:DB@encha_tracker_postgres:5432/tracker?schema=pinfy&sslmode=disable");
    expect(specs.map((s) => s.value)).toContain("CH");
  });

  it("época inválida lança (bug no installer, não estado válido)", () => {
    expect(() => segredosDockerDoPinfy({ ...pinfy, versaoSegredos: "x" }, { masterKey: "a", dbSenha: "b", panelPassword: "c", sessionKey: "d", chave: "e" })).toThrow();
  });
});

describe("pinfy — patch do arquivo da stack (F4.3)", () => {
  it("aplicar no arquivo sem o plugin dá exatamente o render com o plugin (fonte única)", () => {
    expect(aplicarPinfyNoArquivo(desligado(), pinfy)).toBe(ligado());
  });

  it("remover é o inverso exato; aplicar duas vezes não duplica nada", () => {
    expect(removerPinfyDoArquivo(ligado())).toBe(desligado());
    expect(removerPinfyDoArquivo(desligado())).toBe(desligado());
    expect(aplicarPinfyNoArquivo(ligado(), pinfy)).toBe(ligado());
  });

  it("o pinfy do arquivo vem de servicoPinfy: networks em forma longa, image trocada ou outra tag, nada de cópia de texto", () => {
    const outraTag = aplicarPinfyNoArquivo(desligado(), { ...pinfy, imageTag: "2.0.2" });
    expect(outraTag).toBe(enchaTracker.generateYaml(values, secrets, { ...ctxBase, pinfy: { ...pinfy, imageTag: "2.0.2" } }));
    expect(bloco(outraTag, "pinfy")).toContain("zap-api:2.0.2");
  });

  it("arquivo sem as âncoras ou com segredos de topo próprios lança, sem escrever nada", () => {
    expect(() => aplicarPinfyNoArquivo("services:\n  x:\n    image: y\n", pinfy)).toThrow(PinfyArquivoError);
    expect(() => aplicarPinfyNoArquivo(desligado() + "\nsecrets:\n  s:\n    external: true\n", pinfy)).toThrow(PinfyArquivoError);
  });

  it("serviços vivos: envs e segredos do plugin entram e saem; o resto do Spec fica", () => {
    const app = { Name: "encha_tracker_app", TaskTemplate: { ContainerSpec: { Image: "x", Env: ["A=1"], Secrets: [{ SecretName: "outro" }] }, Placement: { p: 1 } } };
    const criados = ["encha_tracker_pinfy_master_key", "encha_tracker_pinfy_db_senha"].map((base) => ({ base, id: `id-${base}`, nome: `${base}_1` }));
    const ligadoApp = specAppComPinfy(app, criados);
    expect(ligadoApp.TaskTemplate.ContainerSpec.Env).toEqual([
      "A=1",
      "TRACKER_PINFY_MASTER_KEY_FILE=/run/secrets/encha_tracker_pinfy_master_key",
      "TRACKER_PINFY_DB_SENHA_FILE=/run/secrets/encha_tracker_pinfy_db_senha",
    ]);
    expect(ligadoApp.TaskTemplate.ContainerSpec.Secrets).toHaveLength(3);
    expect(ligadoApp.TaskTemplate.Placement).toEqual({ p: 1 });
    expect(specAppSemPinfy(ligadoApp)).toEqual(app);
    expect(specAppComPinfy(ligadoApp, criados)).toEqual(ligadoApp);

    const upd = { Name: "encha_tracker_updater", TaskTemplate: { ContainerSpec: { Image: "u", Env: ["PORT=9000"] } } };
    const ligadoUpd = specUpdaterComPinfy(upd, pinfy);
    expect(ligadoUpd.TaskTemplate.ContainerSpec.Env).toContain(`PINFY_HEALTHZ_URL=${PINFY_HEALTHZ_URL}`);
    expect(ligadoUpd.TaskTemplate.ContainerSpec.Env).toContain("PINFY_SERVICE=encha_tracker_pinfy");
    expect(ligadoUpd.TaskTemplate.ContainerSpec.Env).toContain(`PINFY_FINGERPRINT=${pinfy.fingerprint}`);
    expect(specUpdaterSemPinfy(ligadoUpd)).toEqual(upd);
  });
});
