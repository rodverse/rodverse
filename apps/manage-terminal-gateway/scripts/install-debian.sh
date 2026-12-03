#!/usr/bin/env bash
set -Eeuo pipefail

# Instala somente o candidato Node.js; não inicia serviços nem altera o túnel.
[[ $EUID -eq 0 ]] || { echo 'Execute com sudo.' >&2; exit 1; }
SRC="$(cd -- "$(dirname -- "$0")/.." && pwd)"
APP=/opt/rod-terminal-node
CONF=/etc/rod-terminal-node
USER_NAME=rod-terminal
NODE_BIN=/opt/node24/bin/node
NPM_BIN=/opt/node24/bin/npm
[[ -x "$NODE_BIN" && -x "$NPM_BIN" ]] || { echo 'Instale Node 24 e npm em /opt/node24 primeiro.' >&2; exit 1; }

# Exige Node 24 e um runtime acessível ao usuário dedicado.
"$NODE_BIN" -e 'if (+process.versions.node.split(".")[0] !== 24) process.exit(1)'
case "$NODE_BIN" in /home/*) echo 'Use Node instalado em caminho de sistema, fora de /home.' >&2; exit 1;; esac

# Não substitui uma instalação ativa sem uma estratégia explícita de atualização.
if systemctl is-active --quiet rod-terminal-node.service; then
  echo 'Serviço ativo; atualização exige procedimento separado.' >&2; exit 1
fi
if ss -H -ltn 'sport = :8791' | grep -q .; then
  echo 'Porta 8791 ocupada.' >&2; exit 1
fi

# Cria usuário sem login e diretórios protegidos; preserva configuração existente.
id "$USER_NAME" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$APP" --shell /usr/sbin/nologin "$USER_NAME"
install -d -o root -g "$USER_NAME" -m 0750 "$APP" "$CONF"
STAGE="$(mktemp -d)"
trap 'rm -rf -- "$STAGE"' EXIT

# Instala dependências e executa testes em staging sem executar npm como root.
chown "$USER_NAME:$USER_NAME" "$STAGE"
cp -R "$SRC/src" "$SRC/package.json" "$STAGE/"
if [[ -f "$SRC/package-lock.json" ]]; then cp "$SRC/package-lock.json" "$STAGE/"; fi
chown -R "$USER_NAME:$USER_NAME" "$STAGE"
runuser -u "$USER_NAME" -- env PATH="$(dirname "$NODE_BIN"):/usr/bin:/bin" npm_config_cache="$STAGE/.npm" bash -c 'cd "$1"; if [[ -f package-lock.json ]]; then "$2" ci --omit=dev --ignore-scripts; else "$2" install --omit=dev --ignore-scripts; fi; "$2" test' _ "$STAGE" "$NPM_BIN"

# Publica os arquivos somente após os testes; configuração e chave ficam separadas.
cp -R "$STAGE/src" "$STAGE/node_modules" "$STAGE/package.json" "$APP/"
chown -R root:"$USER_NAME" "$APP"
chmod -R g+rX,o-rwx "$APP"
if [[ ! -e "$CONF/gateway.env" ]]; then
  install -o root -g root -m 0600 /dev/null "$CONF/gateway.env"
  cat >"$CONF/gateway.env" <<'EOF'
PORT=8791
MANAGE_TERMINAL_VMS_FILE=/etc/rod-terminal-node/targets.json
MANAGE_TERMINAL_SSH_KEY_FILE=/etc/rod-terminal-node/id_ed25519
# MANAGE_TERMINAL_GATEWAY_SECRET deve ser provisionado de forma segura.
EOF
fi
if [[ ! -e "$CONF/targets.json" ]]; then
  printf '[]\n' >"$CONF/targets.json"
  chown root:"$USER_NAME" "$CONF/targets.json"
  chmod 0640 "$CONF/targets.json"
fi

# Registra a unidade com caminho absoluto do Node; não habilita nem inicia.
sed "s|@NODE_BIN@|$NODE_BIN|g" "$SRC/deploy/rod-terminal-node.service" >/etc/systemd/system/rod-terminal-node.service
chmod 0644 /etc/systemd/system/rod-terminal-node.service
systemctl daemon-reload
echo 'Instalado sem iniciar. Configure segredo, chave e allowlist antes de iniciar.'
