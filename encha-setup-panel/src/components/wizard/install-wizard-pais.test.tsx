// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InstallWizard } from "./install-wizard";
import { installWizardText } from "./install-wizard.i18n";
import { LocaleProvider } from "@/components/locale-provider";
import type { Locale } from "@/lib/locale-shared";
import { PAISES_MAIS_USADOS, PAISES_VALIDOS } from "@/lib/paises";

// vendas S1 — campo País do wizard (UX.md › País): obrigatório, seletor com
// os grupos "Mais usados" e "Todos os países", nomes por Intl.DisplayNames no
// idioma da tela, dica embaixo. O valor submetido é o código exato (ISO-2).

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stackComPais(def?: string, rotulo = "País", dica = "Define os planos e os preços que esta instalação vê.") {
  return {
    id: "encha-tracker",
    name: "Encha Tracker",
    description: "teste",
    fields: [{ name: "pais", label: rotulo, kind: "country", group: "Acesso", helpText: dica, regra: "pais" as const, ...(def ? { default: def } : {}) }],
  };
}

function renderizar(locale: Locale, def?: string, rotulo?: string) {
  const corpos: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.body) corpos.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ ok: true, notes: [], revealSecrets: [] }), { status: 200 });
    })
  );
  render(
    <LocaleProvider initialLocale={locale}>
      <InstallWizard
        stack={stackComPais(def, rotulo)}
        open
        onClose={() => {}}
        csrfToken="csrf"
        swarmCtx={{ networkName: "rede", serverName: "vps", email: "" }}
      />
    </LocaleProvider>
  );
  return corpos;
}

describe("InstallWizard — campo País (vendas S1)", () => {
  it("é um seletor com os grupos Mais usados (10, ordem fixa) e Todos os países (249), nomes no idioma", () => {
    renderizar("pt", "BR");
    const sel = screen.getByLabelText("País") as HTMLSelectElement;
    expect(sel.tagName).toBe("SELECT");
    expect(sel.value).toBe("BR");
    const grupos = sel.querySelectorAll("optgroup");
    expect(grupos).toHaveLength(2);
    expect(grupos[0].label).toBe(installWizardText.pt.paisMaisUsados);
    expect(grupos[1].label).toBe(installWizardText.pt.paisTodos);
    expect(Array.from(grupos[0].querySelectorAll("option")).map((o) => o.value)).toEqual([...PAISES_MAIS_USADOS]);
    expect(within(grupos[0] as HTMLElement).getByText("Brasil")).toBeInTheDocument();
    const todos = Array.from(grupos[1].querySelectorAll("option")).map((o) => o.value);
    expect(new Set(todos)).toEqual(new Set(PAISES_VALIDOS));
    expect(screen.getByText("Define os planos e os preços que esta instalação vê.")).toBeInTheDocument();
  });

  it("nomes em espanhol com a tela em es", () => {
    renderizar("es", undefined, "País");
    const sel = screen.getByLabelText("País") as HTMLSelectElement;
    expect(Array.from(sel.querySelectorAll("option")).some((o) => o.textContent === "Alemania")).toBe(true);
  });

  it("sem sugestão (en): Instalar fica bloqueado até escolher; o código escolhido vai no envio", async () => {
    const corpos = renderizar("en", undefined, "Country");
    const user = userEvent.setup();
    const instalar = screen.getByRole("button", { name: installWizardText.en.instalar });
    const sel = screen.getByLabelText("Country") as HTMLSelectElement;
    expect(sel.value).toBe("");
    expect(sel.querySelector('option[value=""]')?.textContent).toBe(installWizardText.en.paisEscolha);
    expect(instalar).toBeDisabled();
    await user.selectOptions(sel, "GB");
    await waitFor(() => expect(instalar).toBeEnabled());
    await user.click(instalar);
    await waitFor(() => expect(corpos).toHaveLength(1));
    expect((corpos[0].values as Record<string, unknown>).pais).toBe("GB");
  });

  it("os três idiomas têm os textos do seletor, e diferentes entre si", () => {
    for (const chave of ["paisMaisUsados", "paisTodos", "paisEscolha"] as const) {
      const textos = (["pt", "en", "es"] as const).map((l) => installWizardText[l][chave]);
      expect(textos.every((t) => typeof t === "string" && t.length > 0)).toBe(true);
      expect(new Set(textos).size).toBe(3);
    }
  });
});

describe("InstallWizard — o pareamento antigo leva o país (vendas S1)", () => {
  it("pair/start manda o país escolhido no formulário", async () => {
    const chamadas: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        chamadas.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
        const corpo = String(url).endsWith("pair/start")
          ? { status: "aberto", pairingId: "a".repeat(32), codigo: "ENCHAT-BBBBBB", codigoExibicao: "ENCHAT-BBBBBB", expiraEm: Math.floor(Date.now() / 1000) + 900 }
          : { status: "aguardando" };
        return new Response(JSON.stringify(corpo), { status: 200, headers: { "content-type": "application/json" } });
      })
    );
    render(
      <InstallWizard
        stack={{
          id: "enchat",
          name: "EnchaT Grátis",
          description: "t",
          fields: [
            { name: "chave_licenca", label: "Chave", kind: "text", optional: true, group: "Licença" },
            { name: "pais", label: "País", kind: "country", group: "Licença", regra: "pais", default: "AO" },
          ],
          pairing: { targetField: "chave_licenca", sessionField: "licenca_pareamento_id" },
        }}
        open
        onClose={() => {}}
        csrfToken="csrf"
        swarmCtx={{ networkName: "rede", serverName: "vps", email: "" }}
      />
    );
    await screen.findByText("ENCHAT-BBBBBB");
    const start = chamadas.find((c) => c.url.endsWith("/api/license/pair/start"));
    expect(start?.body.pais).toBe("AO");
  });
});
