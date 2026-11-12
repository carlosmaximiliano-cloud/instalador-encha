// Instalação sob demanda do Pinfy (plugin WhatsApp) no Encha Tracker — Ciclo 119 F4.2.
//
// `instalarPinfy` é a ORQUESTRAÇÃO, pura de efeitos: recebe todas as dependências
// (Console, release, registry, Portainer, armazém) por injeção. A rota monta as
// reais (`criarDepsReais`); o harness do Tracker (tools/pinfy-stack/harness.mts)
// roda ESTE mesmo código com falsos que registram cada chamada.
//
// Ordem, falha fechada, e NADA é escrito antes da licença confirmada além da
// cunhagem do machine id (a única escrita permitida):
//   versão mínima do app -> machine id (cunhado uma vez) -> chave -> pinfy/check
//   valida:true -> sinais de dado existente (sem guardado) -> release publicada ->
//   credencial própria -> registro "GHCR Encha Pinfy" -> pré-pull -> segredos
//   guardados (ou gerados UMA vez) -> segredos Docker -> serviço pinfy.
// Estado intermediário (F4.2): o serviço sobe sem o arquivo da stack e sem as envs
// do app e do updater (F4.3). Esta etapa não é publicável sozinha.
//
// Nunca: PUT da stack (updateSwarmStack), registro `ghcr.io` do Tracker, valor de
// segredo em log/auditoria/resposta.
import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { encryptSecret, decryptSecret } from "./crypto";
import { logAudit } from "./audit";
import { machineIdNovo } from "./enchat-fingerprint";
import { getOrCreateMachineId, pareamentoAtivo, chaveDoPareamento } from "./pairing-store";
import { parseSemver, semverMaiorOuIgual } from "./semver";
import { tagDaImagem } from "./ordem-versao";
import { fetchLatestRelease, ReleaseInfoError } from "./release-info";
import { exchangeLicenseForGhcrCredentials } from "./registry-auth";
import {
  createDockerSecret,
  createService,
  getServiceExact,
  listDockerSecrets,
  listRegistries,
  createRegistry,
  updateRegistry,
  listStacks,
  getStackFile,
  pullImageWithRegistry,
  removeDockerSecret,
  removeService,
  type DockerServiceFull,
  type ServiceSpec,
} from "./portainer";
import { LABEL_SEGREDO_BASE, LABEL_SEGREDO_STACK } from "./docker-secrets";
import {
  BASES_SEGREDOS_PINFY,
  BASE_PINFY_CHAVE,
  BASE_PINFY_DATABASE_URL,
  BASE_PINFY_MASTER_KEY,
  BASE_PINFY_PANEL_PASSWORD,
  BASE_PINFY_SESSION_KEY,
  PINFY_HOSTNAME,
  PINFY_REGISTRY_NOME,
  PINFY_REGISTRY_URL,
  PINFY_SERVICO_SWARM,
  PINFY_STACK_CHAVE,
  PINFY_VERSAO_MINIMA_APP,
  segredosDockerDoPinfy,
  type ValoresSegredosPinfy,
} from "./stacks/encha-tracker-pinfy";
import type { DockerSecretSpec } from "./stacks/types";

export const STACK_TRACKER_SWARM = "encha_tracker";
export const SERVICO_APP_TRACKER = "encha_tracker_app";
const CONSOLE_BASE_URL = "https://console.enchat.pro";
const REDE_INTERNA = "encha_tracker_encha_tracker_net";

export type MotivoRecusa =
  | "app_antigo" // tag do app ilegível ou menor que a mínima
  | "machine_id_legado" // há stack_secrets da chave sem machine id
  | "sem_chave" // nenhuma chave guardada nem pareamento confirmado
  | "licenca_invalida" // pinfy/check respondeu valida:false (detalhe = reason)
  | "console_indisponivel" // rede, timeout ou 5xx
  | "dado_existente_sem_guardado" // há sinal de instalação anterior e o guardado sumiu
  | "sem_release" // o Console não publicou imagem do Pinfy
  | "falha_registro"
  | "falha_pull"
  | "falha_segredos"
  | "falha_servico";

export type ResultadoInstalacao =
  | { ok: true; imagem: string; reinstalacao: boolean }
  | { ok: false; motivo: MotivoRecusa; detalhe?: string };

export type SinalDado = boolean | "nao_verificado";
export type SinaisDeDado = { servico: SinalDado; segredo: SinalDado; arquivo: SinalDado; envs: SinalDado };

/** O que fica guardado, cifrado, em stack_secrets (chave `encha-tracker-pinfy`). */
export type Guardado = ValoresSegredosPinfy;

export type ReleasePinfy = { version: string; imageRepo: string; imageTag: string };
export type MaquinaPinfy = { machineId: string; fingerprint: string; legacy: boolean };

export type PinfyDeps = {
  agora: () => number;
  /** Segredo aleatório (hex) com `bytes` bytes. */
  gerarSegredo: (bytes: number) => string;
  app: { imagem: () => Promise<string | null> };
  maquina: {
    /** getOrCreateMachineId: cunha na primeira vez, devolve o mesmo para sempre. */
    obterOuCriar: (stack: string, hostname: string) => MaquinaPinfy;
    /** Cunha um machine id novo. NENHUM caminho da instalação pode chamar isto. */
    novo: () => string;
  };
  guardado: { ler: () => Guardado | null; gravar: (g: Guardado) => void };
  pareamento: { chave: () => string | null };
  console: {
    check: (chave: string, fingerprint: string) => Promise<{ valida: boolean; reason?: string }>;
    release: (chave: string) => Promise<ReleasePinfy | null>;
    credencial: (chave: string, fingerprint: string) => Promise<{ username: string; token: string }>;
  };
  portainer: {
    sinaisDeDado: () => Promise<SinaisDeDado>;
    garantirRegistro: (cred: { username: string; token: string }) => Promise<number>;
    pull: (imagem: string, registryId: number) => Promise<void>;
    criarSegredos: (specs: DockerSecretSpec[]) => Promise<void>;
    removerSegredos: (nomes: string[]) => Promise<void>;
    criarServico: (a: { imagem: string; registryId: number; machineId: string; segredos: DockerSecretSpec[] }) => Promise<void>;
    removerServico: () => Promise<void>;
  };
  auditar: (evento: "ok" | "falha", meta: Record<string, unknown>) => void;
};

const recusa = (motivo: MotivoRecusa, detalhe?: string): ResultadoInstalacao => ({ ok: false, motivo, ...(detalhe ? { detalhe } : {}) });

/** `ghcr.io/c4rl31r4/zap-api:1.2.3` -> imagem do Pinfy com tag fixada, nunca latest. */
export function imagemDoPinfy(r: ReleasePinfy): string {
  return `${r.imageRepo}:${r.imageTag}`;
}

/** true só se a tag da imagem viva do app é um semver >= PINFY_VERSAO_MINIMA_APP (ilegível = false). */
export function appEntendePinfy(imagemApp: string | null): boolean {
  if (!imagemApp) return false;
  const tag = tagDaImagem(imagemApp);
  return tag !== null && parseSemver(tag) !== null && semverMaiorOuIgual(tag, PINFY_VERSAO_MINIMA_APP);
}

export async function instalarPinfy(deps: PinfyDeps): Promise<ResultadoInstalacao> {
  // 1. versão mínima do app — antes de qualquer escrita (app antigo ignoraria TRACKER_PINFY_*).
  let imagemApp: string | null = null;
  try {
    imagemApp = await deps.app.imagem();
  } catch {
    imagemApp = null;
  }
  if (!appEntendePinfy(imagemApp)) return recusa("app_antigo");

  // 2. machine id: cunhado UMA vez e reutilizado para sempre (a única escrita antes da licença).
  const maquina = deps.maquina.obterOuCriar(PINFY_STACK_CHAVE, PINFY_HOSTNAME);
  if (maquina.legacy || !maquina.machineId) return recusa("machine_id_legado");

  // 3. chave: a guardada (reinstalar) ou a do pareamento confirmado.
  const guardadoAntes = deps.guardado.ler();
  const chave = guardadoAntes?.chave || deps.pareamento.chave();
  if (!chave) return recusa("sem_chave");

  // 4. licença: valida:true ou nada é escrito.
  let check: { valida: boolean; reason?: string };
  try {
    check = await deps.console.check(chave, maquina.fingerprint);
  } catch {
    return recusa("console_indisponivel");
  }
  if (!check.valida) return recusa("licenca_invalida", check.reason);

  // 5. sem guardado, qualquer sinal de instalação anterior (ou "não consegui verificar") recusa.
  if (!guardadoAntes) {
    const sinais = await deps.portainer.sinaisDeDado().catch(
      (): SinaisDeDado => ({ servico: "nao_verificado", segredo: "nao_verificado", arquivo: "nao_verificado", envs: "nao_verificado" })
    );
    if (Object.values(sinais).some((s) => s !== false)) return recusa("dado_existente_sem_guardado");
  }

  // 6. release publicada (imagem vem do Console, contra a lista fechada de repositórios).
  let release: ReleasePinfy | null;
  try {
    release = await deps.console.release(chave);
  } catch {
    return recusa("console_indisponivel");
  }
  if (!release) return recusa("sem_release");
  const imagem = imagemDoPinfy(release);

  // 7. credencial PRÓPRIA do Pinfy, registro Portainer próprio, pré-pull com ele.
  let registryId: number;
  try {
    const cred = await deps.console.credencial(chave, maquina.fingerprint);
    registryId = await deps.portainer.garantirRegistro(cred);
  } catch {
    return recusa("falha_registro");
  }
  try {
    await deps.portainer.pull(imagem, registryId);
  } catch {
    return recusa("falha_pull");
  }

  // 8. segredos: relê o guardado; só gera (uma vez) quando não há. Nunca regera.
  const reinstalacao = guardadoAntes !== null;
  const valores: Guardado =
    guardadoAntes ?? {
      masterKey: deps.gerarSegredo(24),
      dbSenha: deps.gerarSegredo(24),
      panelPassword: deps.gerarSegredo(24),
      sessionKey: deps.gerarSegredo(32),
      chave,
    };
  if (!guardadoAntes) deps.guardado.gravar(valores);

  const versaoSegredos = String(Math.floor(deps.agora() / 1000));
  const specs = segredosDockerDoPinfy(
    { imageRepo: release.imageRepo, imageTag: release.imageTag, machineId: maquina.machineId, fingerprint: maquina.fingerprint, chave, versaoSegredos },
    valores
  );
  try {
    await deps.portainer.criarSegredos(specs);
  } catch {
    await deps.portainer.removerSegredos(specs.map((s) => s.name)).catch(() => {});
    return recusa("falha_segredos");
  }

  // 9. o serviço pinfy, com o registro próprio. Falha desfaz o que este passo criou; o guardado fica.
  try {
    await deps.portainer.criarServico({ imagem, registryId, machineId: maquina.machineId, segredos: specs });
  } catch {
    await deps.portainer.removerServico().catch(() => {});
    await deps.portainer.removerSegredos(specs.map((s) => s.name)).catch(() => {});
    return recusa("falha_servico");
  }
  deps.auditar("ok", { imagem, reinstalacao });
  return { ok: true, imagem, reinstalacao };
}

// ─────────────────────────────────────────────────────────────────────────
// Dependências reais (rota). Nada daqui roda nos testes de orquestração.
// ─────────────────────────────────────────────────────────────────────────

type LinhaGuardado = { values?: Record<string, unknown>; generated?: { name: string; value: string }[] };
const NOMES_GUARDADO = {
  masterKey: "pinfy_master_key",
  dbSenha: "pinfy_db_senha",
  panelPassword: "pinfy_panel_password",
  sessionKey: "pinfy_session_key",
  chave: "pinfy_chave",
} as const;

/** Lê o guardado cifrado de `stack_secrets` (mesmo formato do installer). null = não existe ou ilegível. */
export function lerGuardadoReal(): Guardado | null {
  const row = getDb().prepare("SELECT encrypted_envs FROM stack_secrets WHERE stack_name = ?").get(PINFY_STACK_CHAVE) as
    | { encrypted_envs: string }
    | undefined;
  if (!row) return null;
  try {
    const parsed = JSON.parse(decryptSecret(row.encrypted_envs)) as LinhaGuardado;
    const m = new Map((parsed.generated ?? []).map((g) => [g.name, g.value]));
    const out = {} as Record<keyof typeof NOMES_GUARDADO, string>;
    for (const [campo, nome] of Object.entries(NOMES_GUARDADO)) {
      const v = m.get(nome);
      if (typeof v !== "string" || !v) return null;
      out[campo as keyof typeof NOMES_GUARDADO] = v;
    }
    return out;
  } catch {
    return null;
  }
}

export function gravarGuardadoReal(g: Guardado): void {
  const generated = (Object.keys(NOMES_GUARDADO) as (keyof typeof NOMES_GUARDADO)[]).map((campo) => ({ name: NOMES_GUARDADO[campo], value: g[campo] }));
  const blob = encryptSecret(JSON.stringify({ values: {}, generated }));
  const agora = Date.now();
  getDb()
    .prepare(
      `INSERT INTO stack_secrets (stack_name, encrypted_envs, created_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(stack_name) DO UPDATE SET encrypted_envs = excluded.encrypted_envs, updated_at = excluded.updated_at`
    )
    .run(PINFY_STACK_CHAVE, blob, agora, agora);
}

function envsDe(svc: DockerServiceFull): string[] {
  return (svc.Spec.TaskTemplate?.ContainerSpec as { Env?: string[] } | undefined)?.Env ?? [];
}

export function criarDepsReais(ctx: { token: string; endpointId: number; user: string; ip: string }): PinfyDeps {
  const { token, endpointId, user, ip } = ctx;
  const ids = new Map<string, { id: string; nome: string }>(); // base -> segredo criado nesta rodada

  return {
    agora: () => Date.now(),
    gerarSegredo: (bytes) => randomBytes(bytes).toString("hex"),
    app: {
      imagem: async () => {
        const svc = await getServiceExact(token, endpointId, SERVICO_APP_TRACKER);
        return svc?.Spec.TaskTemplate?.ContainerSpec?.Image ?? null;
      },
    },
    maquina: {
      obterOuCriar: (stack, hostname) => getOrCreateMachineId(stack, hostname),
      novo: () => machineIdNovo(),
    },
    guardado: { ler: lerGuardadoReal, gravar: gravarGuardadoReal },
    pareamento: {
      chave: () => {
        const p = pareamentoAtivo(PINFY_STACK_CHAVE);
        return p && p.status === "confirmado" ? chaveDoPareamento(p.id) : null;
      },
    },
    console: {
      check: async (chave, fingerprint) => {
        const res = await fetch(`${CONSOLE_BASE_URL}/api/v1/pinfy/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chave, fingerprint, versao_app: "encha-setup" }),
          signal: AbortSignal.timeout(8000),
          cache: "no-store",
        });
        if (!res.ok) throw new Error(`pinfy/check HTTP ${res.status}`);
        const j = (await res.json()) as { valida?: unknown; reason?: unknown };
        return { valida: j.valida === true, reason: typeof j.reason === "string" ? j.reason : undefined };
      },
      release: async (chave) => {
        try {
          const r = await fetchLatestRelease(CONSOLE_BASE_URL, "pinfy", "full", "stable", chave);
          return { version: r.version, imageRepo: r.imageRepo, imageTag: r.imageTag };
        } catch (e) {
          // latest_version:null ("sem release") chega como contract/nao_publicada: é recusa, não erro de rede.
          if (e instanceof ReleaseInfoError && (e.reason === "contract" || e.reason === "nao_publicada")) return null;
          throw e;
        }
      },
      credencial: (chave, fingerprint) =>
        exchangeLicenseForGhcrCredentials(`${CONSOLE_BASE_URL}/api/v1/pinfy/registry-auth`, chave, fingerprint),
    },
    portainer: {
      sinaisDeDado: async () => {
        const seguro = async <T>(f: () => Promise<T>, ler: (v: T) => boolean): Promise<SinalDado> => {
          try {
            return ler(await f());
          } catch {
            return "nao_verificado";
          }
        };
        const [servico, segredo, arquivo, envs] = await Promise.all([
          seguro(() => getServiceExact(token, endpointId, PINFY_SERVICO_SWARM), (s) => s !== null),
          seguro(
            () => listDockerSecrets(token, endpointId, [`${LABEL_SEGREDO_STACK}=${STACK_TRACKER_SWARM}`]),
            (l) => l.some((s) => BASES_SEGREDOS_PINFY.some((b) => s.Spec.Labels?.[LABEL_SEGREDO_BASE] === b))
          ),
          seguro(
            async () => {
              const st = (await listStacks(token)).find((s) => s.Name === STACK_TRACKER_SWARM);
              return st ? await getStackFile(token, st.Id) : null;
            },
            (txt) => txt !== null && /^ {2}pinfy:\s*$/m.test(txt)
          ),
          seguro(
            () => getServiceExact(token, endpointId, SERVICO_APP_TRACKER),
            (s) => s !== null && envsDe(s).some((e) => e.startsWith("TRACKER_PINFY_"))
          ),
        ]);
        return { servico, segredo, arquivo, envs };
      },
      // Registro PRÓPRIO: casa por URL `ghcr.io/c4rl31r4`, nunca por `ghcr.io` (credencial do Tracker).
      garantirRegistro: async (cred) => {
        const spec = { url: PINFY_REGISTRY_URL, name: PINFY_REGISTRY_NOME, username: cred.username, password: cred.token };
        const existente = (await listRegistries(token)).find((r) => r.URL === PINFY_REGISTRY_URL);
        if (existente) {
          await updateRegistry(token, existente.Id, spec);
          return existente.Id;
        }
        return (await createRegistry(token, spec)).Id;
      },
      pull: (imagem, registryId) => pullImageWithRegistry(token, endpointId, imagem, registryId),
      criarSegredos: async (specs) => {
        for (const s of specs) {
          const r = await createDockerSecret(token, endpointId, {
            name: s.name,
            value: s.value,
            labels: { [LABEL_SEGREDO_STACK]: STACK_TRACKER_SWARM, [LABEL_SEGREDO_BASE]: s.base },
          });
          ids.set(s.base, { id: r.ID, nome: s.name });
        }
      },
      removerSegredos: async (nomes) => {
        for (const v of ids.values()) if (nomes.includes(v.nome)) await removeDockerSecret(token, endpointId, v.id);
      },
      criarServico: async ({ imagem, registryId, machineId }) => {
        const montados = [
          BASE_PINFY_DATABASE_URL,
          BASE_PINFY_MASTER_KEY,
          BASE_PINFY_PANEL_PASSWORD,
          BASE_PINFY_SESSION_KEY,
          BASE_PINFY_CHAVE,
        ].map((base) => {
          const s = ids.get(base);
          if (!s) throw new Error(`segredo ${base} não foi criado`);
          return { SecretID: s.id, SecretName: s.nome, File: { Name: base, UID: "1000", GID: "1000", Mode: 0o400 } };
        });
        const arq = (base: string) => `/run/secrets/${base}`;
        const spec = {
          Name: PINFY_SERVICO_SWARM,
          Labels: { "com.docker.stack.namespace": STACK_TRACKER_SWARM },
          Mode: { Replicated: { Replicas: 1 } },
          UpdateConfig: { Order: "stop-first" },
          TaskTemplate: {
            ContainerSpec: {
              Image: imagem,
              Hostname: PINFY_HOSTNAME,
              Env: [
                "PORT=3000",
                `PINFY_MACHINE_ID=${machineId}`,
                `PINFY_CHAVE_FILE=${arq(BASE_PINFY_CHAVE)}`,
                `DATABASE_URL_FILE=${arq(BASE_PINFY_DATABASE_URL)}`,
                `MASTER_KEY_FILE=${arq(BASE_PINFY_MASTER_KEY)}`,
                `PANEL_PASSWORD_FILE=${arq(BASE_PINFY_PANEL_PASSWORD)}`,
                `SESSION_KEY_FILE=${arq(BASE_PINFY_SESSION_KEY)}`,
                `LICENSE_SERVER_URL=${CONSOLE_BASE_URL}`,
              ],
              Secrets: montados,
            },
            // Só a rede interna; o alias faz o DNS do Swarm resolver o hostname fixo (http://pinfy-app:3000).
            Networks: [{ Target: REDE_INTERNA, Aliases: [PINFY_HOSTNAME, "pinfy"] }],
            RestartPolicy: { Condition: "any", Delay: 5_000_000_000 },
            Placement: { Constraints: ["node.role == manager"] },
          },
        } as unknown as ServiceSpec;
        // X-Registry-Auth do registro PRÓPRIO (nunca o resolvido pelo domínio ghcr.io).
        const auth = Buffer.from(JSON.stringify({ registryId })).toString("base64");
        await createService(token, endpointId, spec, { "X-Registry-Auth": auth });
      },
      removerServico: async () => {
        const svc = await getServiceExact(token, endpointId, PINFY_SERVICO_SWARM);
        if (svc) await removeService(token, endpointId, svc.ID);
      },
    },
    auditar: (evento, meta) =>
      logAudit({
        user,
        ip,
        action: evento === "ok" ? "stack.install" : "stack.install.fail",
        target: PINFY_STACK_CHAVE,
        result: evento === "ok" ? "ok" : "error",
        meta, // nunca valor de segredo
      }),
  };
}
