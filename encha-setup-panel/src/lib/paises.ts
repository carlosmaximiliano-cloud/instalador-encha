// País da instalação (vendas S1) — contrato/vendas-v1 do repo ENCHAT.
//
// MÓDULO PURO, usado no browser (wizard) e no servidor (schemas das stacks):
// nada de node:* aqui. País válido = um dos 249 códigos ISO 3166-1 alfa-2 de
// vetores.json (normalizacao.pais.validos), EXATAMENTE em maiúsculas — nada de
// minúscula, espaço ou "*" ("Outros" só existe nas ofertas, nunca na licença).
// O Console recusa o resto com 400 pais_invalido.
//
// A mesma lista está em main.sh (ENCHA_PAISES_VALIDOS); paises.test.ts e
// tests/test-pais-instalacao.sh conferem as duas contra o hash da lista do
// contrato. Mudou a lista no contrato (só por vendas-v2): mudar aqui, em
// main.sh e os dois hashes.
import { toBcp47, type Locale } from "./locale-shared";

export const PAISES_VALIDOS = [
  "AD", "AE", "AF", "AG", "AI", "AL", "AM", "AO", "AQ", "AR", "AS", "AT", "AU", "AW", "AX", "AZ",
  "BA", "BB", "BD", "BE", "BF", "BG", "BH", "BI", "BJ", "BL", "BM", "BN", "BO", "BQ", "BR", "BS",
  "BT", "BV", "BW", "BY", "BZ", "CA", "CC", "CD", "CF", "CG", "CH", "CI", "CK", "CL", "CM", "CN",
  "CO", "CR", "CU", "CV", "CW", "CX", "CY", "CZ", "DE", "DJ", "DK", "DM", "DO", "DZ", "EC", "EE",
  "EG", "EH", "ER", "ES", "ET", "FI", "FJ", "FK", "FM", "FO", "FR", "GA", "GB", "GD", "GE", "GF",
  "GG", "GH", "GI", "GL", "GM", "GN", "GP", "GQ", "GR", "GS", "GT", "GU", "GW", "GY", "HK", "HM",
  "HN", "HR", "HT", "HU", "ID", "IE", "IL", "IM", "IN", "IO", "IQ", "IR", "IS", "IT", "JE", "JM",
  "JO", "JP", "KE", "KG", "KH", "KI", "KM", "KN", "KP", "KR", "KW", "KY", "KZ", "LA", "LB", "LC",
  "LI", "LK", "LR", "LS", "LT", "LU", "LV", "LY", "MA", "MC", "MD", "ME", "MF", "MG", "MH", "MK",
  "ML", "MM", "MN", "MO", "MP", "MQ", "MR", "MS", "MT", "MU", "MV", "MW", "MX", "MY", "MZ", "NA",
  "NC", "NE", "NF", "NG", "NI", "NL", "NO", "NP", "NR", "NU", "NZ", "OM", "PA", "PE", "PF", "PG",
  "PH", "PK", "PL", "PM", "PN", "PR", "PS", "PT", "PW", "PY", "QA", "RE", "RO", "RS", "RU", "RW",
  "SA", "SB", "SC", "SD", "SE", "SG", "SH", "SI", "SJ", "SK", "SL", "SM", "SN", "SO", "SR", "SS",
  "ST", "SV", "SX", "SY", "SZ", "TC", "TD", "TF", "TG", "TH", "TJ", "TK", "TL", "TM", "TN", "TO",
  "TR", "TT", "TV", "TW", "TZ", "UA", "UG", "UM", "US", "UY", "UZ", "VA", "VC", "VE", "VG", "VI",
  "VN", "VU", "WF", "WS", "YE", "YT", "ZA", "ZM", "ZW",
] as const;

/** Grupo "Mais usados" de UX.md › País, nesta ordem. */
export const PAISES_MAIS_USADOS = ["BR", "PT", "US", "AR", "PY", "UY", "AO", "MZ", "ES", "MX"] as const;

const CONJUNTO = new Set<string>(PAISES_VALIDOS);

/** true só para um código EXATO da lista (o mesmo critério do Console). */
export function paisValido(v: unknown): v is string {
  return typeof v === "string" && CONJUNTO.has(v);
}

/** UX.md › País: o idioma serve de sugestão. pt-BR → Brasil; en e es sem sugestão. */
export function sugestaoDePais(locale: Locale): string | null {
  return locale === "pt" ? "BR" : null;
}

export type OpcaoPais = { codigo: string; nome: string };

/**
 * Nome do país no idioma de quem usa, por Intl.DisplayNames (UX.md › País).
 * Sem suporte do runtime, cai no próprio código — nunca quebra a tela.
 */
export function nomeDoPais(codigo: string, locale: Locale): string {
  try {
    return new Intl.DisplayNames([toBcp47(locale)], { type: "region" }).of(codigo) ?? codigo;
  } catch {
    return codigo;
  }
}

/** As duas listas do seletor: "Mais usados" (ordem fixa) e "Todos os países" (alfabética no idioma). */
export function opcoesDePais(locale: Locale): { maisUsados: OpcaoPais[]; todos: OpcaoPais[] } {
  const bcp = toBcp47(locale);
  const op = (codigo: string): OpcaoPais => ({ codigo, nome: nomeDoPais(codigo, locale) });
  return {
    maisUsados: PAISES_MAIS_USADOS.map(op),
    todos: PAISES_VALIDOS.map(op).sort((a, b) => a.nome.localeCompare(b.nome, bcp)),
  };
}
