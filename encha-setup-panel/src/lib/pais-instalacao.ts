import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { paisValido } from "./paises";
import type { Locale } from "./locale-shared";
import { sugestaoDePais } from "./paises";

// /root/dados_vps/encha_pais (bind-montado em /app/vps-context) — gravado por
// salvar_pais_escolhido() em main.sh SÓ quando ENCHA_PAIS veio do ambiente (a
// CLI não pergunta mais o país: desde 04/12/2026 o início pergunta só o
// idioma, e o país é escolhido neste campo). Mesmo padrão de encha_locale
// (locale.ts): um arquivo por assunto. Sem o arquivo, vale a sugestão pelo idioma.
// Lido a cada chamada (sem cache): é só a sugestão do campo País do wizard.
export function readInstallPais(): string | null {
  try {
    const p = join(process.env.VPS_CONTEXT_DIR ?? "/app/vps-context", "encha_pais");
    if (!existsSync(p)) return null;
    const raw = readFileSync(p, "utf8").replace(/\r?\n$/, "");
    return paisValido(raw) ? raw : null;
  } catch {
    return null;
  }
}

/** Sugestão do campo País: o que a CLI gravou, senão o idioma (pt → BR), senão nenhuma. */
export function paisSugerido(locale: Locale): string | null {
  return readInstallPais() ?? sugestaoDePais(locale);
}
