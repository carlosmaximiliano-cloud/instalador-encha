import { semverMaiorOuIgual } from "../semver";

// vendas S2 — EnchaT Grátis sem pareamento a partir de uma versão mínima.
//
// A versão mínima é a do EnchaT Grátis cuja imagem já sabe subir sem
// pareamento por WhatsApp+CPF (trilha E do plano "Vendas unificadas pela
// Cakto": E2.1, licença Grátis pedida pelo Console). Até ela existir, o
// pareamento atual (components/wizard/license-pairing.tsx) é o único caminho.
//
// TODO(vendas trilha E): trocar pelo número da 1ª release estável do EnchaT
// Grátis com o E2 publicado. "99.0.0" = FECHADO: nenhuma release existente
// passa, então nenhum painel publicado muda de comportamento antes da hora.
// Esta é a ÚNICA constante: o installer, a rota /api/stacks/[id]/licenca e o
// wizard leem daqui.
export const ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE = "99.0.0";

/** true só se a tag da release (X.Y.Z estrito) é >= a mínima. Ilegível/ausente = false (pareamento). */
export function enchatGratisLivre(imageTag: string | undefined, minima: string = ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE): boolean {
  return semverMaiorOuIgual(imageTag, minima);
}
