import { describe, expect, it, vi } from "vitest";
import { fingerprintEnchat } from "./enchat-fingerprint";
import { enchaTracker } from "./stacks/encha-tracker";
import { aplicarPatchTracker } from "./sincronizar-stack";
import { appEntendePinfy, desinstalarPinfy, disponibilidadePinfy, instalarPinfy, type Guardado, type PinfyDeps, type SinaisDeDado } from "./pinfy-instalacao";
import { versaoEntendePinfy } from "./stacks/encha-tracker-pinfy";
import {
  BASES_SEGREDOS_PINFY,
  PINFY_HOSTNAME,
  PINFY_REGISTRY_NOME,
  PINFY_REGISTRY_URL,
  PINFY_STACK_CHAVE,
  PINFY_VERSAO_MINIMA_APP,
} from "./stacks/encha-tracker-pinfy";

// O que cada falso conta (a rodada inteira): chamadas por operação, na ordem.
type Mundo = {
  chamadas: string[];
  maquinaGravada: { machineId: string; fingerprint: string } | null;
  guardado: Guardado | null;
  segredosCriados: string[];
  servicoCriado: boolean;
  registroUsado: { nome: string; url: string } | null;
  pulls: { imagem: string; registro: string }[];
  sementes: number;
  /** O arquivo da stack no Portainer (texto). */
  arquivo: string;
  app: { ligado: boolean };
  updater: { ligado: boolean };
  segredosDocker: string[];
  /** Argumentos do criarServico (a rede e os aliases). */
  servicoArgs: { redeId: string; aliases: readonly string[] } | null;
};

const VALUES = { dominio_tracker: "tracker.exemplo.com", email_ativacao: "c@exemplo.com", senha_admin: "SenhaForte#123" };
const SECRETS = { tracker_master_key: "mk-fake", postgres_password: "pg-fake", updater_token: "up-fake" };
const APP_VIVO = `ghcr.io/cheiodecoisa/encha-tracker:${PINFY_VERSAO_MINIMA_APP}`;
const UPD_VIVO = `ghcr.io/cheiodecoisa/tracker-updater:${PINFY_VERSAO_MINIMA_APP}`;
const ctxTracker = {
  networkName: "rede_traefik",
  serverName: "vps-teste",
  email: "operador@exemplo.com",
  release: { version: PINFY_VERSAO_MINIMA_APP, imageRepo: "ghcr.io/cheiodecoisa/encha-tracker", imageTag: PINFY_VERSAO_MINIMA_APP, obrigatoria: false },
  machineId: "aaaabbbbccccddddaaaabbbbccccdddd",
  fingerprint: "58132042721689d3e6fb25654444e5b7",
  versaoSegredos: "1758900000",
};
const renderDesligado = () => enchaTracker.generateYaml(VALUES, SECRETS, ctxTracker);
/** O render do plugin ligado com as imagens vivas: a verdade contra a qual o arquivo gravado é comparado. */
const renderLigado = (m: Mundo, imageTag = "2.0.1") =>
  enchaTracker.generateYaml(VALUES, SECRETS, {
    ...ctxTracker,
    pinfy: { imageRepo: "ghcr.io/c4rl31r4/zap-api", imageTag, machineId: m.maquinaGravada!.machineId, fingerprint: m.maquinaGravada!.fingerprint, chave: CHAVE, versaoSegredos: "1758900000" },
  });

const CHAVE = "CHAVE-PINFY-DE-TESTE";
const APP_NOVO = `ghcr.io/cheiodecoisa/encha-tracker:${PINFY_VERSAO_MINIMA_APP}`;
const SEM_SINAIS: SinaisDeDado = { servico: false, segredo: false, arquivo: false, envs: false };

function montar(over: Partial<{ app: string | null; valida: boolean; reason: string; release: "ok" | "nula" | "erro"; checkErro: boolean; rede: "ok" | "ausente" | "erro"; arquivoIlegivel: boolean; arquivoErro: boolean; integracaoErro: boolean; legacy: boolean; sinais: SinaisDeDado; pullErro: boolean; segredosErro: boolean; servicoErro: boolean; servicoVivoErro: boolean; chaveDoPareamento: string | null }> = {}, mundo?: Mundo) {
  const m: Mundo = mundo ?? { chamadas: [], maquinaGravada: null, guardado: null, segredosCriados: [], servicoCriado: false, registroUsado: null, pulls: [], sementes: 0, arquivo: renderDesligado(), app: { ligado: false }, updater: { ligado: false }, segredosDocker: [], servicoArgs: null };
  const o = { app: APP_NOVO, valida: true, reason: "ok", release: "ok", checkErro: false, rede: "ok", arquivoIlegivel: false, arquivoErro: false, integracaoErro: false, legacy: false, sinais: SEM_SINAIS, pullErro: false, segredosErro: false, servicoErro: false, servicoVivoErro: false, chaveDoPareamento: CHAVE, ...over } as const;
  const reg = (c: string) => m.chamadas.push(c);
  const deps: PinfyDeps = {
    agora: () => 1_758_900_000_000,
    gerarSegredo: (b) => {
      reg("segredo.gerar");
      m.sementes += 1;
      return `segredo-${m.sementes}-${b}`;
    },
    app: { imagem: async () => (reg("app.imagem"), o.app) },
    maquina: {
      obterOuCriar: (stack, host) => {
        expect(stack).toBe(PINFY_STACK_CHAVE);
        expect(host).toBe(PINFY_HOSTNAME);
        if (o.legacy) return (reg("maquina.obter"), { machineId: "", fingerprint: fingerprintEnchat("", host), legacy: true });
        if (!m.maquinaGravada) {
          const machineId = `machine-id-${m.chamadas.length}`;
          m.maquinaGravada = { machineId, fingerprint: fingerprintEnchat(machineId, host) };
          reg("maquina.cunhar");
        } else reg("maquina.obter");
        return { ...m.maquinaGravada, legacy: false };
      },
      novo: () => (reg("maquina.novo"), `machine-id-novo-${m.chamadas.length}`),
    },
    guardado: {
      ler: () => (reg("guardado.ler"), m.guardado),
      gravar: (g) => (reg("guardado.gravar"), (m.guardado = g), undefined),
    },
    arquivo: {
      ler: async () => {
        reg("arquivo.ler");
        if (o.arquivoIlegivel) throw new Error("stack externa");
        return { compose: m.arquivo, imagemApp: APP_VIVO, imagemUpdater: UPD_VIVO };
      },
      gravar: async (esperado, novo) => {
        reg("arquivo.gravar");
        if (o.arquivoErro) throw new Error("divergiu");
        if (m.arquivo !== esperado) throw new Error("divergiu");
        m.arquivo = novo;
      },
    },
    pareamento: { chave: () => (reg("pareamento.chave"), o.chaveDoPareamento) },
    console: {
      check: async () => {
        reg("console.check");
        if (o.checkErro) throw new Error("rede");
        return { valida: o.valida, reason: o.reason };
      },
      release: async () => {
        reg("console.release");
        if (o.release === "erro") throw new Error("5xx");
        return o.release === "nula" ? null : { version: "2.0.1", imageRepo: "ghcr.io/c4rl31r4/zap-api", imageTag: "2.0.1" };
      },
      credencial: async () => (reg("console.credencial"), { username: "pinfy-user", token: "token-secreto-do-pinfy" }),
    },
    portainer: {
      redeInterna: async () => {
        reg("rede.conferir");
        if (o.rede === "erro") throw new Error("inspeção falhou");
        return o.rede === "ok" ? "id-da-rede-interna" : null;
      },
      sinaisDeDado: async () => (reg("portainer.sinais"), o.sinais),
      servicoVivo: async () => (reg("servico.vivo"), o.servicoVivoErro ? "nao_verificado" : m.servicoCriado),
      garantirRegistro: async () => {
        reg("registro.garantir");
        m.registroUsado = { nome: PINFY_REGISTRY_NOME, url: PINFY_REGISTRY_URL };
        return 7;
      },
      pull: async (imagem) => {
        reg("pull");
        if (o.pullErro) throw new Error("denied");
        m.pulls.push({ imagem, registro: m.registroUsado?.nome ?? "?" });
      },
      criarSegredos: async (specs) => {
        reg("segredos.criar");
        if (o.segredosErro) throw new Error("409");
        m.segredosCriados.push(...specs.map((s) => s.name));
        m.segredosDocker = specs.map((s) => s.name);
      },
      removerSegredos: async () => (reg("segredos.remover"), (m.segredosCriados = []), (m.segredosDocker = []), undefined),
      criarServico: async (a) => {
        reg("servico.criar");
        m.servicoArgs = { redeId: a.redeId, aliases: a.aliases };
        if (o.servicoErro) throw new Error("falhou");
        if (m.servicoCriado) throw new Error("409 nome em uso"); // como o createService real: nunca sobrescreve
        m.servicoCriado = true;
      },
      removerServico: async () => (reg("servico.remover"), (m.servicoCriado = false), undefined),
      ligarApp: async () => {
        reg("app.ligar");
        if (o.integracaoErro) throw new Error("update recusado");
        m.app.ligado = true;
      },
      desligarApp: async () => (reg("app.desligar"), (m.app.ligado = false), undefined),
      ligarUpdater: async () => (reg("updater.ligar"), (m.updater.ligado = true), undefined),
      desligarUpdater: async () => (reg("updater.desligar"), (m.updater.ligado = false), undefined),
      removerSegredosDoPinfy: async () => (reg("segredos.remover"), (m.segredosDocker = []), (m.segredosCriados = []), undefined),
    },
    auditar: () => reg("auditar"),
  };
  return { deps, m };
}

const ESCRITAS = ["guardado.gravar", "registro.garantir", "pull", "segredos.criar", "servico.criar", "segredo.gerar", "arquivo.gravar", "app.ligar", "updater.ligar"];
const semEscrita = (m: Mundo) => m.chamadas.filter((c) => ESCRITAS.includes(c));

describe("instalarPinfy — licença", () => {
  it("sem licença não escreve nada", async () => {
    for (const reason of ["not_found", "revoked", "expired", "nao_ativada", "fingerprint_mismatch"]) {
      const { deps, m } = montar({ valida: false, reason });
      const r = await instalarPinfy(deps);
      expect(r).toEqual({ ok: false, motivo: "licenca_invalida", detalhe: reason });
      expect(semEscrita(m)).toEqual([]);
      expect(m.segredosCriados).toEqual([]);
      expect(m.servicoCriado).toBe(false);
      expect(m.guardado).toBeNull();
    }
  });

  it("rede ou 5xx do Console na conferência recusa antes de escrever", async () => {
    const { deps, m } = montar({ checkErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "console_indisponivel" });
    expect(semEscrita(m)).toEqual([]);
  });

  it("sem chave guardada nem pareamento confirmado recusa", async () => {
    const { deps, m } = montar({ chaveDoPareamento: null });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "sem_chave" });
    expect(m.chamadas).not.toContain("console.check");
  });
});

describe("instalarPinfy — versão mínima e machine id", () => {
  it("app antigo recusa", async () => {
    for (const app of ["ghcr.io/cheiodecoisa/encha-tracker:1.4.9", "ghcr.io/cheiodecoisa/encha-tracker@sha256:" + "a".repeat(64), "ghcr.io/cheiodecoisa/encha-tracker:beta-0123456789ab", null]) {
      const { deps, m } = montar({ app });
      expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "app_antigo" });
      expect(m.chamadas).not.toContain("maquina.cunhar");
      expect(semEscrita(m)).toEqual([]);
    }
    expect(appEntendePinfy(APP_NOVO)).toBe(true);
    expect(appEntendePinfy("ghcr.io/x/encha-tracker:100.0.0")).toBe(true);
  });

  it("legacy recusa: nunca segue com machine id vazio", async () => {
    const { deps, m } = montar({ legacy: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "machine_id_legado" });
    expect(semEscrita(m)).toEqual([]);
    expect(m.chamadas).not.toContain("console.check");
  });

  it("reinstalar reusa machine id e segredos", async () => {
    const primeira = montar();
    expect(await instalarPinfy(primeira.deps)).toMatchObject({ ok: true, reinstalacao: false });
    const id = primeira.m.maquinaGravada;
    const guardado = primeira.m.guardado;
    expect(id).not.toBeNull();
    expect(guardado).not.toBeNull();
    expect(primeira.m.sementes).toBe(4);

    // Segunda rodada no MESMO mundo (o serviço foi desinstalado; o guardado e o machine id ficam).
    primeira.m.chamadas.length = 0;
    primeira.m.segredosCriados = [];
    primeira.m.servicoCriado = false;
    const segunda = montar({}, primeira.m);
    const r = await instalarPinfy(segunda.deps);
    expect(r).toMatchObject({ ok: true, reinstalacao: true });
    expect(segunda.m.maquinaGravada).toEqual(id);
    expect(segunda.m.guardado).toEqual(guardado);
    expect(segunda.m.chamadas).not.toContain("maquina.novo");
    expect(segunda.m.chamadas).not.toContain("maquina.cunhar");
    expect(segunda.m.chamadas).not.toContain("segredo.gerar");
    expect(segunda.m.chamadas).not.toContain("guardado.gravar");
    expect(segunda.m.sementes).toBe(4);
    // Os segredos Docker são recriados do guardado.
    expect(segunda.m.segredosCriados).toHaveLength(BASES_SEGREDOS_PINFY.length);
  });
});

describe("instalarPinfy — dado existente sem guardado", () => {
  it("qualquer sinal (ou 'não consegui verificar') recusa sem escrever", async () => {
    for (const k of ["servico", "segredo", "arquivo", "envs"] as const) {
      for (const valor of [true, "nao_verificado"] as const) {
        const { deps, m } = montar({ sinais: { ...SEM_SINAIS, [k]: valor } });
        expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "dado_existente_sem_guardado" });
        expect(semEscrita(m)).toEqual([]);
      }
    }
  });

  it("com guardado, os sinais nem são consultados", async () => {
    const primeira = montar();
    await instalarPinfy(primeira.deps);
    primeira.m.chamadas.length = 0;
    primeira.m.servicoCriado = false; // serviço removido (desinstalar): o guardado fica
    const segunda = montar({ sinais: { ...SEM_SINAIS, servico: true } }, primeira.m);
    expect(await instalarPinfy(segunda.deps)).toMatchObject({ ok: true });
    expect(segunda.m.chamadas).not.toContain("portainer.sinais");
  });
});

describe("instalarPinfy — release, registro e pull", () => {
  it("latest_version: null (sem release) recusa sem escrever", async () => {
    const { deps, m } = montar({ release: "nula" });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "sem_release" });
    expect(semEscrita(m)).toEqual([]);
  });

  it("registro próprio do Pinfy no pull, com a imagem de tag fixada (nunca latest)", async () => {
    const { deps, m } = montar();
    expect(await instalarPinfy(deps)).toMatchObject({ ok: true, imagem: "ghcr.io/c4rl31r4/zap-api:2.0.1" });
    expect(m.registroUsado).toEqual({ nome: "GHCR Encha Pinfy", url: "ghcr.io/c4rl31r4" });
    expect(m.pulls).toEqual([{ imagem: "ghcr.io/c4rl31r4/zap-api:2.0.1", registro: "GHCR Encha Pinfy" }]);
    expect(m.pulls[0].imagem).not.toMatch(/latest/);
  });

  it("ordem: licença e release antes de qualquer escrita; serviço por último", async () => {
    const { deps, m } = montar();
    await instalarPinfy(deps);
    const c = m.chamadas;
    const pos = (x: string) => c.indexOf(x);
    expect(pos("console.check")).toBeLessThan(pos("registro.garantir"));
    expect(pos("console.release")).toBeLessThan(pos("registro.garantir"));
    expect(pos("pull")).toBeLessThan(pos("segredos.criar"));
    expect(pos("guardado.gravar")).toBeGreaterThan(pos("maquina.cunhar"));
    expect(pos("segredos.criar")).toBeLessThan(pos("servico.criar"));
    expect(c).not.toContain("maquina.novo");
  });
});

describe("instalarPinfy — falha no meio desfaz o que o passo criou", () => {
  it("falha do pull não deixa segredo nem serviço", async () => {
    const { deps, m } = montar({ pullErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_pull" });
    expect(m.segredosCriados).toEqual([]);
    expect(m.servicoCriado).toBe(false);
    expect(m.guardado).toBeNull();
  });

  it("falha dos segredos remove o que subiu e deixa o guardado", async () => {
    const { deps, m } = montar({ segredosErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_segredos" });
    expect(m.chamadas).toContain("segredos.remover");
    expect(m.servicoCriado).toBe(false);
    expect(m.guardado).not.toBeNull();
  });

  it("falha do serviço remove serviço e segredos e deixa o guardado para reinstalar", async () => {
    const { deps, m } = montar({ servicoErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_servico" });
    expect(m.segredosCriados).toEqual([]);
    expect(m.servicoCriado).toBe(false);
    expect(m.guardado).not.toBeNull();
    expect(m.chamadas.filter((c) => c === "servico.remover")).toHaveLength(1);
  });

  it("serviço pinfy vivo com guardado: recusa antes de escrever e o serviço alheio segue vivo", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    expect(a.m.servicoCriado).toBe(true);
    const guardadoAntes = a.m.guardado;
    const arquivoAntes = a.m.arquivo;
    a.m.chamadas.length = 0;
    const b = montar({}, a.m);
    expect(await instalarPinfy(b.deps)).toEqual({ ok: false, motivo: "servico_ja_existe" });
    expect(semEscrita(b.m)).toEqual([]);
    expect(b.m.chamadas).not.toContain("servico.remover");
    expect(b.m.chamadas).not.toContain("segredos.remover");
    expect(b.m.servicoCriado).toBe(true);
    expect(b.m.guardado).toBe(guardadoAntes);
    expect(b.m.arquivo).toBe(arquivoAntes);
  });

  it("409 do createService (corrida) não remove o serviço alheio: serviço não verificado antes -> desfaz sem remover", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    a.m.chamadas.length = 0;
    const b = montar({ servicoVivoErro: true }, a.m);
    expect(await instalarPinfy(b.deps)).toEqual({ ok: false, motivo: "falha_servico" });
    expect(b.m.chamadas).toContain("servico.criar");
    expect(b.m.chamadas).not.toContain("servico.remover");
    expect(b.m.servicoCriado).toBe(true);
    expect(b.m.arquivo).toBe(a.m.arquivo);
  });

  it("falha do createService com a ausência conferida desfaz o que a rodada criou (remove o serviço)", async () => {
    const { deps, m } = montar({ servicoErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_servico" });
    expect(m.chamadas).toContain("servico.remover");
  });

  it("instalar duas vezes seguidas não duplica o guardado nem gera segredo novo", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    const antes = a.m.guardado;
    a.m.segredosCriados = [];
    const b = montar({}, a.m);
    await instalarPinfy(b.deps);
    expect(b.m.guardado).toBe(antes);
    expect(b.m.sementes).toBe(4);
  });
});

describe("instalarPinfy — arquivo da stack, app e updater (F4.3)", () => {
  it("Update the stack não remove o pinfy: o arquivo gravado é o render do plugin ligado", async () => {
    const { deps, m } = montar();
    expect(await instalarPinfy(deps)).toMatchObject({ ok: true });
    expect(m.arquivo).toBe(renderLigado(m));
    expect(m.arquivo).toContain("\n  pinfy:\n");
    expect(m.app.ligado && m.updater.ligado).toBe(true);
    // a mesma instalação sobre o arquivo já com o pinfy não muda mais nada (idempotente).
    const depois = montar({}, m);
    await instalarPinfy(depois.deps);
    expect(depois.m.arquivo).toBe(renderLigado(m));
  });

  it("o arquivo é gravado ANTES do serviço, e o app e o updater depois dele", async () => {
    const { deps, m } = montar();
    await instalarPinfy(deps);
    const pos = (x: string) => m.chamadas.indexOf(x);
    expect(pos("segredos.criar")).toBeLessThan(pos("arquivo.gravar"));
    expect(pos("arquivo.gravar")).toBeLessThan(pos("servico.criar"));
    expect(pos("servico.criar")).toBeLessThan(pos("app.ligar"));
    expect(pos("app.ligar")).toBeLessThan(pos("updater.ligar"));
  });

  it("arquivo ilegível ou sem âncoras recusa antes de escrever qualquer coisa", async () => {
    for (const over of [{ arquivoIlegivel: true }, {}] as const) {
      const { deps, m } = montar(over);
      if (!("arquivoIlegivel" in over)) m.arquivo = "services:\n  outra:\n    image: x\n";
      expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_arquivo" });
      expect(m.chamadas).not.toContain("registro.garantir");
      expect(m.chamadas).not.toContain("segredos.criar");
      expect(m.chamadas).not.toContain("arquivo.gravar");
      expect(m.servicoCriado).toBe(false);
    }
  });

  it("gravação do arquivo recusada (CAS) desfaz os segredos e não cria o serviço", async () => {
    const { deps, m } = montar({ arquivoErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_arquivo" });
    expect(m.segredosDocker).toEqual([]);
    expect(m.servicoCriado).toBe(false);
    expect(m.guardado).not.toBeNull();
  });

  it("falha ao ligar o app desfaz tudo (envs, serviço, arquivo, segredos) e deixa o guardado", async () => {
    const { deps, m } = montar({ integracaoErro: true });
    expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "falha_integracao" });
    expect(m.servicoCriado).toBe(false);
    expect(m.segredosDocker).toEqual([]);
    expect(m.arquivo).toBe(renderDesligado());
    expect(m.app.ligado || m.updater.ligado).toBe(false);
    expect(m.guardado).not.toBeNull();
  });

  it("o arquivo gravado preserva as imagens VIVAS do app e do updater (nunca volta versão)", async () => {
    const { deps, m } = montar();
    m.arquivo = renderDesligado().replace(PINFY_VERSAO_MINIMA_APP, "1.0.0");
    await instalarPinfy(deps);
    expect(m.arquivo).toContain(`image: ${APP_VIVO}`);
    expect(m.arquivo).toContain(`image: ${UPD_VIVO}`);
    expect(m.arquivo).not.toContain(":1.0.0\n");
  });
});

describe("instalarPinfy — rede interna conferida (F4.4)", () => {
  it("rede interna fora do app recusa antes de escrever", async () => {
    for (const rede of ["ausente", "erro"] as const) {
      const { deps, m } = montar({ rede });
      expect(await instalarPinfy(deps)).toEqual({ ok: false, motivo: "rede_interna_ausente" });
      expect(semEscrita(m)).toEqual([]);
      expect(m.chamadas).not.toContain("maquina.cunhar");
      expect(m.chamadas).not.toContain("console.check");
      expect(m.servicoCriado).toBe(false);
      expect(m.guardado).toBeNull();
    }
  });

  it("o serviço é criado na rede conferida, com os aliases pinfy-app e pinfy", async () => {
    const { deps, m } = montar();
    await instalarPinfy(deps);
    expect(m.servicoArgs).toEqual({ redeId: "id-da-rede-interna", aliases: ["pinfy-app", "pinfy"] });
    expect(m.chamadas.indexOf("rede.conferir")).toBeLessThan(m.chamadas.indexOf("segredos.criar"));
  });
});

describe("desinstalarPinfy", () => {
  it("desinstalar preserva guardado, machine id e dado", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    const guardado = a.m.guardado;
    const maquina = a.m.maquinaGravada;
    a.m.chamadas.length = 0;
    const b = montar({}, a.m);
    expect(await desinstalarPinfy(b.deps)).toEqual({ ok: true });
    // o que a instalação pôs, saiu; o guardado, o machine id e o resto do arquivo ficam.
    expect(b.m.servicoCriado).toBe(false);
    expect(b.m.app.ligado || b.m.updater.ligado).toBe(false);
    expect(b.m.segredosDocker).toEqual([]);
    expect(b.m.arquivo).toBe(renderDesligado());
    expect(b.m.guardado).toBe(guardado);
    expect(b.m.maquinaGravada).toEqual(maquina);
    expect(b.m.chamadas).not.toContain("guardado.gravar");
    expect(b.m.chamadas).not.toContain("maquina.novo");
    expect(b.m.chamadas).not.toContain("maquina.cunhar");
  });

  it("desinstalar é idempotente e reinstalar relê o guardado", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    const b = montar({}, a.m);
    await desinstalarPinfy(b.deps);
    const c = montar({}, a.m);
    expect(await desinstalarPinfy(c.deps)).toEqual({ ok: true });
    expect(c.m.arquivo).toBe(renderDesligado());
    const d = montar({}, a.m);
    expect(await instalarPinfy(d.deps)).toMatchObject({ ok: true, reinstalacao: true });
    expect(d.m.arquivo).toBe(renderLigado(d.m));
  });

  it("sem o app de referência o arquivo voltado tem as mesmas imagens do app (aplicarPatchTracker não é chamado)", async () => {
    const a = montar();
    await instalarPinfy(a.deps);
    expect(aplicarPatchTracker(a.m.arquivo, APP_VIVO, UPD_VIVO).nadaAFazer).toBe(true);
  });
});

describe("instalarPinfy — nenhum segredo vaza", () => {
  it("a recusa e o resultado nunca carregam chave, token nem segredo gerado", async () => {
    const { deps, m } = montar();
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await instalarPinfy(deps);
    const texto = JSON.stringify(r) + JSON.stringify(log.mock.calls) + JSON.stringify(err.mock.calls);
    log.mockRestore();
    err.mockRestore();
    for (const segredo of [CHAVE, "token-secreto-do-pinfy", ...Object.values(m.guardado ?? {}).filter((v) => v !== CHAVE)]) {
      expect(texto).not.toContain(segredo);
    }
  });
});

describe("disponibilidade do plugin (o card só mostra o botão com ela)", () => {
  const novo = async () => APP_NOVO;
  it("Tracker que não entende o plugin: indisponível, sem nem consultar o Console", async () => {
    const releasePublicada = vi.fn(async () => true);
    for (const imagem of ["ghcr.io/cheiodecoisa/encha-tracker:1.4.9", null]) {
      expect(await disponibilidadePinfy({ app: { imagem: async () => imagem }, releasePublicada })).toEqual({ disponivel: false, motivo: "app_antigo" });
    }
    expect(await disponibilidadePinfy({ app: { imagem: async () => Promise.reject(new Error("portainer")) }, releasePublicada })).toEqual({ disponivel: false, motivo: "app_antigo" });
    expect(releasePublicada).not.toHaveBeenCalled();
  });
  it("sem release publicada no Console: indisponível", async () => {
    expect(await disponibilidadePinfy({ app: { imagem: novo }, releasePublicada: async () => false })).toEqual({ disponivel: false, motivo: "sem_release" });
  });
  it("Console fora do ar fecha: indisponível", async () => {
    expect(await disponibilidadePinfy({ app: { imagem: novo }, releasePublicada: async () => Promise.reject(new Error("rede")) })).toEqual({ disponivel: false, motivo: "console_indisponivel" });
  });
  it("Tracker que entende o plugin e release publicada: disponível", async () => {
    expect(await disponibilidadePinfy({ app: { imagem: novo }, releasePublicada: async () => true })).toEqual({ disponivel: true });
  });
});

describe("versão mínima do Tracker por linha de versão", () => {
  const porLinha = { "1.4": "1.4.5", "1.5": "1.5.91" };
  it("cada linha tem o seu mínimo: a beta antiga não passa pelo mínimo da estável", () => {
    expect(versaoEntendePinfy("1.4.5", porLinha, "1.6.0")).toBe(true);
    expect(versaoEntendePinfy("1.4.4", porLinha, "1.6.0")).toBe(false);
    expect(versaoEntendePinfy("1.5.90", porLinha, "1.6.0")).toBe(false); // maior que 1.4.5, mas é beta sem o plugin
    expect(versaoEntendePinfy("1.5.91", porLinha, "1.6.0")).toBe(true);
  });
  it("linha fora do mapa usa o mínimo geral; versão ilegível nunca passa", () => {
    expect(versaoEntendePinfy("1.6.0", porLinha, "1.6.0")).toBe(true);
    expect(versaoEntendePinfy("2.0.0", porLinha, "1.6.0")).toBe(true);
    expect(versaoEntendePinfy("1.3.9", porLinha, "1.6.0")).toBe(false);
    for (const ruim of ["", "latest", "v1.6.0", "1.6", "1.6.0-beta.1"]) expect(versaoEntendePinfy(ruim, porLinha, "1.6.0")).toBe(false);
  });
  it("como está publicado hoje, fechado: nenhum Tracker que existe passa", () => {
    for (const v of ["1.4.3", "1.5.89", "1.9.9", "98.9.9"]) expect(versaoEntendePinfy(v)).toBe(false);
  });
});

