// Cliente de POST /api/v1/vendas/gratis (contrato/vendas-v1 do repo ENCHAT) —
// a licença Grátis anônima de uma instalação de EnchaT ou Pinfy avulso, sem
// chave, sem pareamento por WhatsApp/CPF (vendas S2/S3).
//
// Por que o PAINEL pede (e não só o app no 1º boot): as imagens são privadas,
// e o pull precisa de uma chave para a credencial do GHCR
// (installs/registry-auth, pinfy/registry-auth). A chave Grátis devolvida aqui
// vai ao pull e ao env do app (LICENSE_KEY / PINFY_CHAVE), e nunca é gravada
// pelo painel (campo transiente da stack).
//
// Regras do contrato que importam aqui:
//   - o par (produto, install_id) aponta para UMA licença Grátis: chamar de
//     novo devolve a mesma chave (`nova: false`) — por isso o install_id é
//     derivado do fingerprint da instalação (estável em reinstalação);
//   - `gratis` nunca devolve chave de licença paga;
//   - erro = {erro, mensagem}; o painel decide pelo CÓDIGO e nunca mostra a
//     `mensagem` do Console (que é só pt-BR).
import { createHash } from "node:crypto";
import { paisValido } from "./paises";

const GRATIS_TIMEOUT_MS = 15_000;

export type VendasGratisReason =
  | "timeout"
  | "network"
  | "limite_excedido" // 429 — 20 por IP por dia; traz tentar_em_seg
  | "pais_invalido" // 400 — não deveria acontecer (o painel valida antes)
  | "recusado" // outro 4xx do contrato (json_invalido, produto_invalido, install_id_invalido…)
  | "server" // 5xx (inclui 503 indisponivel)
  | "malformed" // 2xx com corpo que não é JSON
  | "contract"; // JSON sem `chave` utilizável

export class VendasGratisError extends Error {
  constructor(
    public reason: VendasGratisReason,
    message: string,
    public httpStatus?: number,
    public tentarEmSeg?: number
  ) {
    super(message);
    this.name = "VendasGratisError";
  }
}

export type PedidoGratis = {
  produto: "enchat" | "pinfy";
  /** ^[0-9a-f]{32}$ — ver installIdDaInstalacao. */
  installId: string;
  /** ^[0-9a-f]{16,64}$ — o MESMO que o app calcula (ENCHAT_MACHINE_ID/PINFY_MACHINE_ID + hostname). */
  fingerprint: string;
  versaoApp: string;
  /** Só no EnchaT. */
  edicao?: "free" | "full";
  /** Opcional; só vai se for um código da lista do contrato. */
  pais?: string;
};

/**
 * install_id desta instalação: 128 bits derivados do fingerprint vinculado.
 * Estável enquanto o fingerprint for o mesmo (getOrCreateMachineId nunca
 * recunha o machine id de uma stack), então reinstalar pede a MESMA Grátis e
 * não reinicia as janelas do plano. Separado por stack: o EnchaT e o Pinfy da
 * mesma VPS nunca colidem.
 */
export function installIdDaInstalacao(stackId: string, fingerprint: string): string {
  return createHash("sha256").update(`encha-setup|install_id|${stackId}|${fingerprint}`, "utf8").digest("hex").slice(0, 32);
}

export async function pedirLicencaGratis(
  consoleBaseUrl: string,
  pedido: PedidoGratis
): Promise<{ chave: string; plano: string; nova: boolean }> {
  const url = `${consoleBaseUrl.replace(/\/+$/, "")}/api/v1/vendas/gratis`;
  const body: Record<string, unknown> = {
    produto: pedido.produto,
    install_id: pedido.installId,
    fingerprint: pedido.fingerprint,
    versao_app: pedido.versaoApp.slice(0, 32),
  };
  if (pedido.produto === "enchat" && pedido.edicao) body.edicao = pedido.edicao;
  if (paisValido(pedido.pais)) body.pais = pedido.pais;

  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), GRATIS_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: ctrl.signal,
      cache: "no-store",
    });
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      throw new VendasGratisError("timeout", `O Console EnchaT não respondeu em ${GRATIS_TIMEOUT_MS / 1000}s ao criar a licença Grátis. Tente de novo.`);
    }
    throw new VendasGratisError("network", "Não foi possível contatar o Console EnchaT (rede/DNS/TLS) para criar a licença Grátis.");
  } finally {
    clearTimeout(t);
  }

  const texto = await res.text().catch(() => "");
  let json: unknown;
  try {
    json = texto ? JSON.parse(texto) : undefined;
  } catch {
    json = undefined;
  }
  const obj = (json && typeof json === "object" ? json : {}) as Record<string, unknown>;

  if (!res.ok) {
    const erro = typeof obj.erro === "string" ? obj.erro : undefined;
    if (res.status === 429 || erro === "limite_excedido") {
      const espera = typeof obj.tentar_em_seg === "number" && Number.isFinite(obj.tentar_em_seg) ? obj.tentar_em_seg : undefined;
      throw new VendasGratisError(
        "limite_excedido",
        "Muitas licenças Grátis pedidas a partir deste servidor hoje. Tente de novo mais tarde.",
        res.status,
        espera
      );
    }
    if (res.status >= 500) {
      throw new VendasGratisError("server", `O Console EnchaT respondeu com erro ${res.status} ao criar a licença Grátis. Falha do lado do EnchaT.`, res.status);
    }
    if (erro === "pais_invalido") {
      throw new VendasGratisError("pais_invalido", "O Console recusou o país informado.", res.status);
    }
    throw new VendasGratisError("recusado", `O Console EnchaT recusou o pedido da licença Grátis (${erro ?? `HTTP ${res.status}`}).`, res.status);
  }

  if (json === undefined) {
    throw new VendasGratisError("malformed", "O Console EnchaT respondeu, mas o corpo não é JSON — falha do lado do EnchaT.");
  }
  const chave = obj.chave;
  // Contrato (Autenticação): a chave tem de 1 a 128 caracteres.
  if (typeof chave !== "string" || chave.length < 1 || chave.length > 128) {
    throw new VendasGratisError("contract", "O Console EnchaT respondeu 200 OK, mas sem uma chave utilizável.");
  }
  return { chave, plano: typeof obj.plano === "string" ? obj.plano : "", nova: obj.nova === true };
}
