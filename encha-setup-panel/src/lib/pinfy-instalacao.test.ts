import { describe, expect, it, vi } from "vitest";
import { fingerprintEnchat } from "./enchat-fingerprint";
import { appEntendePinfy, instalarPinfy, type Guardado, type PinfyDeps, type SinaisDeDado } from "./pinfy-instalacao";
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
};

const CHAVE = "CHAVE-PINFY-DE-TESTE";
const APP_NOVO = `ghcr.io/cheiodecoisa/encha-tracker:${PINFY_VERSAO_MINIMA_APP}`;
const SEM_SINAIS: SinaisDeDado = { servico: false, segredo: false, arquivo: false, envs: false };

function montar(over: Partial<{ app: string | null; valida: boolean; reason: string; release: "ok" | "nula" | "erro"; checkErro: boolean; legacy: boolean; sinais: SinaisDeDado; pullErro: boolean; segredosErro: boolean; servicoErro: boolean; chaveDoPareamento: string | null }> = {}, mundo?: Mundo) {
  const m: Mundo = mundo ?? { chamadas: [], maquinaGravada: null, guardado: null, segredosCriados: [], servicoCriado: false, registroUsado: null, pulls: [], sementes: 0 };
  const o = { app: APP_NOVO, valida: true, reason: "ok", release: "ok", checkErro: false, legacy: false, sinais: SEM_SINAIS, pullErro: false, segredosErro: false, servicoErro: false, chaveDoPareamento: CHAVE, ...over } as const;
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
      sinaisDeDado: async () => (reg("portainer.sinais"), o.sinais),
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
      },
      removerSegredos: async () => (reg("segredos.remover"), (m.segredosCriados = []), undefined),
      criarServico: async () => {
        reg("servico.criar");
        if (o.servicoErro) throw new Error("falhou");
        m.servicoCriado = true;
      },
      removerServico: async () => (reg("servico.remover"), (m.servicoCriado = false), undefined),
    },
    auditar: () => reg("auditar"),
  };
  return { deps, m };
}

const ESCRITAS = ["guardado.gravar", "registro.garantir", "pull", "segredos.criar", "servico.criar", "segredo.gerar"];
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
