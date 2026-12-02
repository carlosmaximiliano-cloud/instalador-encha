import { semverMaiorOuIgual } from "../semver";

// Portão por versão do socket-proxy do updater (R7/I5 do EnchaT). O subcomando
// `enchat-updater docker-proxy` só existe nas imagens do updater a partir da
// release estável que o trouxe; uma imagem anterior não o conhece e o serviço
// enchat-docker-proxy ficaria em crash-loop — e, sem o socket montado no
// updater, a atualização em 1 clique morreria junto. Por isso o layout com
// proxy só é emitido quando a imagem a instalar é >= esta versão; abaixo dela
// (ou com tag ilegível) o YAML é byte a byte o de sempre, com o docker.sock no
// próprio updater.
//
// AJUSTAR AQUI: é a ÚNICA constante a mexer quando a release estável real que
// contém o proxy for publicada. Conferir contra a release PUBLICADA, nunca
// contra o plano (mesma lição do ENCHAT_VERSAO_MINIMA_SEGREDOS).
// 0.5.1 = primeira estável com o subcomando docker-proxy (publicada em 02/12/2026).
export const VERSAO_MIN_DOCKER_PROXY = "0.5.1";

// Builds do canal beta (tag `beta-<12 hex>`, a mesma gramática de fixar-versoes.ts, geradas a cada push em
// main do EnchaT) já têm o proxy: contam como >= a mínima. O painel hoje só
// resolve tags X.Y.Z (release-info.ts recusa o resto), então este ramo é
// defensivo — vale se o canal beta um dia chegar aqui.
const TAG_BETA = /^beta-[0-9a-f]{12}$/;

export function enchatUsaDockerProxy(imageTag: string | null | undefined): boolean {
  if (typeof imageTag === "string" && TAG_BETA.test(imageTag)) return true;
  return semverMaiorOuIgual(imageTag, VERSAO_MIN_DOCKER_PROXY);
}
