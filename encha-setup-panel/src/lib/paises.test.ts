import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PAISES_MAIS_USADOS, PAISES_VALIDOS, opcoesDePais, paisValido, sugestaoDePais } from "./paises";

// vendas S1 — contrato/vendas-v1 (repo ENCHAT): país válido = um dos 249 códigos
// de vetores.json (normalizacao.pais.validos), exatamente em maiúsculas. A lista
// não é lida do contrato em tempo de teste (o contrato mora em outro repo): o
// hash abaixo é o da lista do contrato em 03/12/2026, e prova que esta cópia é
// igual. A mesma lista está em main.sh (tests/test-pais-instalacao.sh).
const SHA_LISTA_CONTRATO = "1e05631f6e613a0c8a7174d385daf8e92426f673fcb49fb791ef06e61c83e16f";

// normalizacao.pais.casos de vetores.json, literalmente.
const CASOS: [unknown, boolean][] = [
  ["BR", true],
  ["PT", true],
  ["US", true],
  ["GB", true],
  ["br", false],
  [" BR", false],
  ["BR ", false],
  ["*", false],
  ["XX", false],
  ["UK", false],
  ["BRA", false],
  ["", false],
  [null, false],
];

describe("paises — lista do contrato vendas-v1", () => {
  it("tem os 249 códigos do contrato, na ordem do contrato", () => {
    expect(PAISES_VALIDOS).toHaveLength(249);
    expect(createHash("sha256").update(PAISES_VALIDOS.join(",")).digest("hex")).toBe(SHA_LISTA_CONTRATO);
  });

  it("é a mesma lista do instalador de linha de comando (main.sh)", () => {
    const main = readFileSync(join(__dirname, "../../../main.sh"), "utf8");
    const linha = main.match(/^ENCHA_PAISES_VALIDOS="([^"]+)"$/m);
    expect(linha).not.toBeNull();
    expect(linha![1].split(" ")).toEqual([...PAISES_VALIDOS]);
    const mais = main.match(/^ENCHA_PAISES_MAIS_USADOS="([^"]+)"$/m);
    expect(mais![1].split(" ")).toEqual([...PAISES_MAIS_USADOS]);
  });

  it.each(CASOS)("paisValido(%j) = %s", (entrada, esperado) => {
    expect(paisValido(entrada)).toBe(esperado);
  });

  it("Mais usados (UX.md › País) são BR, PT, US, AR, PY, UY, AO, MZ, ES, MX — todos válidos", () => {
    expect(PAISES_MAIS_USADOS).toEqual(["BR", "PT", "US", "AR", "PY", "UY", "AO", "MZ", "ES", "MX"]);
    for (const p of PAISES_MAIS_USADOS) expect(paisValido(p)).toBe(true);
  });

  it("sugestão pelo idioma: pt → Brasil; en e es sem sugestão", () => {
    expect(sugestaoDePais("pt")).toBe("BR");
    expect(sugestaoDePais("en")).toBeNull();
    expect(sugestaoDePais("es")).toBeNull();
  });

  it("opções: Mais usados na ordem fixa; Todos com os 249, nome por Intl.DisplayNames, em ordem alfabética do idioma", () => {
    const pt = opcoesDePais("pt");
    expect(pt.maisUsados.map((o) => o.codigo)).toEqual([...PAISES_MAIS_USADOS]);
    expect(pt.maisUsados[0].nome).toBe("Brasil");
    expect(pt.todos).toHaveLength(249);
    const nomes = pt.todos.map((o) => o.nome);
    expect(nomes).toEqual([...nomes].sort((a, b) => a.localeCompare(b, "pt-BR")));
    const en = opcoesDePais("en");
    expect(en.todos.find((o) => o.codigo === "DE")?.nome).toBe("Germany");
    const es = opcoesDePais("es");
    expect(es.todos.find((o) => o.codigo === "DE")?.nome).toBe("Alemania");
  });
});
