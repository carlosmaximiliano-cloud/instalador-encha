import { z } from "zod";
import { randomBytes } from "node:crypto";
import { type DockerSecretSpec, type StackDefinition, type SwarmContext, fqdn } from "./types";
import { campoPais, campoPaisI18n, zPais } from "./campo-pais";
import { paisValido } from "../paises";
import {
  blocoMontagensSegredos,
  blocoSegredosTopo,
  exigeVersaoSegredos,
  linhaEnvArquivo,
  nomeSegredoVersionado,
} from "./segredos-yaml";
import { PINFY_HOSTNAME, PINFY_PORTA, PINFY_REGISTRY_NOME, PINFY_REGISTRY_URL } from "./encha-tracker-pinfy";

// ─────────────────────────────────────────────────────────────────────────
// vendas S3 — Pinfy avulso (opção 88). Fase 5 de
// Pinfy API/docs/PLANO-LICENCIAMENTO-PINFY-CONSOLE.md: o Pinfy instalado
// SOZINHO (não como serviço dentro do Encha Tracker), no domínio do cliente
// pelo Traefik, com Postgres dedicado e sem docker.sock.
//
// Licença: SEM pareamento. O painel pede a licença Grátis ao Console
// (POST /api/v1/vendas/gratis, produto "pinfy", sem edição — ver
// vendas-gratis.ts e o bloco gratisAutomatico do installer) com o MESMO
// fingerprint que o app calcula (PINFY_MACHINE_ID + hostname pinfy-app), e a
// chave devolvida vai ao pull (pinfy/registry-auth) e ao env PINFY_CHAVE.
//
// Mesma imagem, mesma conta GHCR e mesmo hostname do Pinfy embutido no
// Tracker (encha-tracker-pinfy.ts) — as constantes vêm de lá para as duas
// formas nunca divergirem.
// ─────────────────────────────────────────────────────────────────────────

const CONSOLE_BASE_URL = "https://console.enchat.pro";
const REDE_INTERNA = "pinfy_net";
const DIR_POSTGRES = "/var/enchat/pinfy-postgres";

// Bases (sem a época) dos segredos do Docker desta stack. O app roda como
// uid/gid 1000; o Postgres lê o arquivo como root antes de baixar privilégio.
const BASE = {
  databaseUrl: "pinfy_database_url",
  masterKey: "pinfy_master_key",
  panelPassword: "pinfy_panel_password",
  sessionKey: "pinfy_session_key",
  dbPassword: "pinfy_db_password",
} as const;
const SEGREDOS_APP = [BASE.databaseUrl, BASE.masterKey, BASE.panelPassword, BASE.sessionKey] as const;
const SEGREDOS_POSTGRES = [BASE.dbPassword] as const;
const TODOS = [...SEGREDOS_APP, ...SEGREDOS_POSTGRES] as const;

// Remove aspas duplas, crase e quebra de linha antes de pôr o valor no YAML
// (mesma regra de encha-tracker.ts / enchat.ts).
const sanitiza = (x: unknown): string => String(x ?? "").replace(/[`"\n\r]/g, "");

const schema = z.object({
  dominio_pinfy: fqdn,
  pais: zPais,
  // Injetada pelo installer (licença Grátis) — nunca vem do formulário.
  chave_pinfy: z.string().min(1).max(200).optional(),
});

function databaseUrl(senhaDb: string): string {
  return `postgresql://pinfy:${senhaDb}@pinfy_postgres:5432/pinfy?sslmode=disable`;
}

export function segredosDockerDoPinfy(
  _values: Record<string, unknown>,
  secrets: Record<string, string>,
  ctx: SwarmContext
): DockerSecretSpec[] {
  const versao = exigeVersaoSegredos(ctx);
  const valor: Record<(typeof TODOS)[number], string> = {
    [BASE.databaseUrl]: databaseUrl(secrets[BASE.dbPassword]),
    [BASE.masterKey]: secrets[BASE.masterKey],
    [BASE.panelPassword]: secrets[BASE.panelPassword],
    [BASE.sessionKey]: secrets[BASE.sessionKey],
    [BASE.dbPassword]: secrets[BASE.dbPassword],
  };
  return TODOS.map((base) => ({ base, name: nomeSegredoVersionado(base, versao), value: valor[base] }));
}

export const pinfy: StackDefinition = {
  id: "pinfy",
  name: "Pinfy",
  description: "API de WhatsApp do Pinfy com painel próprio, no seu domínio — licença Grátis automática.",
  category: "messaging",
  icon: "message-circle",
  dependsOn: ["traefik-portainer"],
  optionNumber: 88,
  installVia: "panel",
  appHostname: PINFY_HOSTNAME,
  hostDirs: [DIR_POSTGRES],
  protegeDadosExistentes: {
    arquivoNoHost: `${DIR_POSTGRES}/PG_VERSION`,
    segredosQueNaoPodemSerNovos: [BASE.masterKey, BASE.dbPassword],
  },
  transientFields: ["chave_pinfy"],

  release: { baseUrl: CONSOLE_BASE_URL, app: "pinfy", edicao: "full", canal: "stable" },

  // Sem `versaoOk`: o Pinfy avulso nasce sem pareamento em qualquer versão.
  gratisAutomatico: { consoleBaseUrl: CONSOLE_BASE_URL, produto: "pinfy", targetField: "chave_pinfy" },

  registryAuth: {
    registryHost: PINFY_REGISTRY_URL,
    registryName: PINFY_REGISTRY_NOME,
    exchangeUrl: `${CONSOLE_BASE_URL}/api/v1/pinfy/registry-auth`,
    licenseField: "chave_pinfy",
    // No update a chave é relida do env do serviço já rodando — por isso
    // PINFY_CHAVE vai em texto (não como segredo do Docker).
    licenseEnvVar: "PINFY_CHAVE",
    licenseEnvService: "pinfy_app",
    images: (_v, release) => {
      if (!release) throw new Error("release não resolvida antes de registryAuth.images — bug no installer.");
      return [`${release.imageRepo}:${release.imageTag}`];
    },
  },

  updateViaRelease: (release) => [{ service: "pinfy_app", image: `${release.imageRepo}:${release.imageTag}` }],

  fields: [
    {
      name: "dominio_pinfy",
      label: "Domínio do Pinfy",
      kind: "domain",
      placeholder: "zap.suaempresa.com",
      group: "Domínios",
      helpText: "O DNS já deve apontar para esta VPS antes de instalar.",
    },
    campoPais("Licença"),
  ],
  schema,
  generateSecrets: () => [
    { name: BASE.masterKey, label: "Chave mestra da API", value: randomBytes(32).toString("base64url"), reveal: true },
    { name: BASE.panelPassword, label: "Senha do painel", value: randomBytes(18).toString("base64url"), reveal: true },
    { name: BASE.sessionKey, label: "Chave da sessão", value: randomBytes(32).toString("base64url"), reveal: true },
    { name: BASE.dbPassword, value: randomBytes(24).toString("hex") },
  ],
  dockerSecrets: segredosDockerDoPinfy,
  generateYaml(values, _secrets, ctx) {
    const v = values as z.infer<typeof schema>;
    if (!ctx.release) throw new Error("ctx.release ausente em generateYaml — bug no installer.");
    const versao = exigeVersaoSegredos(ctx);
    const net = ctx.networkName;
    const domain = sanitiza(v.dominio_pinfy);
    const { imageRepo, imageTag } = ctx.release;
    const linhaPais = paisValido(v.pais) ? `      PINFY_PAIS: "${v.pais}"\n` : "";
    return `version: "3.7"
services:

  pinfy_app:
    image: ${imageRepo}:${imageTag}
    hostname: ${PINFY_HOSTNAME}
    networks:
      - ${net}
      - ${REDE_INTERNA}
    environment:
      PORT: "${PINFY_PORTA}"
      TZ: "America/Sao_Paulo"
      PINFY_MACHINE_ID: "${sanitiza(ctx.machineId ?? "")}"
      PINFY_CHAVE: "${sanitiza(v.chave_pinfy)}"
${linhaPais}      LICENSE_SERVER_URL: "${CONSOLE_BASE_URL}"
${SEGREDOS_APP.map((b) => linhaEnvArquivo(envDe(b), b)).join("\n")}
${blocoMontagensSegredos(SEGREDOS_APP.map((base) => ({ base, uid: "1000", gid: "1000" })))}    deploy:
      replicas: 1
      # stop-first: uma instância só. Duas réplicas ao mesmo tempo (start-first)
      # abririam as MESMAS sessões do WhatsApp em dois processos durante o
      # update — conflito de sessão no Baileys. Mesma regra do Pinfy embutido
      # no Tracker (encha-tracker-pinfy.ts) e do pinfy da stack do EnchaT.
      update_config:
        order: stop-first
      restart_policy:
        condition: any
        delay: 5s
      placement:
        constraints:
          - node.role == manager
      labels:
        - "traefik.enable=true"
        - "traefik.docker.network=${net}"
        - "traefik.http.routers.pinfy.rule=Host(\`${domain}\`)"
        - "traefik.http.routers.pinfy.entrypoints=websecure"
        - "traefik.http.routers.pinfy.tls=true"
        - "traefik.http.routers.pinfy.tls.certresolver=letsencryptresolver"
        - "traefik.http.routers.pinfy-http.rule=Host(\`${domain}\`)"
        - "traefik.http.routers.pinfy-http.entrypoints=web"
        - "traefik.http.routers.pinfy-http.middlewares=pinfy-https-redirect"
        - "traefik.http.middlewares.pinfy-https-redirect.redirectscheme.scheme=https"
        - "traefik.http.middlewares.pinfy-https-redirect.redirectscheme.permanent=true"
        - "traefik.http.services.pinfy.loadbalancer.server.port=${PINFY_PORTA}"

  pinfy_postgres:
    image: postgres:16-alpine
    networks:
      - ${REDE_INTERNA}
    volumes:
      - ${DIR_POSTGRES}:/var/lib/postgresql/data
    environment:
      POSTGRES_USER: "pinfy"
      POSTGRES_DB: "pinfy"
${linhaEnvArquivo("POSTGRES_PASSWORD", BASE.dbPassword)}
${blocoMontagensSegredos(SEGREDOS_POSTGRES.map((base) => ({ base, uid: "0", gid: "0" })))}    deploy:
      replicas: 1
      restart_policy:
        condition: any
      placement:
        constraints:
          - node.role == manager

networks:
  ${net}:
    external: true
    name: ${net}
  ${REDE_INTERNA}:
    driver: overlay
    attachable: true
${blocoSegredosTopo(TODOS.map((base) => ({ base, nome: nomeSegredoVersionado(base, versao) })))}`;
  },
  postInstall: {
    accessUrl: (v) => `https://${(v as z.infer<typeof schema>).dominio_pinfy}`,
    notes: () => [
      "Guarde a senha do painel, a chave mestra da API e a chave da sessão exibidas acima — elas aparecem só agora.",
      "A licença Grátis do Pinfy foi criada e vinculada a esta instalação automaticamente.",
    ],
  },
  i18n: {
    en: {
      description: "Pinfy WhatsApp API with its own panel, on your domain — automatic Free license.",
      fields: {
        dominio_pinfy: {
          label: "Pinfy domain",
          placeholder: "zap.yourcompany.com",
          helpText: "The DNS must already point to this VPS before installing.",
          group: "Domains",
        },
        pais: campoPaisI18n({ en: "License", es: "Licencia" }).en,
      },
      secretLabels: {
        [BASE.masterKey]: "API master key",
        [BASE.panelPassword]: "Panel password",
        [BASE.sessionKey]: "Session key",
      },
    },
    es: {
      description: "API de WhatsApp de Pinfy con panel propio, en tu dominio — licencia Gratis automática.",
      fields: {
        dominio_pinfy: {
          label: "Dominio de Pinfy",
          placeholder: "zap.suempresa.com",
          helpText: "El DNS ya debe apuntar a esta VPS antes de instalar.",
          group: "Dominios",
        },
        pais: campoPaisI18n({ en: "License", es: "Licencia" }).es,
      },
      secretLabels: {
        [BASE.masterKey]: "Clave maestra de la API",
        [BASE.panelPassword]: "Contraseña del panel",
        [BASE.sessionKey]: "Clave de sesión",
      },
    },
  },
};

function envDe(base: (typeof SEGREDOS_APP)[number]): string {
  switch (base) {
    case BASE.databaseUrl:
      return "DATABASE_URL";
    case BASE.masterKey:
      return "MASTER_KEY";
    case BASE.panelPassword:
      return "PANEL_PASSWORD";
    case BASE.sessionKey:
      return "SESSION_KEY";
  }
}
