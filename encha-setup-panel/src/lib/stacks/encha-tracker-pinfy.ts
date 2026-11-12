import type { DockerSecretSpec, PinfyContext, SwarmContext } from "./types";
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
export const PINFY_HEALTHZ_URL = `http://${PINFY_HOSTNAME}:${PINFY_PORTA}/api/health`;
const CONSOLE_BASE_URL = "https://console.enchat.pro";

/**
 * Versão mínima do app do Tracker que entende `TRACKER_PINFY_*` (F1 e F3).
 * "99.0.0" até a publicação: quem publica põe a primeira versão do Tracker com
 * o plugin. Um app antigo ignoraria as envs e o zap-api reiniciaria sem banco.
 */
export const PINFY_VERSAO_MINIMA_APP = "99.0.0";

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
      - encha_tracker_net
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
