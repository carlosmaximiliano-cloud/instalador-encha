import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  csrf: vi.fn(),
  origem: vi.fn(),
  locale: vi.fn(),
  discover: vi.fn(),
  getServiceExact: vi.fn(),
  instalar: vi.fn(),
  desinstalar: vi.fn(),
  deps: vi.fn(),
  guardado: vi.fn(),
  ativo: vi.fn(),
  disponibilidade: vi.fn(),
  pairStart: vi.fn(),
  machineId: vi.fn(),
}));

vi.mock("@/lib/auth/require-token", () => ({ requireSessionToken: m.auth }));
vi.mock("@/lib/csrf", () => ({ verifyCsrf: m.csrf, verifyOrigin: m.origem, getClientIp: () => "1.2.3.4" }));
vi.mock("@/lib/locale", () => ({ resolveLocale: m.locale }));
vi.mock("@/lib/portainer", () => ({ discoverContext: m.discover, getServiceExact: m.getServiceExact }));
vi.mock("@/lib/pairing-store", () => ({
  getOrCreateMachineId: m.machineId,
  pareamentoAtivo: m.ativo,
  criarPareamento: vi.fn(),
  confirmarPareamento: vi.fn(),
  consumirPareamento: vi.fn(),
  falharPareamento: vi.fn(),
}));
vi.mock("@/lib/license-pairing", () => ({ pairStart: m.pairStart, pairPoll: vi.fn(), PairingError: class extends Error {} }));
vi.mock("@/lib/pinfy-instalacao", () => ({
  criarDepsReais: m.deps,
  criarDepsDisponibilidade: vi.fn(() => ({})),
  disponibilidadePinfy: m.disponibilidade,
  instalarPinfy: m.instalar,
  desinstalarPinfy: m.desinstalar,
  lerGuardadoReal: m.guardado,
}));
vi.mock("@/lib/audit", () => ({ logAudit: vi.fn() }));
vi.mock("@/lib/security/rate-limit", () => ({ checkRateLimit: () => ({ allowed: true, resetMs: 0 }) }));

import { GET, POST } from "./route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const post = (corpo: unknown) =>
  new NextRequest("http://localhost/api/stacks/encha-tracker/pinfy", { method: "POST", body: JSON.stringify(corpo), headers: { "content-type": "application/json" } });

beforeEach(() => {
  vi.clearAllMocks();
  m.auth.mockResolvedValue({ session: { user: "admin" }, token: "jwt" });
  m.csrf.mockResolvedValue(true);
  m.origem.mockReturnValue(true);
  m.locale.mockResolvedValue("pt");
  m.discover.mockResolvedValue({ endpointId: 1 });
  m.getServiceExact.mockResolvedValue(null);
  m.guardado.mockReturnValue(null);
  m.ativo.mockReturnValue(null);
  m.deps.mockReturnValue({});
  m.disponibilidade.mockResolvedValue({ disponivel: true });
  m.machineId.mockReturnValue({ machineId: "mid", fingerprint: "fp", legacy: false });
  m.pairStart.mockResolvedValue({ sessionId: "s", codigo: "PINFY-1", expiraEm: "2099-01-01T00:00:00Z" });
});

describe("rota /api/stacks/[id]/pinfy", () => {
  it("sem sessão = 401, sem tocar em nada", async () => {
    m.auth.mockResolvedValue(null);
    expect((await GET(new NextRequest("http://localhost/x"), ctx("encha-tracker"))).status).toBe(401);
    expect((await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).status).toBe(401);
    expect(m.instalar).not.toHaveBeenCalled();
  });

  it("id diferente de encha-tracker = 404, em GET e POST", async () => {
    expect((await GET(new NextRequest("http://localhost/x"), ctx("enchat"))).status).toBe(404);
    expect((await POST(post({ acao: "instalar" }), ctx("enchat"))).status).toBe(404);
    expect(m.instalar).not.toHaveBeenCalled();
  });

  it("origem ou CSRF inválidos = 403 antes de qualquer coisa", async () => {
    m.origem.mockReturnValue(false);
    expect((await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).status).toBe(403);
    m.origem.mockReturnValue(true);
    m.csrf.mockResolvedValue(false);
    expect((await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).status).toBe(403);
    expect(m.instalar).not.toHaveBeenCalled();
  });

  it("recusa vira 409 com mensagem traduzida e sem segredo; en/es/pt, fora disso cai no pt", async () => {
    m.instalar.mockResolvedValue({ ok: false, motivo: "licenca_invalida", detalhe: "revoked" });
    const pt = await (await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).json();
    expect(pt.error).toBe("licenca_invalida");
    m.locale.mockResolvedValue("en");
    const en = await (await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).json();
    expect(en.message).toMatch(/license/i);
    m.locale.mockResolvedValue("fr");
    const fr = await (await POST(post({ acao: "instalar" }), ctx("encha-tracker"))).json();
    expect(fr.message).toBe(pt.message);
  });

  it("GET devolve só o estado: instalado e licença", async () => {
    m.getServiceExact.mockResolvedValue({ ID: "x" });
    m.guardado.mockReturnValue({ chave: "SEGREDO" });
    const j = await (await GET(new NextRequest("http://localhost/x"), ctx("encha-tracker"))).json();
    expect(j).toEqual({ instalado: true, licenca: "guardada", disponivel: true });
    expect(JSON.stringify(j)).not.toContain("SEGREDO");
    // instalado: o botão existe para desinstalar, sem consultar o Console
    expect(m.disponibilidade).not.toHaveBeenCalled();
  });

  it("GET sem o plugin disponível diz disponivel:false com o motivo (o card não mostra o botão)", async () => {
    for (const motivo of ["app_antigo", "sem_release", "console_indisponivel"] as const) {
      m.disponibilidade.mockResolvedValue({ disponivel: false, motivo });
      const j = await (await GET(new NextRequest("http://localhost/x"), ctx("encha-tracker"))).json();
      expect(j.instalado).toBe(false);
      expect(j.disponivel).toBe(false);
      expect(j.motivo).toBe(motivo);
    }
    m.disponibilidade.mockResolvedValue({ disponivel: true });
    const j = await (await GET(new NextRequest("http://localhost/x"), ctx("encha-tracker"))).json();
    expect(j.disponivel).toBe(true);
    expect(j.motivo).toBeUndefined();
  });

  it("parear sem o plugin disponível = 409 e nenhum pareamento aberto no Console nem machine id cunhado", async () => {
    for (const motivo of ["app_antigo", "sem_release", "console_indisponivel"] as const) {
      m.disponibilidade.mockResolvedValue({ disponivel: false, motivo });
      const r = await POST(post({ acao: "parear" }), ctx("encha-tracker"));
      expect(r.status).toBe(409);
      const j = await r.json();
      expect(j.error).toBe(motivo);
      expect(j.message.length).toBeGreaterThan(0);
    }
    expect(m.pairStart).not.toHaveBeenCalled();
    expect(m.machineId).not.toHaveBeenCalled();
  });

  it("parear com o plugin disponível abre o pareamento do produto pinfy", async () => {
    const r = await POST(post({ acao: "parear" }), ctx("encha-tracker"));
    expect(r.status).toBe(200);
    expect(m.pairStart).toHaveBeenCalledTimes(1);
    expect(m.pairStart.mock.calls[0][1]).toMatchObject({ produto: "pinfy" });
  });

  it("instalação concluída = 200 ok", async () => {
    m.instalar.mockResolvedValue({ ok: true, imagem: "x", reinstalacao: false });
    const r = await POST(post({ acao: "instalar" }), ctx("encha-tracker"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true, reinstalacao: false });
  });

  it("desinstalar: 200 ok; falha vira 409 traduzido; id errado = 404; nada de instalar no caminho", async () => {
    m.desinstalar.mockResolvedValue({ ok: true });
    const r = await POST(post({ acao: "desinstalar" }), ctx("encha-tracker"));
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    m.desinstalar.mockResolvedValue({ ok: false, motivo: "falha_desinstalar", detalhe: "arquivo" });
    const f = await POST(post({ acao: "desinstalar" }), ctx("encha-tracker"));
    expect(f.status).toBe(409);
    expect((await f.json()).error).toBe("falha_desinstalar");
    expect((await POST(post({ acao: "desinstalar" }), ctx("enchat"))).status).toBe(404);
    expect(m.instalar).not.toHaveBeenCalled();
  });
});
