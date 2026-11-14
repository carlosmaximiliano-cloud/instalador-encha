"use client";
import { useEffect, useState } from "react";
import { MessageCircle, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useDict } from "@/lib/i18n/use-dict";
import { pinfyButtonText } from "./pinfy-button.i18n";

type Estado = { instalado: boolean; licenca: string };
type Oferta = "lendo" | "sim" | "nao";
type Pareamento = { estado: string; codigo?: string | null; waLink?: string | null };

// Só no card do encha-tracker. Nada de segredo, chave nem fingerprint passa por aqui: a rota devolve só
// o estado (instalado, licença) e, no pareamento, o código e o link de exibição do Console.
export function PinfyButton({ stackId }: { stackId: string }) {
  const t = useDict(pinfyButtonText);
  const [aberto, setAberto] = useState(false);
  const [csrf, setCsrf] = useState("");
  const [estado, setEstado] = useState<Estado | null>(null);
  const [pareamento, setPareamento] = useState<Pareamento | null>(null);
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [resultado, setResultado] = useState<"" | "ok" | "de-novo" | "desinstalado">("");
  const [aguardando, setAguardando] = useState(false);
  // O botão só existe quando há o que fazer: plugin instalado (desinstalar) ou disponível (instalar). O
  // servidor decide (Tracker que entende o plugin e release publicada no Console); na dúvida, não aparece.
  const [oferta, setOferta] = useState<Oferta>("lendo");

  useEffect(() => {
    let cancelado = false;
    fetch(`/api/stacks/${stackId}/pinfy`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => !cancelado && setOferta(j && (j.instalado === true || j.disponivel === true) ? "sim" : "nao"))
      .catch(() => !cancelado && setOferta("nao"));
    return () => {
      cancelado = true;
    };
  }, [stackId]);

  useEffect(() => {
    if (!aberto) return;
    setEstado(null);
    setErro("");
    setResultado("");
    setAguardando(false);
    let cancelado = false;
    fetch("/api/csrf")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d?.token && !cancelado && setCsrf(d.token))
      .catch(() => {});
    fetch(`/api/stacks/${stackId}/pinfy`)
      .then(async (r) => {
        const j = await r.json().catch(() => null);
        if (cancelado) return;
        if (!r.ok) setErro(j?.message ?? t.genericError);
        else setEstado({ instalado: j.instalado === true, licenca: String(j.licenca ?? "") });
      })
      .catch(() => !cancelado && setErro(t.networkError));
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, stackId]);

  async function enviar(acao: "parear" | "instalar" | "desinstalar") {
    if (!csrf || ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      const r = await fetch(`/api/stacks/${stackId}/pinfy`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
        body: JSON.stringify({ acao }),
      });
      const j = await r.json().catch(() => null);
      if (acao === "parear") {
        if (!r.ok) setErro(j?.message ?? t.genericError);
        else setPareamento({ estado: String(j.estado ?? ""), codigo: j.codigo, waLink: j.waLink });
        return;
      }
      if (r.status === 202) {
        setAguardando(true);
        return;
      }
      if (!r.ok) {
        setErro(j?.message ?? (j?.estado ? t.pairingFailed : t.genericError));
        return;
      }
      setResultado(acao === "desinstalar" ? "desinstalado" : j?.reinstalacao ? "de-novo" : "ok");
    } catch {
      setErro(t.networkError);
    } finally {
      setOcupado(false);
    }
  }

  const precisaParear = estado?.licenca === "sem_chave";

  if (oferta !== "sim") return null;

  return (
    <>
      <Button className="w-full" variant="secondary" onClick={() => setAberto(true)}>
        <MessageCircle className="h-4 w-4 mr-2" />
        {t.btn}
      </Button>
      <Dialog open={aberto} onOpenChange={(o) => !ocupado && setAberto(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.title}</DialogTitle>
            <DialogDescription>{t.intro}</DialogDescription>
          </DialogHeader>

          {!estado && !erro && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" />
              {t.loading}
            </div>
          )}

          {estado?.instalado && !resultado && (
            <div className="space-y-3 text-sm">
              <div className="rounded-md bg-success-soft px-3 py-2">{t.installed}</div>
              <div className="text-xs opacity-80">{t.keepsData}</div>
              <Button variant="secondary" disabled={ocupado} onClick={() => enviar("desinstalar")}>
                {ocupado ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin mr-2" />
                    {t.uninstalling}
                  </>
                ) : (
                  t.uninstall
                )}
              </Button>
            </div>
          )}

          {estado && !estado.instalado && !resultado && (
            <div className="space-y-3 text-sm">
              {precisaParear && !pareamento && <div>{t.needPairing}</div>}
              {pareamento && (
                <div className="space-y-1">
                  {pareamento.codigo ? <div>{t.pairingCode(pareamento.codigo)}</div> : null}
                  {pareamento.waLink ? (
                    <a className="underline" href={pareamento.waLink} target="_blank" rel="noopener noreferrer">
                      {t.pairingLink}
                    </a>
                  ) : null}
                </div>
              )}
              {aguardando && <div className="text-xs opacity-80">{t.waiting}</div>}
              <div className="flex gap-2">
                {precisaParear && !pareamento && (
                  <Button variant="primary" disabled={ocupado} onClick={() => enviar("parear")}>
                    {t.pair}
                  </Button>
                )}
                {(!precisaParear || pareamento) && (
                  <Button variant="primary" disabled={ocupado} onClick={() => enviar("instalar")}>
                    {ocupado ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        {t.installing}
                      </>
                    ) : (
                      t.install
                    )}
                  </Button>
                )}
              </div>
            </div>
          )}

          {resultado && <div className="rounded-md bg-success-soft px-3 py-2 text-sm">{resultado === "desinstalado" ? t.uninstalled : resultado === "de-novo" ? t.doneAgain : t.done}</div>}
          {erro && <div className="rounded-md bg-destructive-soft text-destructive px-3 py-2 text-xs">{erro}</div>}
          <div className="flex justify-end">
            <Button variant="secondary" disabled={ocupado} onClick={() => setAberto(false)}>
              {t.close}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
