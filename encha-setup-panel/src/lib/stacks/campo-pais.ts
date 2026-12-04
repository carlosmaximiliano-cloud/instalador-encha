import { z } from "zod";
import { paisValido } from "../paises";
import type { StackField, StackTextOverlay } from "./types";

// Campo País (vendas S1) — o mesmo nas três stacks de produto vendido pela
// Cakto: EnchaT Grátis (84), Encha Tracker e Pinfy avulso (88). Escolhido SÓ
// na instalação; depois só o Console muda (decisão do Carlos, 03/12). Vai ao
// Console por tracker/ativar, licenses/pair/start e vendas/gratis (campo
// `pais`), e ao env do app (ENCHAT_PAIS / PINFY_PAIS). Textos de UX.md › Textos
// (instalacao.pais, instalacao.pais_dica). A sugestão (`default`) é posta pela
// rota GET /api/stacks/[id]/schema: o que a CLI gravou, senão o idioma.

export const CAMPO_PAIS = "pais";

export const zPais = z.string().refine((v) => paisValido(v), "Escolha um país da lista.");

export function campoPais(group: string): StackField {
  return {
    name: CAMPO_PAIS,
    label: "País",
    kind: "country",
    group,
    helpText: "Define os planos e os preços que esta instalação vê.",
    regra: "pais",
  };
}

export function campoPaisI18n(group: { en: string; es: string }): {
  en: NonNullable<StackTextOverlay["fields"]>[string];
  es: NonNullable<StackTextOverlay["fields"]>[string];
} {
  return {
    en: { label: "Country", group: group.en, helpText: "Sets the plans and prices this installation sees." },
    es: { label: "País", group: group.es, helpText: "Define los planes y precios que ve esta instalación." },
  };
}
