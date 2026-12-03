import { semverMaiorOuIgual } from "../semver";

// vendas S2 — EnchaT Grátis sem pareamento a partir de uma versão mínima.
//
// A versão mínima é a do EnchaT Grátis cuja imagem já sabe subir sem
// pareamento por WhatsApp+CPF (trilha E do plano "Vendas unificadas pela
// Cakto": E2.1, licença Grátis pedida pelo Console). Até ela existir, o
// pareamento atual (components/wizard/license-pairing.tsx) é o único caminho.
//
// Definida pela trilha E (2026-12-03): 0.6.0 é a 1ª release do EnchaT
// Grátis com a licença Grátis automática e o país no setup (as tags free-v*
// da última estável são 0.5.x, que seguem no pareamento). Esta é a ÚNICA
// constante: o installer, a rota /api/stacks/[id]/licenca e o wizard leem
// daqui.
export const ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE = "0.6.0";

/** true só se a tag da release (X.Y.Z estrito) é >= a mínima. Ilegível/ausente = false (pareamento). */
export function enchatGratisLivre(imageTag: string | undefined, minima: string = ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE): boolean {
  return semverMaiorOuIgual(imageTag, minima);
}
