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
// F4.3 completa a instalação: depois dos segredos Docker vem o ARQUIVO da stack
// (patch do arquivo atual, compare-and-swap, imagens vivas de app e updater),
// depois o serviço pinfy, depois as envs/segredos do app e as cinco envs do updater.
// `desinstalarPinfy` é a ordem inversa e nunca apaga dado (guardado, machine id,
// schema, volumes).
//
// Nunca: PUT da stack (updateSwarmStack), registro `ghcr.io` do Tracker, valor de
// segredo em log/auditoria/resposta.
import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { encryptSecret, decryptSecret } from "./crypto";
import { logAudit } from "./audit";
import { machineIdNovo } from "./enchat-fingerprint";
import { getOrCreateMachineId, pareamentoAtivo, chaveDoPareamento } from "./pairing-store";
import { tagDaImagem } from "./ordem-versao";
import { fetchLatestRelease, fetchLatestReleaseCached, ReleaseInfoError } from "./release-info";
import { exchangeLicenseForGhcrCredentials } from "./registry-auth";
import {
  createDockerSecret,
  createService,
  getServiceExact,
  getSwarmNetworkByName,
  listDockerSecrets,
  listRegistries,
  createRegistry,
  updateRegistry,
  listStacks,
  getStackFile,
  pullImageWithRegistry,
  removeDockerSecret,
  removeService,
  updateService,
  type DockerServiceFull,
  type ServiceSpec,
} from "./portainer";
import { LABEL_SEGREDO_BASE, LABEL_SEGREDO_STACK } from "./docker-secrets";
import { gravarComposeEmDisco } from "./stack-disco";
import { liberarLease, tentarLeaseDetalhado } from "./stack-sync-store";
import { aplicarPatchTracker, ehImgTracker, STACK_TRACKER } from "./sincronizar-stack";
import {
  BASES_SEGREDOS_PINFY,
  BASE_PINFY_CHAVE,
  BASE_PINFY_DATABASE_URL,
  BASE_PINFY_MASTER_KEY,
  BASE_PINFY_PANEL_PASSWORD,
  BASE_PINFY_SESSION_KEY,
  PINFY_ALIASES_REDE,
  PINFY_HOSTNAME,
  PINFY_REDE_INTERNA,
  PINFY_REGISTRY_NOME,
  PINFY_REGISTRY_URL,
  PINFY_SERVICO_SWARM,
  PINFY_STACK_CHAVE,
  aplicarPinfyNoArquivo,
  removerPinfyDoArquivo,
  segredosDockerDoPinfy,
  specAppComPinfy,
  specAppSemPinfy,
  specUpdaterComPinfy,
  specUpdaterSemPinfy,
  versaoEntendePinfy,
  type SegredoCriado,
  type ValoresSegredosPinfy,
} from "./stacks/encha-tracker-pinfy";
import type { DockerSecretSpec, PinfyContext } from "./stacks/types";

export const STACK_TRACKER_SWARM = "encha_tracker";
export const SERVICO_APP_TRACKER = "encha_tracker_app";
export const SERVICO_UPDATER_TRACKER = "encha_tracker_updater";
const CONSOLE_BASE_URL = "https://console.enchat.pro";

export type MotivoRecusa =
  | "app_antigo" // tag do app ilegível ou menor que a mínima
  | "rede_interna_ausente" // a rede interna do Tracker não existe, não está no app vivo ou não deu para verificar
  | "servico_ja_existe" // o serviço encha_tracker_pinfy já está vivo: instalar por cima não é deste passo (nada é escrito)
  | "machine_id_legado" // há stack_secrets da chave sem machine id
  | "sem_chave" // nenhuma chave guardada nem pareamento confirmado
  | "licenca_invalida" // pinfy/check respondeu valida:false (detalhe = reason)
  | "console_indisponivel" // rede, timeout ou 5xx
  | "dado_existente_sem_guardado" // há sinal de instalação anterior e o guardado sumiu
  | "sem_release" // o Console não publicou imagem do Pinfy
  | "falha_registro"
  | "falha_pull"
  | "falha_segredos"
  | "falha_servico"
  | "falha_arquivo" // arquivo da stack ilegível, sem as âncoras esperadas ou gravação recusada
  | "falha_integracao" // envs/segredos do app ou do updater não aplicados
  | "falha_desinstalar";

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
  /** Arquivo da stack `encha_tracker` no Portainer. `gravar` é compare-and-swap (esperado -> novo), sob lease. */
  arquivo: {
    ler: () => Promise<{ compose: string; imagemApp: string; imagemUpdater: string }>;
    gravar: (esperado: string, novo: string) => Promise<void>;
  };
  console: {
    check: (chave: string, fingerprint: string) => Promise<{ valida: boolean; reason?: string }>;
    release: (chave: string) => Promise<ReleasePinfy | null>;
    credencial: (chave: string, fingerprint: string) => Promise<{ username: string; token: string }>;
  };
  portainer: {
    /**
     * ID da rede interna `encha_tracker_encha_tracker_net` SE ela existe E está em `TaskTemplate.Networks` do app vivo
     * (o mesmo ID vira o `Target` do serviço pinfy). null = ausente, fora do app ou não verificável.
     */
    redeInterna: () => Promise<string | null>;
    sinaisDeDado: () => Promise<SinaisDeDado>;
    /** O serviço `encha_tracker_pinfy` existe agora? "nao_verificado" quando a consulta falha. */
    servicoVivo: () => Promise<boolean | "nao_verificado">;
    garantirRegistro: (cred: { username: string; token: string }) => Promise<number>;
    pull: (imagem: string, registryId: number) => Promise<void>;
    criarSegredos: (specs: DockerSecretSpec[]) => Promise<void>;
    removerSegredos: (nomes: string[]) => Promise<void>;
    criarServico: (a: {
      imagem: string;
      registryId: number;
      machineId: string;
      segredos: DockerSecretSpec[];
      /** ID da rede interna (de `redeInterna`) e os aliases que o DNS do Swarm resolve para o serviço. */
      redeId: string;
      aliases: readonly string[];
    }) => Promise<void>;
    removerServico: () => Promise<void>;
    /** Envs `TRACKER_PINFY_*_FILE` e os dois segredos montados no serviço `app` vivo. */
    ligarApp: (segredos: DockerSecretSpec[]) => Promise<void>;
    desligarApp: () => Promise<void>;
    /** As cinco envs `PINFY_*` do updater vivo. */
    ligarUpdater: (p: PinfyContext) => Promise<void>;
    desligarUpdater: () => Promise<void>;
    /** Apaga os segredos DOCKER do Pinfy (o guardado cifrado do painel não é tocado). */
    removerSegredosDoPinfy: () => Promise<void>;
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
  return tag !== null && versaoEntendePinfy(tag);
}

/**
 * O plugin pode ser oferecido nesta instalação? Só quando o Tracker vivo entende o plugin E o Console já
 * publicou a release do Pinfy. Sem as duas coisas não há o que instalar, então o card não mostra o botão e
 * a rota não abre pareamento (o pareamento é uma escrita real no Console). Qualquer dúvida fecha.
 */
export type DisponibilidadePinfy = { disponivel: true } | { disponivel: false; motivo: "app_antigo" | "sem_release" | "console_indisponivel" };

export type DepsDisponibilidade = {
  app: { imagem: () => Promise<string | null> };
  /** true se o Console tem release publicada do Pinfy (consulta anônima); lança em falha de rede ou do Console. */
  releasePublicada: () => Promise<boolean>;
};

export async function disponibilidadePinfy(deps: DepsDisponibilidade): Promise<DisponibilidadePinfy> {
  let imagemApp: string | null = null;
  try {
    imagemApp = await deps.app.imagem();
  } catch {
    imagemApp = null;
  }
  if (!appEntendePinfy(imagemApp)) return { disponivel: false, motivo: "app_antigo" };
  try {
    if (!(await deps.releasePublicada())) return { disponivel: false, motivo: "sem_release" };
  } catch {
    return { disponivel: false, motivo: "console_indisponivel" };
  }
  return { disponivel: true };
}

/** Canais em que a release do Pinfy pode estar publicada (a consulta anônima não conhece o canal do plano). */
const CANAIS_DA_RELEASE = ["stable", "beta"] as const;

/** As dependências reais de `disponibilidadePinfy`: a imagem do app pelo Portainer e `/api/version?app=pinfy` sem chave (cache de 5 min). */
export function criarDepsDisponibilidade(a: { token: string; endpointId: number }): DepsDisponibilidade {
  return {
    app: {
      imagem: async () => {
        const svc = await getServiceExact(a.token, a.endpointId, SERVICO_APP_TRACKER);
        return svc?.Spec.TaskTemplate?.ContainerSpec?.Image ?? null;
      },
    },
    releasePublicada: async () => {
      for (const canal of CANAIS_DA_RELEASE) {
        try {
          await fetchLatestReleaseCached({ baseUrl: CONSOLE_BASE_URL, app: "pinfy", edicao: "full", canal }, `pinfy-disponivel:${canal}`);
          return true;
        } catch (e) {
          // latest_version:null ("sem release") chega como contract/nao_publicada: tenta o outro canal.
          if (e instanceof ReleaseInfoError && (e.reason === "contract" || e.reason === "nao_publicada")) continue;
          throw e;
        }
      }
      return false;
    },
  };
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

  // 1b. a rede interna do Tracker existe e está no app vivo — antes de qualquer escrita (o serviço só fala por ela).
  let redeId: string | null = null;
  try {
    redeId = await deps.portainer.redeInterna();
  } catch {
    redeId = null;
  }
  if (!redeId) return recusa("rede_interna_ausente");

  // 2. machine id: cunhado UMA vez e reutilizado para sempre (a única escrita antes da licença).
  const maquina = deps.maquina.obterOuCriar(PINFY_STACK_CHAVE, PINFY_HOSTNAME);
  if (maquina.legacy || !maquina.machineId) return recusa("machine_id_legado");

  // 3. chave: a guardada (reinstalar) ou a do pareamento confirmado.
  const guardadoAntes = deps.guardado.ler();
  const chave = guardadoAntes?.chave || deps.pareamento.chave();
  if (!chave) return recusa("sem_chave");

  // 3b. reinstalação com o serviço pinfy vivo (instalação anterior, outra aba, POST direto): recusa ANTES de
  // qualquer escrita. Só o que ESTA rodada criou pode ser desfeito: o desfazer só remove o serviço se aqui (ou
  // nos sinais do passo 5, sem guardado) ficou provado que ele não existia.
  let servicoAusenteConferido = false;
  if (guardadoAntes) {
    const vivo = await deps.portainer.servicoVivo().catch((): "nao_verificado" => "nao_verificado");
    if (vivo === true) return recusa("servico_ja_existe");
    servicoAusenteConferido = vivo === false;
  }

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
    servicoAusenteConferido = true; // sinais.servico === false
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

  // 6b. o arquivo da stack é lido e o patch calculado ANTES de qualquer escrita: arquivo ilegível ou sem
  // as âncoras esperadas recusa sem deixar nada para trás (o arquivo só é gravado depois dos segredos).
  const versaoSegredos = String(Math.floor(deps.agora() / 1000));
  const chaveDaInstalacao = chave;
  const ctxPinfy: PinfyContext = {
    imageRepo: release.imageRepo,
    imageTag: release.imageTag,
    machineId: maquina.machineId,
    fingerprint: maquina.fingerprint,
    chave: chaveDaInstalacao,
    versaoSegredos,
  };
  let arquivoAtual: string;
  let arquivoNovo: string;
  try {
    const lido = await deps.arquivo.ler();
    arquivoAtual = lido.compose;
    arquivoNovo = aplicarPatchTracker(aplicarPinfyNoArquivo(lido.compose, ctxPinfy), lido.imagemApp, lido.imagemUpdater).compose;
  } catch {
    return recusa("falha_arquivo");
  }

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

  const specs = segredosDockerDoPinfy(ctxPinfy, valores);
  try {
    await deps.portainer.criarSegredos(specs);
  } catch {
    await deps.portainer.removerSegredos(specs.map((s) => s.name)).catch(() => {});
    return recusa("falha_segredos");
  }

  const nomes = specs.map((s) => s.name);
  const desfazerSegredos = () => deps.portainer.removerSegredos(nomes).catch(() => {});
  const desfazerArquivo = async () => {
    if (arquivoNovo !== arquivoAtual) await deps.arquivo.gravar(arquivoNovo, arquivoAtual).catch(() => {});
  };

  // 9. o arquivo da stack ANTES do serviço: um "Update the stack" no meio nunca remove o pinfy.
  try {
    if (arquivoNovo !== arquivoAtual) await deps.arquivo.gravar(arquivoAtual, arquivoNovo);
  } catch {
    await desfazerSegredos();
    return recusa("falha_arquivo");
  }

  // 10. o serviço pinfy, com o registro próprio. Falha desfaz o que os passos criaram; o guardado fica.
  try {
    await deps.portainer.criarServico({ imagem, registryId, machineId: maquina.machineId, segredos: specs, redeId, aliases: PINFY_ALIASES_REDE });
  } catch {
    // 409 (nome em uso) ou qualquer falha: só remove o serviço se a conferência prévia provou que ele não existia.
    if (servicoAusenteConferido) await deps.portainer.removerServico().catch(() => {});
    await desfazerArquivo();
    await desfazerSegredos();
    return recusa("falha_servico");
  }

  // 11. o app e o updater vivos passam a conhecer o plugin (envs e segredos do app; cinco envs do updater).
  try {
    await deps.portainer.ligarApp(specs);
    await deps.portainer.ligarUpdater(ctxPinfy);
  } catch {
    await deps.portainer.desligarUpdater().catch(() => {});
    await deps.portainer.desligarApp().catch(() => {});
    // aqui o serviço é desta rodada (criarServico acabou de dar certo)
    await deps.portainer.removerServico().catch(() => {});
    await desfazerArquivo();
    await desfazerSegredos();
    return recusa("falha_integracao");
  }
  deps.auditar("ok", { imagem, reinstalacao });
  return { ok: true, imagem, reinstalacao };
}

export type ResultadoDesinstalacao = { ok: true } | { ok: false; motivo: "falha_desinstalar"; detalhe: string };

/**
 * Desinstalar: a ordem inversa da instalação, idempotente (cada passo aceita "já feito").
 * NUNCA toca: `stack_secrets` e `stack_machine_ids` do Pinfy, schema e papel `pinfy` no banco do Tracker,
 * volumes. Só sai o que a instalação pôs: envs/segredos do updater e do app, o serviço, o bloco no arquivo
 * da stack e os segredos DOCKER.
 */
export async function desinstalarPinfy(deps: PinfyDeps): Promise<ResultadoDesinstalacao> {
  const passos: [string, () => Promise<void>][] = [
    ["updater", () => deps.portainer.desligarUpdater()],
    ["app", () => deps.portainer.desligarApp()],
    ["servico", () => deps.portainer.removerServico()],
    [
      "arquivo",
      async () => {
        const lido = await deps.arquivo.ler();
        const novo = removerPinfyDoArquivo(lido.compose);
        if (novo !== lido.compose) await deps.arquivo.gravar(lido.compose, novo);
      },
    ],
    ["segredos", () => deps.portainer.removerSegredosDoPinfy()],
  ];
  for (const [nome, passo] of passos) {
    try {
      await passo();
    } catch {
      deps.auditar("falha", { acao: "desinstalar", passo: nome });
      return { ok: false, motivo: "falha_desinstalar", detalhe: nome };
    }
  }
  deps.auditar("ok", { acao: "desinstalar" });
  return { ok: true };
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

  // Reenvia o Spec inteiro do serviço vivo, com a troca de `f`; só atualiza se algo mudou (idempotente).
  const trocarSpec = async (nome: string, f: (spec: DockerServiceFull["Spec"]) => DockerServiceFull["Spec"]): Promise<void> => {
    const svc = await getServiceExact(token, endpointId, nome);
    if (!svc) throw new Error(`serviço ${nome} ausente`);
    const novo = f(svc.Spec);
    if (JSON.stringify(novo) === JSON.stringify(svc.Spec)) return;
    await updateService(token, endpointId, svc.ID, svc.Version.Index, novo as unknown as ServiceSpec);
  };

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
    arquivo: {
      ler: async () => {
        const [app, upd] = await Promise.all([
          getServiceExact(token, endpointId, SERVICO_APP_TRACKER),
          getServiceExact(token, endpointId, SERVICO_UPDATER_TRACKER),
        ]);
        const imagemApp = app?.Spec.TaskTemplate?.ContainerSpec?.Image ?? "";
        const imagemUpdater = upd?.Spec.TaskTemplate?.ContainerSpec?.Image ?? "";
        if (!ehImgTracker(imagemApp) || !ehImgTracker(imagemUpdater)) throw new Error("imagens do Tracker ilegíveis");
        const stack = (await listStacks(token)).find((st) => st.Name === STACK_TRACKER);
        if (!stack) throw new Error("stack encha_tracker fora do Portainer");
        return { compose: await getStackFile(token, stack.Id), imagemApp, imagemUpdater };
      },
      // Compare-and-swap no disco, sob o MESMO lease da sincronização do Ciclo 101 (nunca corre com ela).
      gravar: async (esperado, novo) => {
        const stack = (await listStacks(token)).find((st) => st.Name === STACK_TRACKER);
        if (!stack) throw new Error("stack encha_tracker fora do Portainer");
        const dono = `pinfy-${process.pid}-${randomBytes(4).toString("hex")}`;
        if (tentarLeaseDetalhado(STACK_TRACKER, dono, 10 * 60_000) !== "tomado") throw new Error("lease ocupado");
        try {
          await gravarComposeEmDisco(token, endpointId, stack, esperado, novo, () => getStackFile(token, stack.Id));
        } finally {
          liberarLease(STACK_TRACKER, dono);
        }
      },
    },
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
      redeInterna: async () => {
        const [rede, app] = await Promise.all([
          getSwarmNetworkByName(token, endpointId, PINFY_REDE_INTERNA),
          getServiceExact(token, endpointId, SERVICO_APP_TRACKER),
        ]);
        if (!rede || !app) return null;
        const doApp = app.Spec.TaskTemplate?.Networks ?? [];
        return doApp.some((n) => n.Target === rede.Id) ? rede.Id : null;
      },
      servicoVivo: async () => {
        try {
          return (await getServiceExact(token, endpointId, PINFY_SERVICO_SWARM)) !== null;
        } catch {
          return "nao_verificado";
        }
      },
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
      criarServico: async ({ imagem, registryId, machineId, redeId, aliases }) => {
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
            // Só a rede interna, pelo ID conferido contra o app vivo; os aliases fazem o DNS do Swarm resolver
            // o hostname fixo (http://pinfy-app:3000), igual ao render do arquivo da stack.
            Networks: [{ Target: redeId, Aliases: [...aliases] }],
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
      ligarApp: async () => {
        const criados: SegredoCriado[] = [...ids.entries()].map(([base, v]) => ({ base, id: v.id, nome: v.nome }));
        await trocarSpec(SERVICO_APP_TRACKER, (spec) => specAppComPinfy(spec, criados));
      },
      desligarApp: () => trocarSpec(SERVICO_APP_TRACKER, specAppSemPinfy),
      ligarUpdater: (p) => trocarSpec(SERVICO_UPDATER_TRACKER, (spec) => specUpdaterComPinfy(spec, p)),
      desligarUpdater: () => trocarSpec(SERVICO_UPDATER_TRACKER, specUpdaterSemPinfy),
      removerSegredosDoPinfy: async () => {
        const todos = await listDockerSecrets(token, endpointId, [`${LABEL_SEGREDO_STACK}=${STACK_TRACKER_SWARM}`]);
        for (const s of todos) {
          const base = s.Spec.Labels?.[LABEL_SEGREDO_BASE];
          if (base && (BASES_SEGREDOS_PINFY as readonly string[]).includes(base)) await removeDockerSecret(token, endpointId, s.ID);
        }
      },
    },
    auditar: (evento, meta) =>
      logAudit({
        user,
        ip,
        action: meta.acao === "desinstalar" ? (evento === "ok" ? "stack.remove" : "stack.remove.fail") : evento === "ok" ? "stack.install" : "stack.install.fail",
        target: PINFY_STACK_CHAVE,
        result: evento === "ok" ? "ok" : "error",
        meta, // nunca valor de segredo
      }),
  };
}
