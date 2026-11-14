// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { PinfyButton } from "./pinfy-button";
import { pinfyButtonText } from "./pinfy-button.i18n";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function rota(corpo: unknown, status = 200) {
  const f = vi.fn(async () => new Response(JSON.stringify(corpo), { status }));
  vi.stubGlobal("fetch", f);
  return f;
}

const botao = () => screen.queryByRole("button", { name: pinfyButtonText.pt.btn });

describe("PinfyButton: só aparece quando há o que instalar ou desinstalar", () => {
  it("plugin indisponível (Tracker antigo, sem release ou Console fora): nenhum botão", async () => {
    for (const motivo of ["app_antigo", "sem_release", "console_indisponivel"]) {
      const f = rota({ instalado: false, licenca: "sem_chave", disponivel: false, motivo });
      render(<PinfyButton stackId="encha-tracker" />);
      await waitFor(() => expect(f).toHaveBeenCalledWith("/api/stacks/encha-tracker/pinfy", { cache: "no-store" }));
      await new Promise((r) => setTimeout(r, 0));
      expect(botao()).toBeNull();
      cleanup();
    }
  });

  it("rota com erro ou sem o campo disponivel (painel antigo no servidor): nenhum botão", async () => {
    rota({ error: "falha" }, 502);
    render(<PinfyButton stackId="encha-tracker" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(botao()).toBeNull();
    cleanup();
    rota({ instalado: false, licenca: "sem_chave" });
    render(<PinfyButton stackId="encha-tracker" />);
    await new Promise((r) => setTimeout(r, 0));
    expect(botao()).toBeNull();
  });

  it("plugin disponível: o botão aparece", async () => {
    rota({ instalado: false, licenca: "sem_chave", disponivel: true });
    render(<PinfyButton stackId="encha-tracker" />);
    await waitFor(() => expect(botao()).not.toBeNull());
  });

  it("plugin já instalado: o botão aparece (para desinstalar), mesmo sem release", async () => {
    rota({ instalado: true, licenca: "guardada", disponivel: true });
    render(<PinfyButton stackId="encha-tracker" />);
    await waitFor(() => expect(botao()).not.toBeNull());
  });
});
