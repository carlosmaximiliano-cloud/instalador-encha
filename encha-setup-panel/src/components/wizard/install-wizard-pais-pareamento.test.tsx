// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InstallWizard } from "./install-wizard";
import { installWizardText } from "./install-wizard.i18n";

// vendas S (VS-03, decisão do Carlos: "País antes do card"): no wizard, o
// campo País fica ANTES do card de pareamento; o pareamento só começa depois
// que há um país escolhido; trocar o país recomeça o pareamento (novo:true)
// com o país novo — nunca fica valendo a sessão aberta com o país antigo.

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Chamada = { url: string; body: Record<string, unknown> };

function stub() {
  const chamadas: Chamada[] = [];
  let n = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      chamadas.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
      if (String(url).endsWith("/licenca")) return new Response(JSON.stringify({ modo: "pareamento" }), { status: 200 });
      if (String(url).endsWith("pair/start")) {
        n += 1;
        const codigo = `ENCHAT-CODIGO${n}`;
        return new Response(
          JSON.stringify({ status: "aberto", pairingId: String(n).repeat(32), codigo, codigoExibicao: codigo, expiraEm: Math.floor(Date.now() / 1000) + 900 }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ status: "aguardando" }), { status: 200 });
    })
  );
  return chamadas;
}

function abrir(paisPadrao?: string) {
  render(
    <InstallWizard
      stack={{
        id: "enchat",
        name: "EnchaT Grátis",
        description: "t",
        fields: [
          { name: "chave_licenca", label: "Chave", kind: "text", optional: true, group: "Licença" },
          { name: "pais", label: "País", kind: "country", group: "Licença", regra: "pais", ...(paisPadrao ? { default: paisPadrao } : {}) },
        ],
        pairing: { targetField: "chave_licenca", sessionField: "licenca_pareamento_id" },
      }}
      open
      onClose={() => {}}
      csrfToken="csrf"
      swarmCtx={{ networkName: "rede", serverName: "vps", email: "" }}
    />
  );
}

const starts = (c: Chamada[]) => c.filter((x) => x.url.endsWith("/api/license/pair/start"));

describe("InstallWizard — País antes do pareamento (VS-03)", () => {
  it("o seletor de País vem antes do card de pareamento na tela", async () => {
    stub();
    abrir("BR");
    const codigo = await screen.findByText("ENCHAT-CODIGO1");
    const pais = screen.getByLabelText("País");
    expect(pais.compareDocumentPosition(codigo) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("sem país escolhido: nenhum pair/start, aviso para escolher o país; ao escolher, começa com ele", async () => {
    const chamadas = stub();
    abrir();
    expect(await screen.findByText(installWizardText.pt.escolhaPaisParaParear)).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(starts(chamadas)).toHaveLength(0);
    await userEvent.selectOptions(screen.getByLabelText("País"), "PT");
    await screen.findByText("ENCHAT-CODIGO1");
    expect(starts(chamadas)).toHaveLength(1);
    expect(starts(chamadas)[0].body.pais).toBe("PT");
    expect(starts(chamadas)[0].body.novo).toBeUndefined();
  });

  it("trocar o país recomeça o pareamento com novo:true e o país novo", async () => {
    const chamadas = stub();
    abrir("BR");
    await screen.findByText("ENCHAT-CODIGO1");
    expect(starts(chamadas)[0].body.pais).toBe("BR");
    await userEvent.selectOptions(screen.getByLabelText("País"), "AO");
    await screen.findByText("ENCHAT-CODIGO2");
    await waitFor(() => expect(starts(chamadas)).toHaveLength(2));
    expect(starts(chamadas)[1].body).toMatchObject({ pais: "AO", novo: true });
  });

  it("resposta atrasada do país antigo não sobrescreve o pareamento do país novo", async () => {
    let soltarPrimeiro: (r: Response) => void = () => {};
    let n = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).endsWith("/licenca")) return new Response(JSON.stringify({ modo: "pareamento" }), { status: 200 });
        if (String(url).endsWith("pair/start")) {
          n += 1;
          const codigo = `ENCHAT-CODIGO${n}`;
          const r = new Response(
            JSON.stringify({ status: "aberto", pairingId: String(n).repeat(32), codigo, codigoExibicao: codigo, expiraEm: Math.floor(Date.now() / 1000) + 900 }),
            { status: 200 }
          );
          if (n === 1) return new Promise<Response>((res) => (soltarPrimeiro = () => res(r)));
          return r;
        }
        return new Response(JSON.stringify({ status: "aguardando" }), { status: 200 });
      })
    );
    abrir("BR");
    await waitFor(() => expect(n).toBe(1));
    await userEvent.selectOptions(screen.getByLabelText("País"), "AO");
    await screen.findByText("ENCHAT-CODIGO2");
    soltarPrimeiro(new Response());
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText("ENCHAT-CODIGO1")).not.toBeInTheDocument();
    expect(screen.getByText("ENCHAT-CODIGO2")).toBeInTheDocument();
  });

  it("voltar para 'Escolha o país' desmonta o pareamento e não chama o Console", async () => {
    const chamadas = stub();
    abrir("BR");
    await screen.findByText("ENCHAT-CODIGO1");
    await userEvent.selectOptions(screen.getByLabelText("País"), "");
    expect(await screen.findByText(installWizardText.pt.escolhaPaisParaParear)).toBeInTheDocument();
    expect(screen.queryByText("ENCHAT-CODIGO1")).not.toBeInTheDocument();
    expect(starts(chamadas)).toHaveLength(1);
    expect(screen.getByRole("button", { name: installWizardText.pt.instalar })).toBeDisabled();
  });

  it("o aviso existe nos três idiomas e é diferente em cada um", () => {
    const textos = (["pt", "en", "es"] as const).map((l) => installWizardText[l].escolhaPaisParaParear);
    expect(textos.every((x) => typeof x === "string" && x.length > 0)).toBe(true);
    expect(new Set(textos).size).toBe(3);
  });
});
