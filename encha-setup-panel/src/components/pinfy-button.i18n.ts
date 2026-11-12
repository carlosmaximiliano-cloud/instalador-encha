import type { Locale } from "@/lib/locale-shared";

export type PinfyButtonText = {
  btn: string;
  title: string;
  intro: string;
  loading: string;
  installed: string;
  needPairing: string;
  pair: string;
  pairingCode: (codigo: string) => string;
  pairingLink: string;
  waiting: string;
  pairingFailed: string;
  install: string;
  installing: string;
  uninstall: string;
  uninstalling: string;
  uninstalled: string;
  keepsData: string;
  done: string;
  doneAgain: string;
  close: string;
  networkError: string;
  genericError: string;
};

export const pinfyButtonText: Record<Locale, PinfyButtonText> = {
  pt: {
    btn: "Instalar WhatsApp",
    title: "Instalar o WhatsApp no Encha Tracker",
    intro:
      "Adiciona o serviço de WhatsApp (Pinfy) à sua stack. Ele só fala com o Tracker pela rede interna e usa a licença do WhatsApp. Seus dados do Tracker não são alterados.",
    loading: "Lendo o estado…",
    installed: "O WhatsApp já está instalado nesta stack.",
    needPairing: "Falta parear a licença do WhatsApp com esta instalação.",
    pair: "Parear a licença",
    pairingCode: (codigo) => `Código de pareamento: ${codigo}`,
    pairingLink: "Abrir o WhatsApp para confirmar",
    waiting: "Aguardando a confirmação do pareamento. Depois de confirmar, clique em Instalar.",
    pairingFailed: "O pareamento não foi concluído. Gere um novo código.",
    install: "Instalar",
    installing: "Instalando…",
    uninstall: "Desinstalar",
    uninstalling: "Desinstalando…",
    uninstalled: "WhatsApp desinstalado. Suas chaves e seus dados foram mantidos.",
    keepsData: "Desinstalar tira só o serviço do WhatsApp; os dados do Tracker e as chaves ficam, para reinstalar sem perder o pareamento.",
    done: "WhatsApp instalado.",
    doneAgain: "WhatsApp reinstalado com as chaves que já existiam.",
    close: "Fechar",
    networkError: "Falha de rede. Tente de novo.",
    genericError: "Não foi possível concluir.",
  },
  en: {
    btn: "Install WhatsApp",
    title: "Install WhatsApp on Encha Tracker",
    intro:
      "Adds the WhatsApp service (Pinfy) to your stack. It only talks to the Tracker over the internal network and uses the WhatsApp license. Your Tracker data is not changed.",
    loading: "Reading the state…",
    installed: "WhatsApp is already installed on this stack.",
    needPairing: "The WhatsApp license still needs to be paired with this installation.",
    pair: "Pair the license",
    pairingCode: (codigo) => `Pairing code: ${codigo}`,
    pairingLink: "Open WhatsApp to confirm",
    waiting: "Waiting for the pairing confirmation. After confirming, click Install.",
    pairingFailed: "Pairing was not completed. Generate a new code.",
    install: "Install",
    installing: "Installing…",
    uninstall: "Uninstall",
    uninstalling: "Uninstalling…",
    uninstalled: "WhatsApp uninstalled. Your keys and data were kept.",
    keepsData: "Uninstalling only removes the WhatsApp service; Tracker data and keys stay, so you can reinstall without losing the pairing.",
    done: "WhatsApp installed.",
    doneAgain: "WhatsApp reinstalled with the keys that already existed.",
    close: "Close",
    networkError: "Network error. Try again.",
    genericError: "Could not complete.",
  },
  es: {
    btn: "Instalar WhatsApp",
    title: "Instalar WhatsApp en Encha Tracker",
    intro:
      "Añade el servicio de WhatsApp (Pinfy) a su stack. Solo habla con el Tracker por la red interna y usa la licencia de WhatsApp. Los datos de su Tracker no se modifican.",
    loading: "Leyendo el estado…",
    installed: "WhatsApp ya está instalado en este stack.",
    needPairing: "Falta emparejar la licencia de WhatsApp con esta instalación.",
    pair: "Emparejar la licencia",
    pairingCode: (codigo) => `Código de emparejamiento: ${codigo}`,
    pairingLink: "Abrir WhatsApp para confirmar",
    waiting: "Esperando la confirmación del emparejamiento. Tras confirmar, haga clic en Instalar.",
    pairingFailed: "El emparejamiento no se completó. Genere un nuevo código.",
    install: "Instalar",
    installing: "Instalando…",
    uninstall: "Desinstalar",
    uninstalling: "Desinstalando…",
    uninstalled: "WhatsApp desinstalado. Sus claves y datos se conservaron.",
    keepsData: "Desinstalar solo quita el servicio de WhatsApp; los datos del Tracker y las claves se conservan, para reinstalar sin perder el emparejamiento.",
    done: "WhatsApp instalado.",
    doneAgain: "WhatsApp reinstalado con las claves que ya existían.",
    close: "Cerrar",
    networkError: "Error de red. Inténtelo de nuevo.",
    genericError: "No fue posible completar.",
  },
};
