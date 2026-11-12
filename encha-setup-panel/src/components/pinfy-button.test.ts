import { describe, expect, it } from "vitest";
import { pinfyButtonText } from "./pinfy-button.i18n";

describe("pinfy-button.i18n", () => {
  it("pt, en e es têm as mesmas chaves e nenhum texto vazio", () => {
    const chaves = Object.keys(pinfyButtonText.pt).sort();
    for (const loc of ["en", "es"] as const) {
      expect(Object.keys(pinfyButtonText[loc]).sort()).toEqual(chaves);
    }
    for (const loc of ["pt", "en", "es"] as const) {
      for (const [k, v] of Object.entries(pinfyButtonText[loc])) {
        const texto = typeof v === "function" ? (v as (x: string) => string)("X") : v;
        expect(texto.length, `${loc}.${k}`).toBeGreaterThan(0);
      }
    }
  });
});
