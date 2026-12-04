# Deploy — MOVESTOP

## Produção

| Item | Valor |
|---|---|
| URL | https://movestop.wired.rs |
| Repositório | `luis-ota/movestop` (privado) |
| App Coolify | `movestop` — UUID `ddysqlw9mrchkehvf1qhfqyr` |
| Projeto / servidor | `sides` / `sides-a` (linux/amd64, Oracle E2) |
| Imagem | `ghcr.io/luis-ota/movestop:latest` e `:sha` |
| Healthcheck | `GET /healthz` na porta `8788` |
| DNS | `A movestop.wired.rs -> 163.176.60.23`, **proxied** (Cloudflare) |

O app é um único processo Bun: serve o `dist/` estático e o WebSocket `/ws` na mesma porta.
Rooms are in memory and cannot migrate to a replacement process. Graceful shutdown
allows existing matches up to 25 seconds to finish; a forced stop can interrupt them.

### Drain and proxy behavior

On SIGTERM/SIGINT the old process reports `/healthz` as 503, rejects new WebSocket
upgrades with 503 and `Retry-After: 5`, and tells existing waiting clients to
reconnect. After the first retry begins, quick-match clients retry locally for
at most 60 continuous seconds, including any subsequent waiting, with jittered
backoff and cancellation. Normal initial waiting before a retry is not timed.
Private room requests and active matches are not
automatically retried. Existing matched sockets continue until their room closes
or the 25-second deadline expires; remaining rooms then close without a
fabricated result. A graceful socket stop allows up to 500 ms for pending close
frames, but delivery is not guaranteed. There is no persistent queue or room migration.

Coolify's `stop_grace_period` is set to 40 seconds and a previous deployment log
confirmed `docker stop --timeout=40`. Release `3cf9b603b7056dfbc079d784a655e2b35bee0346`
includes the drain and retry. The previous controlled probe expired at 180 seconds,
roughly six minutes before the old process received SIGTERM. A transient public
502 and subsequent recovery did not verify an active round. Use the
[controlled same-SHA drain runbook](DRAIN-VALIDATION.md) for acceptance; do not
promise uninterrupted games.

Traefik
may stop routing new requests to an unhealthy backend, but existing upgraded
connections depend on the actual proxy and deployment configuration. Whether
Coolify overlaps containers and preserves those connections has not been
verified. A new process starts with no rooms; do not run multiple independently
routed replicas as a substitute for shared room routing. Plan deploys for low
activity and verify behavior in a controlled environment before promising
uninterrupted games.

## CI/CD (instabox)

- `.github/workflows/ci.yml` roda em PR/manual (ignorando docs): install, `bun test`, build do cliente, typecheck estrito do servidor e build da imagem Docker sem publicar.
- `.github/workflows/deploy.yml` roda em push na `main` (ou manual na `main`): `bun test`, publica a imagem
  `linux/amd64` no GHCR, aponta a tag do SHA no Coolify, dispara o deploy e verifica
  `https://movestop.wired.rs/healthz` + a home real. O build do cliente, o typecheck e o bundle
  do servidor acontecem dentro do `docker build` (o Dockerfile roda os três), por isso o job não
  os repete: medido em um run verde, a duplicação custava ~18 s por deploy e a restauração do
  cache do Bun ~15 s a mais do que o próprio `bun install`.
- **Todos os jobs usam `runs-on: instabox-medium`.** Nada de `ubuntu-latest`.
- **Não há `concurrency` do GitHub**: o runner `instabox-medium` é um slot compartilhado e já
  enfileira jobs de todos os projetos. Assim um run pendente não é cancelado por outro push/PR.
  Se o slot estiver ocupado, espere; não apague a caixa de outro projeto.
- Jobs e steps têm `timeout-minutes` para não prender o slot por horas. O deploy só é aceito
  quando a imagem publicada está realmente servindo: `/healthz` responde `200` com `ok: true` e
  o campo `commit` igual ao SHA recém-publicado. A tag persistida no Coolify e a home também são
  conferidas. O status de deployment do Coolify é usado apenas para detectar falha explícita,
  porque ele pode continuar `in_progress` depois que o contêiner novo já assumiu o tráfego.
- A espera do rollout tem orçamento de 12 min por tentativa (antes 20) e uma única nova tentativa
  quando o Coolify falha ou quando o log do deployment mostra o timeout de SSH
  (`exceeded the timeout of`). Antes, esse caso ficava `in_progress` e consumia ~15 min até
  estourar o orçamento; agora a nova tentativa começa em segundos.
- O `Dockerfile` recebe `GIT_COMMIT` como build-arg e o expõe em `/healthz` (`commit`). O CI
  constrói a imagem com o SHA do commit e valida o healthcheck real do contêiner antes de publicar.
- A imagem de runtime instala `curl` porque o healthcheck gerenciado pelo Coolify depende dele;
  sem o binário o Coolify registrava `curl: not found` e ainda assim marcava o contêiner como
  saudável. O `HEALTHCHECK` da imagem usa o mesmo `curl` contra `127.0.0.1:$PORT/healthz`.
- O PATCH de deploy reaplica o healthcheck em `127.0.0.1:8788`; `localhost` no Alpine pode
  resolver para `::1`, enquanto o Bun escuta apenas IPv4.
- Para trabalho local em uma caixa instabox, use a fila compartilhada:

```sh
~/.local/bin/instabox-fila.sh add movestop '<comando>'
~/.local/bin/instabox-fila.sh list
```

## Secrets do GitHub Actions

| Secret | Uso |
|---|---|
| `COOLIFY_TOKEN` | API do Coolify (Bearer). Nunca vai para o repo. |
| `COOLIFY_APP_UUID` | `ddysqlw9mrchkehvf1qhfqyr` |

## Variáveis no Coolify

`NODE_ENV=production`, `PORT=8788`, `ALLOWED_ORIGINS=https://movestop.wired.rs`,
`TRUST_PROXY=1`, `MAX_ROOMS=200`.

`TRUST_PROXY=1` é seguro aqui porque a origem só aceita IPs da Cloudflare; o servidor prefere
`CF-Connecting-IP` e cai para o primeiro `X-Forwarded-For`. Sem isso, todos os jogadores atrás
do proxy compartilhariam o mesmo IP e o limite de 5 conexões viraria global.

## Deploy manual / rollback

Deploy normal: `git push origin main` (ou `workflow_dispatch` no GitHub Actions).

Rollback por tag:

```sh
TOK="<token-do-Coolify>"
UUID=ddysqlw9mrchkehvf1qhfqyr
SHA=<sha-anterior>
curl -X PATCH "https://coolify.wired.rs/api/v1/applications/$UUID" \
  -H "Authorization: Bearer $TOK" -H 'Content-Type: application/json' \
  -d "{\"docker_registry_image_tag\":\"$SHA\"}"
curl -X POST "https://coolify.wired.rs/api/v1/deploy?uuid=$UUID&force=true" \
  -H "Authorization: Bearer $TOK"
```

Verificação:

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://movestop.wired.rs/
curl -s https://movestop.wired.rs/healthz
```

## Fila de partida (jogo)

O modo online já tem fila de matchmaking: a primeira pessoa que entra em **Partida rápida** fica
em “Aguardando oponente”; a segunda entra na mesma sala. Quem chega depois abre outra sala e
aguarda o próximo oponente. “Criar sala” gera um código privado de 6 caracteres.
