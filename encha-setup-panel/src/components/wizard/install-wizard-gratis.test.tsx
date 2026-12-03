// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { InstallWizard } from "./install-wizard";
import { installWizardText } from "./install-wizard.i18n";

// vendas S2 — EnchaT Grátis sem pareamento: ao abrir, o wizard pergunta
// /api/stacks/<id>/licenca. "gratis_automatico" = nenhum card de pareamento
// (nenhum pair/start ao Console) e Instalar liberado; qualquer outra resposta
// (ou falha) = o pareamento de sempre. Enquanto pergunta, Instalar espera.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const STACK = {
  id: "enchat",
  name: "EnchaT Grátis",
  description: "t",
  fields: [{ name: "chave_licenca", label: "Chave", kind: "password", optional: true, group: "Licença" }],
  pairing: { targetField: "chave_licenca", sessionField: "licenca_pareamento_id" },
};

function stub(modo: () => Promise<Response>) {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(String(url));
      if (String(url) === "/api/stacks/enchat/licenca") return modo();
      if (String(url).endsWith("pair/start")) {
        return new Response(
          JSON.stringify({ status: "aberto", pairingId: "a".repeat(32), codigo: "ENCHAT-CCCCCC", codigoExibicao: "ENCHAT-CCCCCC", expiraEm: Math.floor(Date.now() / 1000) + 900 }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ status: "aguardando" }), { status: 200 });
    })
  );
  return urls;
}

function abrir() {
  render(<InstallWizard stack={STACK} open onClose={() => {}} csrfToken="csrf" swarmCtx={{ networkName: "rede", serverName: "vps", email: "" }} />);
}

describe("InstallWizard — Grátis automático (vendas S2)", () => {
  it("modo gratis_automatico: sem pareamento, sem pair/start, aviso da licença automática e Instalar liberado", async () => {
    const urls = stub(async () => new Response(JSON.stringify({ modo: "gratis_automatico" }), { status: 200 }));
    abrir();
    await screen.findByText(installWizardText.pt.licencaGratisAutomatica);
    expect(screen.getByRole("button", { name: installWizardText.pt.instalar })).toBeEnabled();
    expect(screen.queryByText(installWizardText.pt.concluaLicencaParaInstalar)).not.toBeInTheDocument();
    expect(urls.some((u) => u.includes("/api/license/pair/"))).toBe(false);
  });

  it("enquanto verifica: Instalar bloqueado e nenhum pareamento iniciado", async () => {
    let soltar: (r: Response) => void = () => {};
    const urls = stub(() => new Promise<Response>((r) => (soltar = r)));
    abrir();
    expect(await screen.findByText(installWizardText.pt.verificandoLicenca)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: installWizardText.pt.instalar })).toBeDisabled();
    expect(urls.some((u) => u.includes("/api/license/pair/"))).toBe(false);
    soltar(new Response(JSON.stringify({ modo: "gratis_automatico" }), { status: 200 }));
    await waitFor(() => expect(screen.getByRole("button", { name: installWizardText.pt.instalar })).toBeEnabled());
  });

  it("modo pareamento: o card de pareamento de sempre", async () => {
    const urls = stub(async () => new Response(JSON.stringify({ modo: "pareamento" }), { status: 200 }));
    abrir();
    await screen.findByText("ENCHAT-CCCCCC");
    expect(urls.some((u) => u.endsWith("/api/license/pair/start"))).toBe(true);
    expect(screen.queryByText(installWizardText.pt.licencaGratisAutomatica)).not.toBeInTheDocument();
  });

  it("falha na verificação (HTTP 500 ou rede): cai no pareamento, nunca trava", async () => {
    stub(async () => new Response("x", { status: 500 }));
    abrir();
    await screen.findByText("ENCHAT-CCCCCC");
    cleanup();
    stub(async () => {
      throw new TypeError("rede");
    });
    abrir();
    await screen.findByText("ENCHAT-CCCCCC");
  });

  it("os textos novos existem nos três idiomas e são diferentes", () => {
    for (const chave of ["verificandoLicenca", "licencaGratisAutomatica"] as const) {
      const textos = (["pt", "en", "es"] as const).map((l) => installWizardText[l][chave]);
      expect(new Set(textos).size).toBe(3);
    }
  });
});
