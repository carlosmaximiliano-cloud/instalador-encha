#!/bin/bash
# vendas S1 (plano "Vendas unificadas pela Cakto"): o país da instalação é
# escolhido no formulário de cada produto no painel, NUNCA no início da CLI
# (que pergunta só o idioma — decisão de 04/12/2026, menos fricção). A CLI só
# grava /root/dados_vps/encha_pais quando ENCHA_PAIS vem do ambiente com um
# código válido (o painel lê o mesmo diretório em /app/vps-context como
# sugestão). Roda as funções REAIS extraídas de main.sh, gravando num
# diretório temporário (ENCHA_DADOS_VPS_DIR) — nunca em /root.
#
# Contrato: contrato/vendas-v1 (repo ENCHAT) — país válido = um dos 249 códigos
# ISO 3166-1 alfa-2 de vetores.json (normalizacao.pais.validos), exatamente em
# maiúsculas.
#
# Roda com: bash tests/test-pais-instalacao.sh
set -u
cd "$(dirname "$0")/.." || exit 1

falhas=0
falha() { echo "❌ FALHOU: $1"; falhas=$((falhas + 1)); }
ok() { echo "✅ $1"; }
assert_eq() {
  if [ "$2" != "$3" ]; then falha "$1 (esperado='$2' obtido='$3')"; else ok "$1"; fi
}

# SHA-256 da lista de vetores.json (vendas/contrato, 03/12/2026), códigos
# unidos por vírgula na ordem do arquivo (alfabética). A lista não é copiada
# para cá a partir do contrato: este hash prova que a cópia do instalador é
# a mesma.
SHA_LISTA_CONTRATO="1e05631f6e613a0c8a7174d385daf8e92426f673fcb49fb791ef06e61c83e16f"

lista_linha="$(grep -E '^ENCHA_PAISES_VALIDOS=' main.sh)"
if [ -z "$lista_linha" ]; then
  falha "main.sh define ENCHA_PAISES_VALIDOS"
else
  eval "$lista_linha"
  n="$(echo "$ENCHA_PAISES_VALIDOS" | wc -w | tr -d ' ')"
  assert_eq "lista do instalador tem 249 países" "249" "$n"
  sha="$(echo "$ENCHA_PAISES_VALIDOS" | tr -s ' ' '\n' | grep -v '^$' | paste -sd, - | tr -d '\n' | shasum -a 256 2>/dev/null | cut -d' ' -f1)"
  [ -z "$sha" ] && sha="$(echo "$ENCHA_PAISES_VALIDOS" | tr -s ' ' '\n' | grep -v '^$' | paste -sd, - | tr -d '\n' | sha256sum | cut -d' ' -f1)"
  assert_eq "lista do instalador = vetores.json do contrato (sha256)" "$SHA_LISTA_CONTRATO" "$sha"
fi

extraidas="$(mktemp)"
dados="$(mktemp -d)"
trap 'rm -rf "$extraidas" "$dados"' EXIT
awk '
  /^ENCHA_PAISES_VALIDOS=/ { print; next }
  /^pais_valido\(\) \{/ { capturando=1 }
  /^salvar_pais_escolhido\(\) \{/ { capturando=1 }
  capturando { print }
  capturando && /^\}/ { capturando=0; print "" }
' main.sh > "$extraidas"

for fn in pais_valido salvar_pais_escolhido; do
  if ! grep -q "^$fn() {" "$extraidas"; then
    falha "main.sh define $fn()"
  fi
done
if [ "$falhas" -gt 0 ]; then
  echo "$falhas teste(s) falharam."
  exit 1
fi

# t() falso: devolve a chave (o texto real é do catálogo MSG_*; aqui só o fluxo importa).
t() { printf '%s' "$1"; }
roxo=""; reset=""; negrito=""; ciano=""; amarelo=""; vermelho=""
# shellcheck source=/dev/null
source "$extraidas"
export ENCHA_DADOS_VPS_DIR="$dados"

# --- pais_valido: casos de normalizacao.pais.casos do contrato ---
for c in BR PT US GB; do
  if pais_valido "$c"; then ok "pais_valido $c"; else falha "pais_valido $c deveria ser válido"; fi
done
for c in br " BR" "BR " "*" XX UK BRA ""; do
  if pais_valido "$c"; then falha "pais_valido '$c' deveria ser inválido"; else ok "pais_valido '$c' inválido"; fi
done

# --- salvar_pais_escolhido ---
ENCHA_PAIS="AO"; salvar_pais_escolhido
assert_eq "salvar grava encha_pais" "AO" "$(cat "$dados/encha_pais" 2>/dev/null)"
rm -f "$dados/encha_pais"
ENCHA_PAIS="xx"; salvar_pais_escolhido
if [ -e "$dados/encha_pais" ]; then falha "país inválido nunca é gravado"; else ok "país inválido nunca é gravado"; fi

# --- fluxo principal: o início pergunta SÓ o idioma ---
if grep -qE '^[[:space:]]*escolher_pais\b|^escolher_pais\(\)' main.sh; then
  falha "main.sh não pergunta o país no início (o país fica no formulário do painel)"
else
  ok "main.sh não pergunta o país no início (o país fica no formulário do painel)"
fi
if grep -qE '^MSG_(PT|EN|ES)\[pais_' main.sh; then
  falha "main.sh não tem mais os textos da pergunta de país"
else
  ok "main.sh não tem mais os textos da pergunta de país"
fi
l_idioma="$(grep -n '^salvar_idioma_escolhido$' main.sh | head -1 | cut -d: -f1)"
l_salva="$(grep -n '^salvar_pais_escolhido$' main.sh | head -1 | cut -d: -f1)"
l_aviso="$(grep -n '^aviso_legal$' main.sh | head -1 | cut -d: -f1)"
if [ -n "$l_idioma" ] && [ -n "$l_salva" ] && [ -n "$l_aviso" ] \
  && [ "$l_salva" -gt "$l_idioma" ] && [ "$l_aviso" -gt "$l_salva" ]; then
  ok "main.sh grava o ENCHA_PAIS do ambiente depois do idioma e antes do aviso legal"
else
  falha "ordem idioma -> salvar país -> aviso_legal em main.sh (idioma=$l_idioma salva=$l_salva aviso=$l_aviso)"
fi

echo ""
if [ "$falhas" -eq 0 ]; then
  echo "Todos os testes do país da instalação passaram."
  exit 0
fi
echo "$falhas teste(s) falharam."
exit 1
