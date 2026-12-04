import { semverMaiorOuIgual } from "../semver";

// vendas S2 — EnchaT Grátis sem pareamento a partir de uma versão mínima.
//
// A versão mínima é a do EnchaT Grátis cuja imagem já sabe subir sem
// pareamento por WhatsApp+CPF (trilha E do plano "Vendas unificadas pela
// Cakto": E2.1, licença Grátis pedida pelo Console). Até ela existir, o
// pareamento atual (components/wizard/license-pairing.tsx) é o único caminho.
//
// 0.5.3 é a 1ª release estável do EnchaT Grátis com a licença Grátis
// automática e o país no setup (até a 0.5.2, pareamento). O mesmo valor está no
// instalar.sh do ENCHAT (VERSAO_MINIMA_GRATIS_LIVRE). Esta é a ÚNICA constante
// do painel: o installer, a rota /api/stacks/[id]/licenca e o wizard leem daqui.
export const ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE = "0.5.3";

/** true só se a tag da release (X.Y.Z estrito) é >= a mínima. Ilegível/ausente = false (pareamento). */
export function enchatGratisLivre(imageTag: string | undefined, minima: string = ENCHAT_VERSAO_MINIMA_GRATIS_LIVRE): boolean {
  return semverMaiorOuIgual(imageTag, minima);
}
