import { NextResponse } from "next/server";
import { readSession } from "@/lib/session";
import { getStack } from "@/lib/stacks/registry";
import { resolveLocale } from "@/lib/locale";
import { apiError, unauthenticatedResponse } from "@/lib/api-error";
import { fetchLatestReleaseCached } from "@/lib/release-info";

// vendas S2 — o wizard pergunta aqui, ao abrir, se a stack vai precisar do
// pareamento de licença ou se a licença Grátis sai sozinha na instalação
// (StackDefinition.gratisAutomatico + a versão da release publicada agora).
// Só leitura, sem segredo: a resposta é `{modo}`. Qualquer dúvida (Console fora
// do ar, resposta estranha) responde "pareamento" — o caminho de sempre; quem
// decide de verdade é o installer, com a release que ele mesmo resolve.

const ERROS = {
  stack_desconhecida: { pt: "Stack desconhecida", en: "Unknown stack", es: "Stack desconocida" },
} satisfies Record<string, Record<import("@/lib/locale-shared").Locale, string>>;

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const locale = await resolveLocale();
  const session = await readSession();
  if (!session) return unauthenticatedResponse(locale);

  const { id } = await ctx.params;
  const def = getStack(id);
  if (!def || (!def.pairing && !def.gratisAutomatico)) return apiError(ERROS, "stack_desconhecida", locale, 404);

  const ga = def.gratisAutomatico;
  if (!ga || !def.release) return NextResponse.json({ modo: "pareamento" });
  if (!ga.versaoOk) return NextResponse.json({ modo: "gratis_automatico" });
  try {
    const release = await fetchLatestReleaseCached(def.release, `licenca-modo:${def.id}`);
    return NextResponse.json({ modo: ga.versaoOk(release.imageTag) ? "gratis_automatico" : "pareamento" });
  } catch {
    return NextResponse.json({ modo: "pareamento" });
  }
}
