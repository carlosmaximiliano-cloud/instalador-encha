#!/bin/bash
# Release 0.3.30 (02/12/2026): o push no espelho levou 403 como
# "github-actions[bot]". O actions/checkout (persist-credentials: true) grava no
# .git/config do job um http.<host>/.extraheader com o GITHUB_TOKEN, e esse
# cabeçalho vence a credencial posta na URL — o MIRROR_TOKEN nunca era usado.
#
# Roda .github/scripts/push-mirror.sh contra um servidor git HTTP local que só
# aceita push com o token do espelho, a partir de um repo com o mesmo
# extraheader que o checkout grava.
#
# Roda com: bash tests/test-espelho-credencial.sh
set -u
cd "$(dirname "$0")/.." || exit 1
SCRIPT="$PWD/.github/scripts/push-mirror.sh"

command -v python3 >/dev/null 2>&1 || { echo "python3 ausente"; exit 77; }

falhas=0
falha() { echo "❌ FALHOU: $1"; falhas=$((falhas + 1)); }
ok() { echo "✅ $1"; }

DIR="$(mktemp -d)"
SERVIDOR=""
trap '[ -n "$SERVIDOR" ] && kill "$SERVIDOR" 2>/dev/null && wait "$SERVIDOR" 2>/dev/null; rm -rf "$DIR"' EXIT

# Isola o git da máquina (credential helper do sistema, config global) e do
# runner (GITHUB_STEP_SUMMARY receberia o aviso do caso negativo).
export HOME="$DIR" GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t.test GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t.test
export no_proxy=127.0.0.1 NO_PROXY=127.0.0.1
unset GIT_ASKPASS SSH_ASKPASS GITHUB_STEP_SUMMARY MIRROR_TOKEN MIRROR_URL

# Servidor: leitura é pública; push só com o token do espelho; outra credencial = 403.
cat > "$DIR/servidor.py" <<'PY'
import base64, os, subprocess, sys
from http.server import BaseHTTPRequestHandler, HTTPServer

raiz, arquivo_porta = sys.argv[1], sys.argv[2]
certo = "basic " + base64.b64encode(b"x-access-token:token-do-espelho").decode()

class Git(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def atende(self):
        caminho, _, query = self.path.partition("?")
        auth = self.headers.get("Authorization", "")
        if "git-receive-pack" in self.path:
            if not auth:
                self.send_response(401)
                self.send_header("WWW-Authenticate", 'Basic realm="git"')
                self.end_headers()
                return
            if auth.split(" ", 1)[-1] != certo.split(" ", 1)[-1]:
                self.send_error(403)
                return
        tamanho = int(self.headers.get("Content-Length") or 0)
        env = dict(os.environ, GIT_PROJECT_ROOT=raiz, GIT_HTTP_EXPORT_ALL="1",
                   PATH_INFO=caminho, QUERY_STRING=query, REQUEST_METHOD=self.command,
                   CONTENT_TYPE=self.headers.get("Content-Type", ""),
                   CONTENT_LENGTH=str(tamanho), REMOTE_USER="t",
                   HTTP_CONTENT_ENCODING=self.headers.get("Content-Encoding", ""),
                   GIT_PROTOCOL=self.headers.get("Git-Protocol", ""))
        saida = subprocess.run(["git", "http-backend"], input=self.rfile.read(tamanho),
                               env=env, capture_output=True).stdout
        cabecalho, _, corpo = saida.partition(b"\r\n\r\n")
        linhas = [l.split(": ", 1) for l in cabecalho.decode().split("\r\n") if ": " in l]
        status = next((v for k, v in linhas if k == "Status"), "200")
        self.send_response(int(status.split()[0]))
        for k, v in linhas:
            if k != "Status":
                self.send_header(k, v)
        self.end_headers()
        self.wfile.write(corpo)

    do_GET = do_POST = atende

s = HTTPServer(("127.0.0.1", 0), Git)
with open(arquivo_porta + ".tmp", "w") as f:
    f.write(str(s.server_port))
os.rename(arquivo_porta + ".tmp", arquivo_porta)
s.serve_forever()
PY

python3 -I "$DIR/servidor.py" "$DIR/remotos" "$DIR/porta" &
SERVIDOR=$!
for _ in $(seq 1 100); do [ -f "$DIR/porta" ] && break; sleep 0.1; done
[ -f "$DIR/porta" ] || { falha "servidor git local não subiu"; exit 1; }
BASE="127.0.0.1:$(cat "$DIR/porta")"

CABECALHO="AUTHORIZATION: basic $(printf 'x-access-token:token-do-job' | base64)"

# Monta espelho (main no commit A) e o checkout do job (commit B + tag, com o
# extraheader do actions/checkout). Deixa o shell dentro do checkout.
monta() {
    cd "$DIR" || exit 1
    rm -rf "$DIR/remotos" "$DIR/job"
    git init -q --bare -b main "$DIR/remotos/espelho.git"
    git init -q -b main "$DIR/job"
    cd "$DIR/job" || exit 1
    git commit -q --allow-empty -m A
    git push -q "$DIR/remotos/espelho.git" main
    git commit -q --allow-empty -m "release: v9.9.9"
    git tag v9.9.9
    git config "http.http://$BASE/.extraheader" "$CABECALHO"
}
no_espelho() { git -C "$DIR/remotos/espelho.git" rev-parse -q --verify "$1" 2>/dev/null; }
roda() { MIRROR_URL="http://x-access-token:$1@$BASE/espelho.git" bash "$SCRIPT" 9.9.9 > "$DIR/saida.log" 2>&1; }

monta
release="$(git rev-parse HEAD)"
if roda token-do-espelho; then ok "push no espelho passa com o extraheader do checkout presente"
else falha "push no espelho recusado: $(tr '\n' ' ' < "$DIR/saida.log")"; fi
[ "$(no_espelho refs/heads/main)" = "$release" ] && ok "main do espelho está no commit da release" || falha "main do espelho não avançou"
[ "$(no_espelho refs/tags/v9.9.9)" = "$release" ] && ok "tag da release chegou ao espelho" || falha "tag v9.9.9 não chegou ao espelho"
[ "$(git config "http.http://$BASE/.extraheader")" = "$CABECALHO" ] && ok "credencial do job fica intacta no .git/config" || falha "o script mexeu na credencial do job"

# Token errado continua falhando alto: não pode cair na credencial do job.
monta
if roda token-vencido; then falha "token errado saiu com sucesso"
elif grep -q 'Espelho instalador-encha NÃO atualizado' "$DIR/saida.log"; then ok "token errado: sai com erro e avisa"
else falha "token errado: erro sem o aviso do espelho"; fi

[ "$falhas" -eq 0 ] || exit 1
exit 0
