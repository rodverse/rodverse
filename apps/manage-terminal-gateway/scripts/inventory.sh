#!/usr/bin/env bash
set -Eeuo pipefail

# Inventário somente leitura: não imprime variáveis de ambiente nem chaves.
printf '\n== Serviços ==\n'
for service in photointel-ssh.service rod-terminal-node.service; do
  systemctl show "$service" -p LoadState -p ActiveState -p SubState -p MainPID -p FragmentPath --no-pager || true
done

# Identifica os listeners sem alterar firewall ou serviços.
printf '\n== Portas locais ==\n'
ss -ltnp '( sport = :8789 or sport = :8791 )' || true

# Consulta apenas o endpoint de saúde, sem enviar credenciais.
for port in 8789 8791; do
  printf '\n== Health %s ==\n' "$port"
  curl --noproxy '*' --silent --show-error --fail --max-time 3 "http://127.0.0.1:$port/health" || true
  printf '\n'
done

# Confirma disponibilidade do runtime e revisão do checkout.
printf '\n== Runtime ==\n'
node --version
npm --version
git -C "$(dirname -- "$0")" rev-parse --short HEAD
