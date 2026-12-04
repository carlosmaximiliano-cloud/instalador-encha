#!/bin/bash
# Log de acesso do Traefik sem segredo. O formato padrão (CLF) gravava a linha
# do request com caminho e query em `docker logs`/Portainer — e os produtos do
# ecossistema carregam token na URL (/api/webhook/c/{id}/{token} e ?token= do
# Tracker, /api/vendas/in/{slug}/{token} do EnchaT). A correção é JSON com
# lista de permissão (fields.defaultmode=drop + names.X=keep) e cabeçalhos em
# drop. Este teste garante que:
#   1. as duas funções que instalam o Traefik no secondary.sh
#      (ferramenta_traefik_e_portainer e instalar_traefik_e_portainer) e o
#      TRAEFIK_ACCESSLOG_FLAGS do painel têm EXATAMENTE a mesma lista;
#   2. a lista tem format=json, fields.defaultmode=drop e
#      fields.headers.defaultmode=drop;
#   3. nenhuma flag reativa campo com caminho/query/cabeçalho (RequestPath,
#      RequestLine, RequestAddr, ClientUsername, headers.names.*), nem volta o
#      defaultmode para keep, nem volta ao formato common.
# Roda com: bash tests/test-traefik-accesslog.sh
set -u
cd "$(dirname "$0")/.." || exit 1
falhas=0
falha() { echo "❌ FALHOU: $1"; falhas=$((falhas + 1)); }
ok() { echo "✅ $1"; }

extrair_funcao() {
  awk -v alvo="$1" '
    $0 ~ "^" alvo "\\(\\) \\{$" { f = 1 }
    f { print }
    f && /^\}$/ { exit }
  ' secondary.sh
}

# Flags --accesslog* de um trecho, uma por linha, na ordem em que aparecem.
flags_de() { grep -oE '"--accesslog[^"]*"' | tr -d '"'; }

ts=encha-setup-panel/src/lib/stacks/traefik-portainer.ts
painel="$(awk '/^export const TRAEFIK_ACCESSLOG_FLAGS = \[/{f=1;next} f&&/^\]/{exit} f' "$ts" | flags_de)"
f1="$(extrair_funcao ferramenta_traefik_e_portainer | flags_de)"
f2="$(extrair_funcao instalar_traefik_e_portainer | flags_de)"

[ -n "$painel" ] || falha "TRAEFIK_ACCESSLOG_FLAGS não encontrado em $ts"
[ -n "$f1" ] || falha "ferramenta_traefik_e_portainer sem flags --accesslog"
[ -n "$f2" ] || falha "instalar_traefik_e_portainer sem flags --accesslog"

# Fora da lista do painel, o .ts não pode ter outra flag de accesslog.
fora="$(grep -n -- '--accesslog' "$ts" | grep -vE '^[0-9]+:[[:space:]]*(//|\*)' | grep -vE '^[0-9]+:  "--accesslog[^"]*",$')"
[ -z "$fora" ] || { falha "flag --accesslog fora de TRAEFIK_ACCESSLOG_FLAGS em $ts:"; echo "$fora"; }

if [ "$f1" = "$painel" ] && [ "$f2" = "$painel" ]; then
  ok "as 3 cópias (2 funções do secondary.sh + painel) têm a mesma lista"
else
  falha "as cópias divergem"
  diff <(echo "$painel") <(echo "$f1") | sed 's/^/  painel×ferramenta: /'
  diff <(echo "$painel") <(echo "$f2") | sed 's/^/  painel×instalar: /'
fi

for nome in painel f1 f2; do
  lista="${!nome}"
  for exigida in --accesslog=true --accesslog.format=json \
      --accesslog.fields.defaultmode=drop --accesslog.fields.headers.defaultmode=drop; do
    echo "$lista" | grep -qxF -- "$exigida" || falha "$nome sem $exigida"
  done
  proibidas="$(echo "$lista" | grep -iE 'RequestPath|RequestLine|RequestAddr|ClientUsername|headers\.names\.|defaultmode=(keep|redact)|format=common')"
  [ -z "$proibidas" ] || { falha "$nome reativa campo com URL/cabeçalho:"; echo "$proibidas"; }
  # Toda flag além das 4 exigidas tem de ser fields.names.<Campo>=keep.
  outras="$(echo "$lista" | grep -vxF -e --accesslog=true -e --accesslog.format=json \
      -e --accesslog.fields.defaultmode=drop -e --accesslog.fields.headers.defaultmode=drop \
      | grep -vE '^--accesslog\.fields\.names\.[A-Za-z]+=keep$')"
  [ -z "$outras" ] || { falha "$nome tem flag de accesslog fora do padrão:"; echo "$outras"; }
done
[ "$falhas" -eq 0 ] && ok "nenhuma flag grava caminho, query ou cabeçalho"

if [ "$falhas" -gt 0 ]; then echo "$falhas falha(s)"; exit 1; fi
echo "Tudo certo."
