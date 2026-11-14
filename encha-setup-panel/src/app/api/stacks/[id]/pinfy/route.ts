import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireSessionToken } from "@/lib/auth/require-token";
import { verifyCsrf, verifyOrigin, getClientIp } from "@/lib/csrf";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { discoverContext, getServiceExact } from "@/lib/portainer";
import { getOrCreateMachineId, pareamentoAtivo, criarPareamento, confirmarPareamento, consumirPareamento, falharPareamento } from "@/lib/pairing-store";
import { pairStart, pairPoll, PairingError } from "@/lib/license-pairing";
import { criarDepsDisponibilidade, criarDepsReais, desinstalarPinfy, disponibilidadePinfy, instalarPinfy, lerGuardadoReal, type MotivoRecusa } from "@/lib/pinfy-instalacao";
import { PINFY_HOSTNAME, PINFY_SERVICO_SWARM, PINFY_STACK_CHAVE } from "@/lib/stacks/encha-tracker-pinfy";
import { logAudit } from "@/lib/audit";
import { resolveLocale } from "@/lib/locale";
import { apiError, unauthenticatedResponse } from "@/lib/api-error";
import type { Locale } from "@/lib/locale-shared";

// O plugin WhatsApp só existe para a stack `encha-tracker`: qualquer outro id é 404.
const ID_PERMITIDO = "encha-tracker";
const CONSOLE_BASE_URL = "https://console.enchat.pro";

type Ctx = { params: Promise<{ id: string }> };

const bodySchema = z.object({ acao: z.enum(["instalar", "parear", "desinstalar"]) });

const ERROS = {
  origem_invalida: { pt: "Origem inválida", en: "Invalid origin", es: "Origen inválido" },
  csrf_invalido: { pt: "CSRF inválido", en: "Invalid CSRF token", es: "CSRF inválido" },
  stack_desconhecida: { pt: "Stack desconhecida", en: "Unknown stack", es: "Stack desconocida" },
  payload_invalido: { pt: "Payload inválido", en: "Invalid payload", es: "Payload inválido" },
  falha_consultar_portainer: { pt: "Falha ao consultar o Portainer", en: "Failed to query Portainer", es: "Fallo al consultar Portainer" },
  pareamento_falhou: { pt: "Não foi possível iniciar o pareamento", en: "Could not start pairing", es: "No fue posible iniciar el emparejamiento" },
  instalacao_falhou: { pt: "Falha ao instalar o WhatsApp", en: "Failed to install WhatsApp", es: "Fallo al instalar WhatsApp" },
} satisfies Record<string, Record<Locale, string>>;

// Texto de cada recusa. Nenhum carrega valor de segredo.
const RECUSAS: Record<MotivoRecusa, Record<Locale, string>> = {
  app_antigo: {
    pt: "Esta versão do Encha Tracker ainda não suporta o WhatsApp. Atualize o Tracker e tente de novo.",
    en: "This Encha Tracker version does not support WhatsApp yet. Update the Tracker and try again.",
    es: "Esta versión de Encha Tracker aún no admite WhatsApp. Actualice el Tracker e inténtelo de nuevo.",
  },
  rede_interna_ausente: {
    pt: "A rede interna do Tracker não foi encontrada no Tracker em execução. Nada foi alterado; fale com o suporte.",
    en: "The Tracker internal network was not found on the running Tracker. Nothing was changed; contact support.",
    es: "No se encontró la red interna del Tracker en el Tracker en ejecución. No se cambió nada; contacte con soporte.",
  },
  machine_id_legado: {
    pt: "Esta instalação não pode ser pareada automaticamente. Fale com o suporte.",
    en: "This installation cannot be paired automatically. Contact support.",
    es: "Esta instalación no puede emparejarse automáticamente. Contacte con soporte.",
  },
  sem_chave: {
    pt: "Falta parear a licença do WhatsApp.",
    en: "The WhatsApp license still needs to be paired.",
    es: "Falta emparejar la licencia de WhatsApp.",
  },
  licenca_invalida: {
    pt: "A licença do WhatsApp não está válida para esta instalação.",
    en: "The WhatsApp license is not valid for this installation.",
    es: "La licencia de WhatsApp no es válida para esta instalación.",
  },
  console_indisponivel: {
    pt: "Não foi possível falar com o Console EnchaT. Tente de novo em instantes.",
    en: "Could not reach the EnchaT Console. Try again shortly.",
    es: "No fue posible contactar con el Console EnchaT. Inténtelo de nuevo en unos instantes.",
  },
  servico_ja_existe: {
    pt: "O WhatsApp já está instalado e rodando nesta VPS. Nada foi alterado.",
    en: "WhatsApp is already installed and running on this VPS. Nothing was changed.",
    es: "WhatsApp ya está instalado y funcionando en esta VPS. No se cambió nada.",
  },
  dado_existente_sem_guardado: {
    pt: "Já existe uma instalação do WhatsApp nesta VPS e as chaves dela não foram encontradas. Nada foi alterado; fale com o suporte.",
    en: "A WhatsApp installation already exists on this VPS and its keys were not found. Nothing was changed; contact support.",
    es: "Ya existe una instalación de WhatsApp en esta VPS y no se encontraron sus claves. No se cambió nada; contacte con soporte.",
  },
  sem_release: {
    pt: "O WhatsApp ainda não foi publicado para a sua licença.",
    en: "WhatsApp has not been published for your license yet.",
    es: "WhatsApp aún no se ha publicado para su licencia.",
  },
  falha_registro: {
    pt: "Não foi possível obter acesso à imagem do WhatsApp.",
    en: "Could not get access to the WhatsApp image.",
    es: "No fue posible obtener acceso a la imagen de WhatsApp.",
  },
  falha_pull: {
    pt: "Não foi possível baixar a imagem do WhatsApp.",
    en: "Could not download the WhatsApp image.",
    es: "No fue posible descargar la imagen de WhatsApp.",
  },
  falha_segredos: {
    pt: "Não foi possível criar os segredos do WhatsApp. Nada ficou instalado.",
    en: "Could not create the WhatsApp secrets. Nothing was installed.",
    es: "No fue posible crear los secretos de WhatsApp. No quedó nada instalado.",
  },
  falha_servico: {
    pt: "Não foi possível criar o serviço do WhatsApp. O que foi criado foi desfeito.",
    en: "Could not create the WhatsApp service. What was created was undone.",
    es: "No fue posible crear el servicio de WhatsApp. Lo creado se deshizo.",
  },
  falha_arquivo: {
    pt: "Não foi possível atualizar o arquivo da stack do Tracker. Nada ficou instalado.",
    en: "Could not update the Tracker stack file. Nothing was installed.",
    es: "No fue posible actualizar el archivo del stack del Tracker. No quedó nada instalado.",
  },
  falha_integracao: {
    pt: "Não foi possível ligar o WhatsApp ao Tracker. O que foi criado foi desfeito.",
    en: "Could not connect WhatsApp to the Tracker. What was created was undone.",
    es: "No fue posible conectar WhatsApp al Tracker. Lo creado se deshizo.",
  },
  falha_desinstalar: {
    pt: "Não foi possível desinstalar o WhatsApp por completo. Seus dados foram mantidos; tente de novo.",
    en: "Could not fully uninstall WhatsApp. Your data was kept; try again.",
    es: "No fue posible desinstalar WhatsApp por completo. Sus datos se conservaron; inténtelo de nuevo.",
  },
};

function msgMuitasTentativas(segundos: number, locale: Locale): string {
  const t = {
    pt: `Muitas tentativas — aguarde ${segundos}s`,
    en: `Too many attempts — wait ${segundos}s`,
    es: `Demasiados intentos — espere ${segundos}s`,
  };
  return t[locale] ?? t.pt;
}

// Recusa do pareamento quando o plugin não pode ser oferecido (o Tracker ainda não o entende, ou o Console
// não publicou a release): nada de pareamento aberto no Console sem ter o que instalar.
const INDISPONIVEL: Record<"app_antigo" | "sem_release" | "console_indisponivel", Record<Locale, string>> = {
  app_antigo: RECUSAS.app_antigo,
  sem_release: {
    pt: "O WhatsApp ainda não está disponível para instalação.",
    en: "WhatsApp is not available for installation yet.",
    es: "WhatsApp aún no está disponible para su instalación.",
  },
  console_indisponivel: RECUSAS.console_indisponivel,
};

/**
 * Estado do card: instalado, licença e se o plugin pode ser oferecido (`disponivel`). O card só mostra o
 * botão com `instalado` ou `disponivel`. Nunca devolve chave, fingerprint nem segredo.
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const locale = await resolveLocale();
  const auth = await requireSessionToken();
  if (!auth) return unauthenticatedResponse(locale);
  const { id } = await params;
  if (id !== ID_PERMITIDO) return apiError(ERROS, "stack_desconhecida", locale, 404);

  try {
    const { endpointId } = await discoverContext(auth.token);
    const svc = await getServiceExact(auth.token, endpointId, PINFY_SERVICO_SWARM);
    const guardado = lerGuardadoReal();
    const pareamento = pareamentoAtivo(PINFY_STACK_CHAVE);
    const licenca = guardado ? "guardada" : pareamento?.status === "confirmado" ? "pareada" : pareamento ? "aguardando" : "sem_chave";
    const mensagem = licenca === "sem_chave" ? RECUSAS.sem_chave[locale] ?? RECUSAS.sem_chave.pt : undefined;
    const instalado = svc !== null;
    // Instalado: o botão existe para desinstalar, sem depender do Console. Senão, só com o plugin disponível.
    const disp = instalado ? ({ disponivel: true } as const) : await disponibilidadePinfy(criarDepsDisponibilidade({ token: auth.token, endpointId }));
    return NextResponse.json({ instalado, licenca, disponivel: disp.disponivel, ...(disp.disponivel ? {} : { motivo: disp.motivo }), ...(mensagem ? { mensagem } : {}) });
  } catch (e) {
    console.error(`[api/stacks/${id}/pinfy] falha consultando o estado:`, e instanceof Error ? e.name : "erro");
    return apiError(ERROS, "falha_consultar_portainer", locale, 502);
  }
}

/** `parear` abre/retoma o pareamento da licença do Pinfy; `instalar` instala (e confirma o pareamento antes, se houver). */
export async function POST(req: NextRequest, { params }: Ctx) {
  const locale = await resolveLocale();
  if (!verifyOrigin(req)) return apiError(ERROS, "origem_invalida", locale, 403);
  if (!(await verifyCsrf(req))) return apiError(ERROS, "csrf_invalido", locale, 403);

  const auth = await requireSessionToken();
  if (!auth) return unauthenticatedResponse(locale);
  const { session, token } = auth;

  const { id } = await params;
  if (id !== ID_PERMITIDO) return apiError(ERROS, "stack_desconhecida", locale, 404);

  const ip = getClientIp(req);
  const rl = checkRateLimit(`pinfy:${ip}:${id}`, 5, 60_000);
  if (!rl.allowed) {
    return NextResponse.json({ error: "muitas_tentativas", message: msgMuitasTentativas(Math.ceil(rl.resetMs / 1000), locale) }, { status: 429 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError(ERROS, "payload_invalido", locale, 400);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return apiError(ERROS, "payload_invalido", locale, 400);

  try {
    if (parsed.data.acao === "parear") {
      // Antes de falar com o Console: sem o plugin disponível não se abre pareamento (nem se cunha machine id).
      const { endpointId } = await discoverContext(token);
      const disp = await disponibilidadePinfy(criarDepsDisponibilidade({ token, endpointId }));
      if (!disp.disponivel) {
        return NextResponse.json({ ok: false, error: disp.motivo, message: INDISPONIVEL[disp.motivo][locale] ?? INDISPONIVEL[disp.motivo].pt }, { status: 409 });
      }
      return await parear(session.user, ip, locale);
    }

    if (parsed.data.acao === "desinstalar") {
      const { endpointId } = await discoverContext(token);
      const r = await desinstalarPinfy(criarDepsReais({ token, endpointId, user: session.user, ip }));
      if (!r.ok) {
        logAudit({ user: session.user, ip, action: "stack.remove.fail", target: PINFY_STACK_CHAVE, result: "error", meta: { motivo: r.motivo, passo: r.detalhe } });
        return NextResponse.json({ ok: false, error: r.motivo, message: RECUSAS.falha_desinstalar[locale] ?? RECUSAS.falha_desinstalar.pt }, { status: 409 });
      }
      return NextResponse.json({ ok: true });
    }

    // Pareamento aberto: consulta o Console; confirmado, a chave fica cifrada e a instalação segue.
    const ativo = pareamentoAtivo(PINFY_STACK_CHAVE);
    if (ativo?.status === "aberto" && !lerGuardadoReal()) {
      const poll = await pairPoll(CONSOLE_BASE_URL, { sessionId: ativo.console_session_id ?? "", fingerprint: ativo.fingerprint, edicao: "full" });
      if (poll.status === "confirmado") {
        confirmarPareamento(ativo.id, poll.chave, poll.plano);
      } else if (poll.status === "aguardando" || poll.status === "aguardando_cpf" || poll.status === "escolha_pendente") {
        return NextResponse.json({ ok: false, estado: poll.status }, { status: 202 });
      } else {
        falharPareamento(ativo.id);
        return NextResponse.json({ ok: false, estado: poll.status }, { status: 409 });
      }
    }

    const { endpointId } = await discoverContext(token);
    const resultado = await instalarPinfy(criarDepsReais({ token, endpointId, user: session.user, ip }));
    if (!resultado.ok) {
      logAudit({ user: session.user, ip, action: "stack.install.fail", target: PINFY_STACK_CHAVE, result: "error", meta: { motivo: resultado.motivo, detalhe: resultado.detalhe } });
      const mensagem = RECUSAS[resultado.motivo][locale] ?? RECUSAS[resultado.motivo].pt;
      return NextResponse.json({ ok: false, error: resultado.motivo, message: mensagem }, { status: resultado.motivo === "console_indisponivel" ? 502 : 409 });
    }
    const consumido = pareamentoAtivo(PINFY_STACK_CHAVE);
    if (consumido) consumirPareamento(consumido.id);
    return NextResponse.json({ ok: true, reinstalacao: resultado.reinstalacao });
  } catch (e) {
    console.error(`[api/stacks/${id}/pinfy] falhou:`, e instanceof Error ? e.name : "erro");
    logAudit({ user: session.user, ip, action: "stack.install.fail", target: PINFY_STACK_CHAVE, result: "error", meta: { motivo: "excecao" } });
    return apiError(ERROS, "instalacao_falhou", locale, 500);
  }
}

async function parear(user: string, ip: string, locale: Locale): Promise<NextResponse> {
  const existente = pareamentoAtivo(PINFY_STACK_CHAVE);
  if (existente) {
    return NextResponse.json({
      estado: existente.status,
      codigo: existente.codigo_exibicao,
      numeroExibicao: existente.numero_exibicao,
      waLink: existente.wa_link,
      waQrSvg: existente.wa_qr_svg,
      retomado: true,
    });
  }
  const { machineId, fingerprint, legacy } = getOrCreateMachineId(PINFY_STACK_CHAVE, PINFY_HOSTNAME);
  if (legacy) return NextResponse.json({ ok: false, error: "machine_id_legado", message: RECUSAS.machine_id_legado[locale] ?? RECUSAS.machine_id_legado.pt }, { status: 409 });
  try {
    const r = await pairStart(CONSOLE_BASE_URL, { fingerprint, versaoApp: "encha-setup", edicao: "full", nomeInstalacao: user, produto: "pinfy" });
    criarPareamento({
      stackId: PINFY_STACK_CHAVE,
      machineId,
      fingerprint,
      consoleSessionId: r.sessionId,
      codigoExibicao: r.codigoExibicao ?? r.codigo,
      expiresAt: r.expiraEm,
      waLink: r.waLink,
      waQrSvg: r.waQrSvg,
      numeroExibicao: r.numeroExibicao,
      signupUrl: r.signupUrl,
    });
    logAudit({ user, ip, action: "license.pair.start", target: PINFY_STACK_CHAVE, result: "ok" });
    return NextResponse.json({ estado: "aberto", codigo: r.codigoExibicao ?? r.codigo, numeroExibicao: r.numeroExibicao, waLink: r.waLink, waQrSvg: r.waQrSvg });
  } catch (e) {
    logAudit({ user, ip, action: "license.pair.start.fail", target: PINFY_STACK_CHAVE, result: "error", meta: { reason: e instanceof PairingError ? e.reason : "erro" } });
    return apiError(ERROS, "pareamento_falhou", locale, 502);
  }
}
