import type { DockerSecretSpec, PinfyContext, SwarmContext } from "./types";
import { parseSemver, semverMaiorOuIgual } from "../semver";
import { blocoMontagensSegredos, blocoSegredosTopo, nomeSegredoVersionado, linhaEnvArquivo, exigeVersaoSegredos } from "./segredos-yaml";

// Plugin WhatsApp (Pinfy) do Encha Tracker — Ciclo 119 F4. Tudo que o YAML da
// stack ganha quando o cliente instala o plugin mora aqui; encha-tracker.ts só
// chama. A flag é a presença de `ctx.pinfy`: sem ela cada função devolve ""
// e o YAML é byte a byte o de antes do plugin (deploy/docker-stack.yaml).

/** Hostname fixo do serviço: entra no fingerprint do Pinfy (fingerprintEnchat). */
export const PINFY_HOSTNAME = "pinfy-app";
/** Nome do serviço dentro do compose e no Swarm (stack `encha_tracker`). */
export const PINFY_SERVICO_COMPOSE = "pinfy";
export const PINFY_SERVICO_SWARM = "encha_tracker_pinfy";
/** Repositório da imagem (conta do Pinfy, distinta da do Tracker). */
export const PINFY_IMAGEM_REPO = "ghcr.io/c4rl31r4/zap-api";
/** Registro Portainer PRÓPRIO do Pinfy: nunca o `ghcr.io` do Tracker. */
export const PINFY_REGISTRY_NOME = "GHCR Encha Pinfy";
export const PINFY_REGISTRY_URL = "ghcr.io/c4rl31r4";
/** Chave de stack do Pinfy em `stack_machine_ids` e `stack_secrets`. */
export const PINFY_STACK_CHAVE = "encha-tracker-pinfy";
export const PINFY_PORTA = "3000";
/** Nome curto do serviço no DNS da rede (o `stack deploy` o acrescenta sozinho ao alias `pinfy-app`). */
export const PINFY_ALIAS_CURTO = "pinfy";
/** Aliases do serviço criado por API: o mesmo que o `stack deploy` entrega ao render (`pinfy-app`) mais o nome curto. */
export const PINFY_ALIASES_REDE = [PINFY_HOSTNAME, PINFY_ALIAS_CURTO] as const;
/** A rede interna da stack `encha_tracker` como o Swarm a nomeia (prefixo da stack + nome no compose). */
export const PINFY_REDE_INTERNA = "encha_tracker_encha_tracker_net";
export const PINFY_HEALTHZ_URL = `http://${PINFY_HOSTNAME}:${PINFY_PORTA}/api/health`;
const CONSOLE_BASE_URL = "https://console.enchat.pro";

/**
 * Versão mínima do app do Tracker que entende `TRACKER_PINFY_*` (F1 e F3). Um app antigo ignoraria as
 * envs e o zap-api reiniciaria sem banco.
 *
 * O Tracker publica em duas linhas ao mesmo tempo (a estável, hoje 1.4.x, e a beta, hoje 1.5.x), então
 * um número só não serve: o mínimo da estável deixaria passar toda beta antiga. Por isso o mínimo é por
 * LINHA (`maior.menor`) em `PINFY_VERSAO_MINIMA_POR_LINHA`, e `PINFY_VERSAO_MINIMA_APP` é o mínimo de
 * toda linha que não está no mapa.
 *
 * Fechado até a publicação: "99.0.0" e mapa vazio recusam todo Tracker que existe. Quem publica o
 * primeiro Tracker com o plugin põe aqui a versão de cada linha em que ele saiu (por exemplo
 * `{ "1.4": "1.4.5", "1.5": "1.5.91" }`) e baixa `PINFY_VERSAO_MINIMA_APP` para a primeira linha em que
 * todo Tracker já nasce com o plugin (por exemplo "1.6.0").
 */
export const PINFY_VERSAO_MINIMA_APP = "99.0.0";
export const PINFY_VERSAO_MINIMA_POR_LINHA: Readonly<Record<string, string>> = {};

/** true só se a versão (semver estrito) é >= o mínimo da linha dela; sem linha no mapa, >= o mínimo geral. Ilegível = false. */
export function versaoEntendePinfy(
  versao: string,
  porLinha: Readonly<Record<string, string>> = PINFY_VERSAO_MINIMA_POR_LINHA,
  geral: string = PINFY_VERSAO_MINIMA_APP
): boolean {
  const p = parseSemver(versao);
  if (!p) return false;
  const minimo = Object.prototype.hasOwnProperty.call(porLinha, `${p[0]}.${p[1]}`) ? porLinha[`${p[0]}.${p[1]}`] : geral;
  return semverMaiorOuIgual(versao, minimo);
}

// Segredos do Docker do Pinfy (base sem a época). Nomes de arquivo em /run/secrets.
export const BASE_PINFY_MASTER_KEY = "encha_tracker_pinfy_master_key";
export const BASE_PINFY_DB_SENHA = "encha_tracker_pinfy_db_senha";
export const BASE_PINFY_DATABASE_URL = "encha_tracker_pinfy_database_url";
export const BASE_PINFY_PANEL_PASSWORD = "encha_tracker_pinfy_panel_password";
export const BASE_PINFY_SESSION_KEY = "encha_tracker_pinfy_session_key";
export const BASE_PINFY_CHAVE = "encha_tracker_pinfy_chave";

export const BASES_SEGREDOS_PINFY = [
  BASE_PINFY_MASTER_KEY,
  BASE_PINFY_DB_SENHA,
  BASE_PINFY_DATABASE_URL,
  BASE_PINFY_PANEL_PASSWORD,
  BASE_PINFY_SESSION_KEY,
  BASE_PINFY_CHAVE,
] as const;

// Quem roda o processo em cada imagem (uid/gid do arquivo montado, modo 0400):
// app do Tracker = `tracker` (1000, deploy/Dockerfile); zap-api = `node` (1000).
const DONO = { uid: "1000", gid: "1000" } as const;
const MONTAGENS_APP = [BASE_PINFY_MASTER_KEY, BASE_PINFY_DB_SENHA] as const;
const MONTAGENS_PINFY = [
  BASE_PINFY_DATABASE_URL,
  BASE_PINFY_MASTER_KEY,
  BASE_PINFY_PANEL_PASSWORD,
  BASE_PINFY_SESSION_KEY,
  BASE_PINFY_CHAVE,
] as const;

const san = (x: unknown): string => String(x ?? "").replace(/[`"\n\r]/g, "");

/** Envs do `app` (nomes de internal/pinfy/config.go), para `environment:`. Vazio sem o plugin. */
export function envsAppPinfy(p: PinfyContext | undefined): string {
  if (!p) return "";
  return (
    `${linhaEnvArquivo("TRACKER_PINFY_MASTER_KEY", BASE_PINFY_MASTER_KEY)}\n` +
    `${linhaEnvArquivo("TRACKER_PINFY_DB_SENHA", BASE_PINFY_DB_SENHA)}\n`
  );
}

/** `secrets:` do serviço app (montagens em /run/secrets), antes de `deploy:`. Vazio sem o plugin. */
export function segredosAppPinfy(p: PinfyContext | undefined): string {
  if (!p) return "";
  return blocoMontagensSegredos(MONTAGENS_APP.map((base) => ({ base, ...DONO })));
}

/** As cinco envs do updater (contrato da F3). `PINFY_CHAVE` vai em texto, como TRACKER_LICENSE_KEY. */
export function envsUpdaterPinfy(p: PinfyContext | undefined): string {
  if (!p) return "";
  return (
    `      PINFY_SERVICE: "${PINFY_SERVICO_SWARM}"\n` +
    `      PINFY_IMAGEM_PADRAO: "${san(p.imageRepo)}"\n` +
    `      PINFY_HEALTHZ_URL: "${PINFY_HEALTHZ_URL}"\n` +
    `      PINFY_CHAVE: "${san(p.chave)}"\n` +
    `      PINFY_FINGERPRINT: "${san(p.fingerprint)}"\n`
  );
}

/**
 * O serviço `pinfy` (D2): rede interna apenas, sem Traefik, sem porta, sem
 * docker.sock, stop-first (uma instância só), restart `any` sem max_attempts.
 * Começa por uma linha em branco e termina em "\n".
 */
export function servicoPinfy(p: PinfyContext | undefined): string {
  if (!p) return "";
  return `
  # Plugin WhatsApp (Pinfy) — Ciclo 119. Só rede interna: o app do Tracker é o
  # único cliente; nada de Traefik, porta publicada ou docker.sock.
  pinfy:
    image: ${san(p.imageRepo)}:${san(p.imageTag)}
    hostname: ${PINFY_HOSTNAME}
    networks:
      encha_tracker_net:
        aliases:
          - ${PINFY_HOSTNAME}
    environment:
      PORT: "${PINFY_PORTA}"
      PINFY_MACHINE_ID: "${san(p.machineId)}"
${linhaEnvArquivo("PINFY_CHAVE", BASE_PINFY_CHAVE)}
${linhaEnvArquivo("DATABASE_URL", BASE_PINFY_DATABASE_URL)}
${linhaEnvArquivo("MASTER_KEY", BASE_PINFY_MASTER_KEY)}
${linhaEnvArquivo("PANEL_PASSWORD", BASE_PINFY_PANEL_PASSWORD)}
${linhaEnvArquivo("SESSION_KEY", BASE_PINFY_SESSION_KEY)}
      LICENSE_SERVER_URL: "${CONSOLE_BASE_URL}"
${blocoMontagensSegredos(MONTAGENS_PINFY.map((base) => ({ base, ...DONO })))}    deploy:
      replicas: 1
      update_config:
        order: stop-first
      restart_policy:
        condition: any
        delay: 5s
      placement:
        constraints:
          - node.role == manager
`;
}

/** Bloco `secrets:` de topo (externos, nome versionado). Vazio sem o plugin. */
export function segredosTopoPinfy(p: PinfyContext | undefined): string {
  if (!p) return "";
  const versao = versaoDe(p);
  return blocoSegredosTopo(BASES_SEGREDOS_PINFY.map((base) => ({ base, nome: nomeSegredoVersionado(base, versao) })));
}

function versaoDe(p: PinfyContext): string {
  return exigeVersaoSegredos({ versaoSegredos: p.versaoSegredos } as SwarmContext);
}

export type ValoresSegredosPinfy = {
  masterKey: string;
  dbSenha: string;
  panelPassword: string;
  sessionKey: string;
  chave: string;
};

/** URL do banco do Pinfy: papel e schema `pinfy`, criados pelo próprio Tracker no boot (F1). */
export function urlBancoPinfy(dbSenha: string): string {
  return `postgresql://pinfy:${dbSenha}@encha_tracker_postgres:5432/tracker?schema=pinfy&sslmode=disable`;
}

/** Os segredos do Docker a criar antes de ligar o plugin (nome versionado; o valor nunca é logado). */
export function segredosDockerDoPinfy(p: PinfyContext, v: ValoresSegredosPinfy): DockerSecretSpec[] {
  const versao = versaoDe(p);
  const valor: Record<(typeof BASES_SEGREDOS_PINFY)[number], string> = {
    [BASE_PINFY_MASTER_KEY]: v.masterKey,
    [BASE_PINFY_DB_SENHA]: v.dbSenha,
    [BASE_PINFY_DATABASE_URL]: urlBancoPinfy(v.dbSenha),
    [BASE_PINFY_PANEL_PASSWORD]: v.panelPassword,
    [BASE_PINFY_SESSION_KEY]: v.sessionKey,
    [BASE_PINFY_CHAVE]: v.chave,
  };
  return BASES_SEGREDOS_PINFY.map((base) => ({ base, name: nomeSegredoVersionado(base, versao), value: valor[base] }));
}

// ─────────────────────────────────────────────────────────────────────────
// Arquivo da stack e serviços vivos (F4.3). O arquivo gravado pelo painel é o
// PATCH do arquivo atual (nunca um YAML regenerado): cada trecho inserido vem
// das mesmas funções do render (`servicoPinfy`, `envs*Pinfy`, `segredos*Pinfy`),
// de modo que "arquivo do plugin ligado" == render com `ctx.pinfy`. Fonte única.
// ─────────────────────────────────────────────────────────────────────────

export class PinfyArquivoError extends Error {}

function trocarUma(compose: string, re: RegExp, novo: (achado: string) => string, rotulo: string): string {
  const achados = compose.match(re) ?? [];
  if (achados.length !== 1) throw new PinfyArquivoError(`compose_inesperado: ${rotulo} (${achados.length} ocorrências)`);
  return compose.replace(re, (m) => novo(m));
}

/** Tira do arquivo tudo que a instalação pôs (inverso exato de `aplicarPinfyNoArquivo`). Idempotente. */
export function removerPinfyDoArquivo(compose: string): string {
  return (
    compose
      // serviço pinfy: o bloco inteiro, os comentários de cima e a linha em branco antes
      .replace(/\n?(?: {2}#.*\n)* {2}pinfy:\n(?: {4}.*\n)+/, "")
      .replace(/^ {6}TRACKER_PINFY_\w+: .*\n/gm, "")
      .replace(/^ {6}PINFY_(?:SERVICE|IMAGEM_PADRAO|HEALTHZ_URL|CHAVE|FINGERPRINT): .*\n/gm, "")
      // montagens de segredos do app (só se todas forem do Pinfy)
      .replace(/^ {4}secrets:\n(?: {6}- source: encha_tracker_pinfy_\w+\n(?: {8}\w+: .*\n)+)+/m, "")
      // segredos externos de topo
      .replace(/\nsecrets:\n(?: {2}encha_tracker_pinfy_\w+:\n(?: {4}\w+: .*\n)+)+/, "")
  );
}

/** Acrescenta o plugin ao arquivo ATUAL. Ancoras ausentes ou ambíguas lançam `PinfyArquivoError` (nada é escrito). */
export function aplicarPinfyNoArquivo(compose: string, p: PinfyContext): string {
  let c = removerPinfyDoArquivo(compose);
  c = trocarUma(c, /^ {6}TRACKER_UPDATER_TOKEN: .*\n(?= {4}deploy:\n)/gm, (m) => m + envsAppPinfy(p) + segredosAppPinfy(p), "serviço app");
  c = trocarUma(c, /^ {6}PORT: "9000"\n(?= {4}deploy:\n)/gm, (m) => m + envsUpdaterPinfy(p), "serviço updater");
  c = trocarUma(c, /\n(?=\nvolumes:\n)/g, (m) => m + servicoPinfy(p), "fim dos serviços");
  if (/^secrets:/m.test(c) || !c.endsWith("\n")) throw new PinfyArquivoError("compose_inesperado: segredos de topo já existem");
  return c + segredosTopoPinfy(p);
}

// Serviços vivos (Portainer/Docker): o resto do Spec é preservado; só mudam envs e segredos do Pinfy.
type SpecVivo = { TaskTemplate?: { ContainerSpec?: { Env?: string[]; Secrets?: unknown[]; [k: string]: unknown }; [k: string]: unknown }; [k: string]: unknown };
export type SegredoCriado = { base: string; id: string; nome: string };

const NOMES_ENVS_UPDATER = ["PINFY_SERVICE", "PINFY_IMAGEM_PADRAO", "PINFY_HEALTHZ_URL", "PINFY_CHAVE", "PINFY_FINGERPRINT"] as const;
const ehSegredoPinfy = (s: unknown): boolean => String((s as { SecretName?: string })?.SecretName ?? "").startsWith("encha_tracker_pinfy_");

function comContainer<T extends SpecVivo>(spec: T, f: (cs: NonNullable<NonNullable<SpecVivo["TaskTemplate"]>["ContainerSpec"]>) => Record<string, unknown>): T {
  const tt = spec.TaskTemplate ?? {};
  return { ...spec, TaskTemplate: { ...tt, ContainerSpec: { ...(tt.ContainerSpec ?? {}), ...f(tt.ContainerSpec ?? {}) } } } as T;
}

export function specAppComPinfy<T extends SpecVivo>(spec: T, criados: SegredoCriado[]): T {
  return comContainer(specAppSemPinfy(spec), (cs) => ({
    Env: [...(cs.Env ?? []), `TRACKER_PINFY_MASTER_KEY_FILE=/run/secrets/${BASE_PINFY_MASTER_KEY}`, `TRACKER_PINFY_DB_SENHA_FILE=/run/secrets/${BASE_PINFY_DB_SENHA}`],
    Secrets: [
      ...(cs.Secrets ?? []),
      ...MONTAGENS_APP.map((base) => {
        const s = criados.find((c) => c.base === base);
        if (!s) throw new Error(`segredo ${base} não foi criado`);
        return { SecretID: s.id, SecretName: s.nome, File: { Name: base, UID: DONO.uid, GID: DONO.gid, Mode: 0o400 } };
      }),
    ],
  }));
}

export function specAppSemPinfy<T extends SpecVivo>(spec: T): T {
  return comContainer(spec, (cs) => ({
    Env: (cs.Env ?? []).filter((e) => !e.startsWith("TRACKER_PINFY_")),
    Secrets: (cs.Secrets ?? []).filter((s) => !ehSegredoPinfy(s)),
  }));
}

export function specUpdaterComPinfy<T extends SpecVivo>(spec: T, p: PinfyContext): T {
  return comContainer(specUpdaterSemPinfy(spec), (cs) => ({
    Env: [
      ...(cs.Env ?? []),
      `PINFY_SERVICE=${PINFY_SERVICO_SWARM}`,
      `PINFY_IMAGEM_PADRAO=${san(p.imageRepo)}`,
      `PINFY_HEALTHZ_URL=${PINFY_HEALTHZ_URL}`,
      `PINFY_CHAVE=${san(p.chave)}`,
      `PINFY_FINGERPRINT=${san(p.fingerprint)}`,
    ],
  }));
}

export function specUpdaterSemPinfy<T extends SpecVivo>(spec: T): T {
  return comContainer(spec, (cs) => ({ Env: (cs.Env ?? []).filter((e) => !NOMES_ENVS_UPDATER.some((n) => e.startsWith(`${n}=`))) }));
}
