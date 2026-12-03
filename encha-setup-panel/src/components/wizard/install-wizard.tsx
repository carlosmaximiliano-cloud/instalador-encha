"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Eye, EyeOff, CheckCircle2, Loader2, AlertCircle } from "lucide-react";
import { LicensePairing } from "./license-pairing";
import { SuportePanel } from "./suporte-panel";
import { useDict } from "@/lib/i18n/use-dict";
import { installWizardText } from "./install-wizard.i18n";
import { useLocale } from "@/components/locale-provider";
import { falhasDoCampo, mensagens, type RegraCampo } from "@/lib/validacao-campos";
import { opcoesDePais } from "@/lib/paises";
// Só o tipo: o componente cliente não puxa zod nem node.
import type { EstadoDns } from "@/lib/dns-check";

// Espera depois da última tecla antes de consultar o DNS do domínio digitado.
export const ATRASO_VERIFICACAO_DNS_MS = 800;

type AvisoDns = Extract<EstadoDns, "nao_aponta" | "nao_resolve">;

type Field = {
  name: string;
  label: string;
  kind: string;
  placeholder?: string;
  helpText?: string;
  sensitive?: boolean;
  optional?: boolean;
  default?: string | boolean;
  group?: string;
  regra?: RegraCampo;
};

// Sem `group`: o servidor traduz o grupo dos campos por idioma mas nunca
// traduziu o do pareamento, então comparar os dois nomes não batia em EN/ES
// e o card sumia. O lugar do card é decidido pelo campo (ver grupoDoPareamento).
type PairingSpecUI = { targetField: string; sessionField: string };

type StackMeta = {
  id: string;
  name: string;
  description: string;
  fields: Field[];
  postInstallNotes?: string[];
  pairing?: PairingSpecUI | null;
};

type Props = {
  stack: StackMeta;
  open: boolean;
  onClose: () => void;
  onInstalled?: () => void;
  csrfToken: string;
  swarmCtx: { networkName: string; serverName: string; email: string };
};

type RevealSecret = { name: string; label?: string; value: string };

type ErrorState = { kind: "error"; message: string; reason?: string; httpStatus?: number };

type InstallState =
  | { kind: "form" }
  | { kind: "installing" }
  | {
      kind: "success";
      accessUrl?: string;
      setupUrl?: string;
      notes: string[];
      revealSecrets: RevealSecret[];
      aviso?: string;
      // Valores dos campos de domínio que tinham aviso de DNS no envio.
      dominiosSemDns: string[];
    }
  | ErrorState
  // Suporte embutido no wizard (ver suporte-panel.tsx) — `voltarPara` guarda
  // pra onde "Voltar"/"Fechar" devem devolver o usuário: o formulário (link
  // do rodapé, sem erro ainda) ou a MESMA tela de erro que o trouxe aqui
  // (botão "Falar com o suporte"), com a mensagem intacta.
  | { kind: "suporte"; contextoErro?: string; voltarPara: { kind: "form" } | ErrorState };

export function InstallWizard({ stack, open, onClose, onInstalled, csrfToken, swarmCtx }: Props) {
  const t = useDict(installWizardText);
  const { locale } = useLocale();
  const [state, setState] = useState<InstallState>({ kind: "form" });
  const [showSecrets, setShowSecrets] = useState<Record<string, boolean>>({});
  // Erros que o servidor devolveu para campos SEM input neste formulário (ex.:
  // chave_licenca, injetada pelo servidor): nunca somem calados.
  const [erroFormulario, setErroFormulario] = useState<{ campo: string; mensagens: string[] }[]>([]);
  // Aviso de DNS por campo de domínio (nome do campo -> código do estado; o
  // texto sai de installWizardText na hora de renderizar). Só avisa: nunca
  // entra em camposPendentes nem no `disabled` do Instalar.
  const [avisosDns, setAvisosDns] = useState<Record<string, AvisoDns>>({});
  const contadorDns = useRef<Record<string, number>>({});
  const timersDns = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const ultimoDns = useRef<Record<string, string>>({});
  const form = useForm<Record<string, unknown>>({
    mode: "all",
    defaultValues: Object.fromEntries(
      stack.fields.map((f) => [f.name, f.default ?? (f.kind === "checkbox" ? false : "")])
    ),
  });

  useEffect(() => {
    if (!open) setState({ kind: "form" });
  }, [open]);

  // vendas S2 — stack com pareamento: pergunta ao painel se a licença Grátis
  // sai sozinha na instalação (release >= versão mínima). Até a resposta, nem
  // o card de pareamento é montado (ele abriria uma sessão no Console à toa)
  // nem o Instalar é liberado. Falha ou resposta estranha = pareamento.
  const [modoLicenca, setModoLicenca] = useState<"verificando" | "gratis_automatico" | "pareamento">(
    stack.pairing ? "verificando" : "pareamento"
  );
  useEffect(() => {
    if (!stack.pairing || !open) return;
    let vivo = true;
    setModoLicenca("verificando");
    (async () => {
      let modo: "gratis_automatico" | "pareamento" = "pareamento";
      try {
        const res = await fetch(`/api/stacks/${encodeURIComponent(stack.id)}/licenca`);
        if (res?.ok && (await res.json())?.modo === "gratis_automatico") modo = "gratis_automatico";
      } catch {
        /* cai no pareamento */
      }
      if (vivo) setModoLicenca(modo);
    })();
    return () => {
      vivo = false;
    };
  }, [stack.id, stack.pairing, open]);
  const pareamentoAtivo = !!stack.pairing && modoLicenca === "pareamento";
  // Seletor de país: 249 nomes por Intl.DisplayNames + ordenação — uma vez por
  // idioma, não a cada render (o formulário re-renderiza a cada tecla).
  const opcoesPais = useMemo(() => opcoesDePais(locale), [locale]);

  // Ao desmontar, nenhuma consulta agendada pode disparar.
  useEffect(() => {
    const timers = timersDns.current;
    return () => {
      for (const timer of Object.values(timers)) clearTimeout(timer);
    };
  }, []);

  const groups = Array.from(new Set(stack.fields.map((f) => f.group ?? t.defaultGroup)));

  // O card de pareamento vai no grupo do campo que ele preenche à mão
  // (targetField = a chave de licença) — o nome do grupo já chega traduzido
  // no idioma da tela, então é a única referência que vale em pt/en/es.
  // Se nenhum campo casar (stack mal configurada), cai no primeiro grupo:
  // o card nunca pode sumir, senão o botão Instalar (semLicenca) trava sem
  // saída.
  const grupoDoPareamento = stack.pairing
    ? (() => {
        const alvo = stack.fields.find((f) => f.name === stack.pairing!.targetField);
        return alvo ? (alvo.group ?? t.defaultGroup) : groups[0];
      })()
    : undefined;

  // Stack com pareamento de licença: sem sessão confirmada (sessionField) nem
  // chave colada à mão (targetField) o schema do servidor recusa o install, e
  // o usuário só via um "Falha na instalação" genérico. Bloqueia o botão em
  // vez de deixar chegar lá. form.watch re-renderiza quando o pareamento
  // confirma (LicensePairing faz form.setValue no sessionField).
  const semLicenca =
    !!stack.pairing &&
    modoLicenca !== "gratis_automatico" &&
    !form.watch(stack.pairing.sessionField) &&
    !form.watch(stack.pairing.targetField);

  // Campos que a mesma regra pura do servidor (validacao-campos.ts) recusaria.
  // Derivado de forma SÍNCRONA de form.watch — não de formState.isValid, que é
  // assíncrono e nasce false (o botão nasceria desabilitado no primeiro render).
  const camposPendentes = stack.fields.filter((f) => falhasDoCampo(f, form.watch(f.name)).length > 0);
  const erros = form.formState.errors;

  function cancelarTimerDns(nome: string) {
    clearTimeout(timersDns.current[nome]);
    delete timersDns.current[nome];
  }

  // Consulta o DNS do valor e decide o aviso. Só a resposta da consulta mais
  // recente do campo vale; falha da rota, corpo estranho e rejeição do fetch
  // nunca viram aviso, nunca abrem a tela de falha e nunca mexem no botão.
  async function verificarDominio(nome: string, valor: string) {
    const seq = (contadorDns.current[nome] = (contadorDns.current[nome] ?? 0) + 1);
    ultimoDns.current[nome] = valor;
    let estado: unknown;
    try {
      const res = await fetch(`/api/dns/verificar?dominio=${encodeURIComponent(valor)}`);
      if (res.ok) estado = (await res.json())?.estado;
    } catch {
      /* consulta de cortesia: falha calada */
    }
    if (contadorDns.current[nome] !== seq) return; // resposta atrasada
    setAvisosDns((prev) => {
      const copia = { ...prev };
      if (estado === "nao_aponta" || estado === "nao_resolve") copia[nome] = estado;
      else delete copia[nome];
      return copia;
    });
  }

  // Ao digitar: invalida a consulta em voo, esquece o último valor consultado
  // e agenda uma nova depois da última tecla. O aviso já visível fica até a
  // próxima resposta válida; campo esvaziado apaga na hora e não consulta.
  function aoDigitarDominio(nome: string) {
    const valor = String(form.getValues(nome) ?? "");
    cancelarTimerDns(nome);
    contadorDns.current[nome] = (contadorDns.current[nome] ?? 0) + 1;
    delete ultimoDns.current[nome];
    if (valor.trim() === "") {
      setAvisosDns((prev) => {
        if (!(nome in prev)) return prev;
        const copia = { ...prev };
        delete copia[nome];
        return copia;
      });
      return;
    }
    timersDns.current[nome] = setTimeout(() => {
      delete timersDns.current[nome];
      void verificarDominio(nome, valor);
    }, ATRASO_VERIFICACAO_DNS_MS);
  }

  // Ao sair do campo: consulta na hora (cancelando o debounce), a não ser que
  // o valor seja o da última consulta deste campo.
  function aoSairDominio(nome: string) {
    const valor = String(form.getValues(nome) ?? "");
    cancelarTimerDns(nome);
    if (valor.trim() === "") return;
    if (ultimoDns.current[nome] === valor) return;
    void verificarDominio(nome, valor);
  }

  function regrasDoCampo(f: Field) {
    const base = {
      validate: (v: unknown) => {
        const m = mensagens(falhasDoCampo(f, v), locale);
        return m.length ? m.join(" · ") : true;
      },
    };
    if (f.kind !== "domain") return base;
    return { ...base, onChange: () => aoDigitarDominio(f.name), onBlur: () => aoSairDominio(f.name) };
  }

  async function onSubmit(rawValues: Record<string, unknown>) {
    // Lembrete da tela de sucesso: quais domínios tinham aviso de DNS agora.
    const dominiosSemDns = stack.fields
      .filter((f) => f.kind === "domain" && avisosDns[f.name])
      .map((f) => String(rawValues[f.name]));
    for (const nome of Object.keys(timersDns.current)) cancelarTimerDns(nome);
    setErroFormulario([]);
    setState({ kind: "installing" });
    // Campos opcionais deixados em branco chegam como "" (default do form),
    // não undefined — e "" falha validação de z.string().email().optional()
    // ou z.coerce.number().optional() no schema da stack (email vira
    // "Invalid email", port vira "Number must be greater than or equal to
    // 1", mesmo sendo opcional). JSON.stringify omite chaves `undefined`,
    // então convertê-las aqui faz o campo realmente sumir do payload.
    const values = { ...rawValues };
    for (const f of stack.fields) {
      if (f.optional && values[f.name] === "") {
        values[f.name] = undefined;
      }
    }
    try {
      const res = await fetch("/api/stacks", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrfToken },
        body: JSON.stringify({ stackId: stack.id, values, swarmCtx }),
      });
      const data = await res.json();
      if (!res.ok && data.error === "campos_invalidos" && Array.isArray(data.campos)) {
        // Erro de validação por campo (installer.ts): a pessoa continua no
        // formulário, com os valores digitados e a mensagem embaixo do campo
        // certo — nada de tela de falha genérica.
        setState({ kind: "form" });
        const semInput: { campo: string; mensagens: string[] }[] = [];
        for (const item of data.campos as { campo: string; mensagens: string[] }[]) {
          if (stack.fields.some((f) => f.name === item.campo)) {
            form.setError(item.campo, { type: "server", message: item.mensagens.join(" · ") });
          } else {
            semInput.push(item);
          }
        }
        setErroFormulario(semInput);
        return;
      }
      if (!res.ok) {
        // reason vem de statusForCause (installer.ts) quando a falha é do
        // lado do EnchaT (chave errada, Console fora do ar, timeout) —
        // ausente só em erro de validação/dependência do próprio painel.
        // Sem isto o card mostrava só a frase crua, sem nada pra copiar
        // pro suporte ou pra bater com o que apareceu nos logs do serviço.
        // Prefere data.message (já traduzida pelo servidor — ver
        // src/lib/api-error.ts) a data.error (o código estável).
        setState({
          kind: "error",
          message: data.message ?? data.error ?? t.falhaNaInstalacao,
          reason: data.reason,
          httpStatus: res.status,
        });
        return;
      }
      setState({
        kind: "success",
        accessUrl: data.accessUrl,
        setupUrl: data.setupUrl,
        notes: data.notes ?? [],
        revealSecrets: data.revealSecrets ?? [],
        aviso: data.aviso,
        dominiosSemDns,
      });
      onInstalled?.();
    } catch (e) {
      setState({ kind: "error", message: t.erroDeRede, reason: e instanceof Error ? e.message : undefined });
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t.instalarStack(stack.name)}</DialogTitle>
          <DialogDescription>{stack.description}</DialogDescription>
        </DialogHeader>

        {state.kind === "form" && (
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-6">
            {groups.map((g) => (
              <div key={g} className="space-y-3">
                <div className="text-xs uppercase tracking-wide text-muted-foreground font-semibold">{g}</div>
                {stack.pairing && grupoDoPareamento === g && modoLicenca === "verificando" && (
                  <p role="status" className="text-xs text-muted-foreground flex items-center gap-2">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    {t.verificandoLicenca}
                  </p>
                )}
                {stack.pairing && grupoDoPareamento === g && modoLicenca === "gratis_automatico" && (
                  <div role="status" className="rounded-md border border-primary/40 bg-primary/10 p-3 flex gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-primary mt-0.5" />
                    <p className="text-xs">{t.licencaGratisAutomatica}</p>
                  </div>
                )}
                {stack.pairing && grupoDoPareamento === g && pareamentoAtivo && (
                  <LicensePairing stackId={stack.id} csrfToken={csrfToken} spec={stack.pairing} form={form} />
                )}
                {stack.fields
                  .filter((f) => (f.group ?? t.defaultGroup) === g)
                  .map((f) => {
                    const isCheckbox = f.kind === "checkbox";
                    const erro = erros[f.name]?.message ? String(erros[f.name]?.message) : undefined;
                    const avisoDns = avisosDns[f.name];
                    const descritoPor = [erro ? `${f.name}-erro` : null, avisoDns ? `${f.name}-dns` : null]
                      .filter(Boolean)
                      .join(" ");
                    const erroProps = {
                      ...(erro ? { "aria-invalid": "true" as const } : {}),
                      ...(descritoPor ? { "aria-describedby": descritoPor } : {}),
                    };
                    const erroEl = erro ? (
                      <p id={`${f.name}-erro`} role="alert" className="text-xs text-destructive">
                        {erro}
                      </p>
                    ) : null;
                    if (isCheckbox) {
                      return (
                        <div key={f.name} className="space-y-1.5">
                          <label className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              {...form.register(f.name, regrasDoCampo(f))}
                              {...erroProps}
                              className="h-4 w-4 rounded border-input"
                            />
                            <span className="text-sm">{f.label}</span>
                          </label>
                          {erroEl}
                        </div>
                      );
                    }
                    if (f.kind === "country") {
                      // vendas S1 — seletor de país (UX.md › País): grupos
                      // "Mais usados" e "Todos os países", nomes por
                      // Intl.DisplayNames no idioma da tela. Valor = ISO-2 exato.
                      const opcoes = opcoesPais;
                      return (
                        <div key={f.name} className="space-y-1.5">
                          <Label htmlFor={f.name}>{f.label}</Label>
                          <select
                            id={f.name}
                            {...form.register(f.name, regrasDoCampo(f))}
                            {...erroProps}
                            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            <option value="">{t.paisEscolha}</option>
                            <optgroup label={t.paisMaisUsados}>
                              {opcoes.maisUsados.map((o) => (
                                <option key={`m-${o.codigo}`} value={o.codigo}>
                                  {o.nome}
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label={t.paisTodos}>
                              {opcoes.todos.map((o) => (
                                <option key={`t-${o.codigo}`} value={o.codigo}>
                                  {o.nome}
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          {erroEl}
                          {f.helpText && <p className="text-xs text-muted-foreground">{f.helpText}</p>}
                        </div>
                      );
                    }
                    const isPwd = f.kind === "password";
                    const show = showSecrets[f.name];
                    return (
                      <div key={f.name} className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <Label htmlFor={f.name}>
                            {f.label}
                            {f.sensitive && <Badge variant="warning" className="ml-2">{t.sensivel}</Badge>}
                          </Label>
                          {isPwd && (
                            <button
                              type="button"
                              onClick={() => setShowSecrets((s) => ({ ...s, [f.name]: !s[f.name] }))}
                              className="text-muted-foreground hover:text-foreground"
                              aria-label={show ? t.esconder : t.mostrar}
                            >
                              {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                            </button>
                          )}
                        </div>
                        <Input
                          id={f.name}
                          type={isPwd && !show ? "password" : f.kind === "email" ? "email" : f.kind === "port" ? "number" : "text"}
                          placeholder={f.placeholder}
                          autoComplete={isPwd ? "new-password" : "off"}
                          {...form.register(f.name, regrasDoCampo(f))}
                          {...erroProps}
                        />
                        {erroEl}
                        {avisoDns && (
                          <p id={`${f.name}-dns`} role="status" className="text-xs text-amber-500">
                            {avisoDns === "nao_resolve" ? t.dnsNaoResolve : t.dnsNaoAponta}
                          </p>
                        )}
                        {f.helpText && <p className="text-xs text-muted-foreground">{f.helpText}</p>}
                      </div>
                    );
                  })}
              </div>
            ))}
            {erroFormulario.length > 0 && (
              <div id="erro-formulario" role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 space-y-1">
                <p className="text-xs font-semibold text-destructive">{t.servidorRecusouDados}</p>
                <ul className="text-xs text-destructive space-y-0.5">
                  {erroFormulario.map((e) => (
                    <li key={e.campo}>
                      <span className="font-mono">{e.campo}</span> <span>{e.mensagens.join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-4 border-t">
              <Button type="button" variant="outline" onClick={onClose}>{t.cancelar}</Button>
              <Button type="submit" disabled={semLicenca || camposPendentes.length > 0}>{t.instalar}</Button>
            </div>
            {camposPendentes.length > 0 && (
              <p className="text-xs text-muted-foreground text-right">{t.corrijaCamposParaInstalar}</p>
            )}
            {semLicenca && <p className="text-xs text-muted-foreground text-right">{t.concluaLicencaParaInstalar}</p>}
            <button
              type="button"
              onClick={() => setState({ kind: "suporte", voltarPara: { kind: "form" } })}
              className="text-xs text-muted-foreground hover:text-foreground underline block mx-auto"
            >
              {t.ajudaAntesDeInstalar}
            </button>
          </form>
        )}

        {state.kind === "installing" && (
          <div className="py-12 flex flex-col items-center gap-3 text-center">
            <Loader2 className="h-12 w-12 animate-spin text-primary" />
            <p className="text-sm text-muted-foreground">{t.implantandoNoSwarm}</p>
          </div>
        )}

        {state.kind === "success" && (
          <div className="py-8 space-y-4 text-center">
            <CheckCircle2 className="h-14 w-14 text-emerald-400 mx-auto" />
            <h3 className="text-xl font-semibold">{t.stackImplantada}</h3>
            {state.accessUrl && (
              <a
                href={state.accessUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block text-primary hover:underline"
              >
                {state.accessUrl}
              </a>
            )}
            {state.dominiosSemDns.length > 0 && (
              <div
                id="lembrete-dns"
                role="status"
                className="max-w-md mx-auto text-left rounded-md border border-amber-500/40 bg-amber-500/10 p-3 flex gap-2"
              >
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
                <p className="text-xs text-amber-500">{t.lembreteDnsHttps(state.dominiosSemDns.join(", "))}</p>
              </div>
            )}
            {/* Link de primeiro acesso (ex.: EnchaT ?setup=<token>) — cria o
                administrador. Carrega segredo, então só vive neste useState,
                igual aos revealSecrets abaixo. */}
            {state.setupUrl && (
              <div className="max-w-md mx-auto text-left space-y-2 rounded-md border border-primary/40 bg-primary/10 p-3">
                <Label className="text-xs font-semibold">{t.linkPrimeiroAcesso}</Label>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={state.setupUrl}
                    className="font-mono text-xs"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => navigator.clipboard.writeText(state.setupUrl!)}
                  >
                    {t.copiar}
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">{t.linkPrimeiroAcessoNota}</p>
              </div>
            )}
            {state.revealSecrets.length > 0 && (
              <div className="max-w-md mx-auto text-left space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="text-xs font-semibold text-amber-500">
                  {t.copiarAgoraAviso}
                </p>
                {state.revealSecrets.map((s) => (
                  <div key={s.name} className="space-y-1">
                    <Label className="text-xs">{s.label ?? s.name}</Label>
                    <div className="flex gap-2">
                      <Input readOnly value={s.value} className="font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => navigator.clipboard.writeText(s.value)}
                      >
                        {t.copiar}
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
            {state.notes.length > 0 && (
              <ul className="text-sm text-muted-foreground space-y-1 max-w-md mx-auto text-left">
                {state.notes.map((n, i) => (
                  <li key={i}>• {n}</li>
                ))}
              </ul>
            )}
            {state.aviso && (
              <div className="max-w-md mx-auto text-left rounded-md border border-amber-500/40 bg-amber-500/10 p-3 flex gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
                <p className="text-xs text-amber-500">{state.aviso}</p>
              </div>
            )}
            <div className="flex gap-2 justify-center">
              {state.accessUrl ? (
                <>
                  {/* Abre em nova aba SEM fechar o modal — os segredos acima
                      (ex.: enchat_master_key) só existem neste useState e
                      somem quando o componente desmonta; fechar junto do
                      clique destruiria o que o aviso pede pra copiar antes.
                      "Fechar" continua disponível ao lado, e Esc/clique fora/✕
                      já cobrem quem só quer sair.
                      Com setupUrl (EnchaT), o botão abre o link COM o token de
                      primeiro acesso: o accessUrl limpo levava à tela bloqueada
                      "criar o primeiro acesso exige o link de configuração". */}
                  <Button asChild>
                    <a href={state.setupUrl ?? state.accessUrl} target="_blank" rel="noopener noreferrer">
                      {t.abrirStack(stack.name)}
                    </a>
                  </Button>
                  <Button variant="outline" onClick={onClose}>{t.fechar}</Button>
                </>
              ) : (
                // 3 stacks (postgres/mysql/redis) não expõem accessUrl —
                // headless, sem porta pública. Fallback pro botão único de sempre.
                <Button onClick={onClose}>{t.fechar}</Button>
              )}
            </div>
          </div>
        )}

        {state.kind === "error" && (
          <div className="py-8 space-y-4 text-center">
            <AlertCircle className="h-14 w-14 text-destructive mx-auto" />
            <h3 className="text-xl font-semibold">{t.falhaNaInstalacao}</h3>
            <p className="text-sm text-muted-foreground">{state.message}</p>
            {state.reason && (
              <Badge variant="outline" className="font-mono text-xs">
                {state.reason}
                {state.httpStatus ? ` · HTTP ${state.httpStatus}` : ""}
              </Badge>
            )}
            <div className="flex gap-2 justify-center">
              <Button
                variant="outline"
                onClick={() =>
                  navigator.clipboard.writeText(
                    [
                      `${t.detalheStack}: ${stack.id}`,
                      `${t.detalheMensagem}: ${state.message}`,
                      state.reason ? `${t.detalheCausa}: ${state.reason}` : null,
                      state.httpStatus ? `HTTP: ${state.httpStatus}` : null,
                    ]
                      .filter(Boolean)
                      .join("\n")
                  )
                }
              >
                {t.copiarDetalhes}
              </Button>
              <Button variant="outline" onClick={() => setState({ kind: "form" })}>{t.tentarDeNovo}</Button>
              <Button
                variant="outline"
                onClick={() =>
                  setState({
                    kind: "suporte",
                    contextoErro: [
                      `${t.detalheStack}: ${stack.id}`,
                      `${t.detalheMensagem}: ${state.message}`,
                      state.reason ? `${t.detalheCausa}: ${state.reason}` : null,
                      state.httpStatus ? `HTTP: ${state.httpStatus}` : null,
                    ]
                      .filter(Boolean)
                      .join("\n"),
                    voltarPara: state,
                  })
                }
              >
                {t.falarComSuporte}
              </Button>
              <Button onClick={onClose}>{t.fechar}</Button>
            </div>
          </div>
        )}

        {state.kind === "suporte" && (
          <SuportePanel
            stackId={stack.id}
            csrfToken={csrfToken}
            contextoErro={state.contextoErro}
            onVoltar={() => setState(state.voltarPara)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
