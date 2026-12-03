# MOVESTOP

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Deploy](https://github.com/luis-ota/movestop/actions/workflows/deploy.yml/badge.svg)](https://github.com/luis-ota/movestop/actions/workflows/deploy.yml)
[![Built with Bun](https://img.shields.io/badge/Bun-000000?logo=bun&logoColor=white)](https://bun.sh)
[![Three.js](https://img.shields.io/badge/Three.js-000000?logo=three.js&logoColor=white)](https://threejs.org)

A voxel samurai shooter where time moves when you move. Vite + Three.js power the local campaign, while Bun provides authoritative online duels and an optional PostgreSQL-backed Stripe payment service. Payments are disabled by default.

## Sobre

MOVESTOP é para quem gosta de ação com precisão, estética voxel e desafios de domínio do tempo. O jogo tem uma campanha de nove fases (com o midboss Ronin e o chefe O Relojoeiro) e um duelo 1v1 online com servidor autoritativo, matchmaking, salas privadas, rounds e controles de toque.

Core stack: **TypeScript**, **Three.js**, **Bun**, **Vite**, and **Playwright** for manual and E2E verification. The repository includes 436 automated tests (`bun test`) covering movement, the time rule, navigation, enemy AI, combat, difficulty, saves, frame pacing, protocol, rounds, snapshots, abuse, proxy policy, and the first-play tutorial, plus browser checks (`bun run test:e2e`). Payment tests use ephemeral PGlite, not a production database. The offline tutorial fixture and its manual acceptance limits are documented in [First-play tutorial](docs/FIRST-PLAY-TUTORIAL.md).

<p align="center">
  <img src="docs/assets/movestop-duel.jpg" alt="Duelo online do MOVESTOP no pátio de outono" width="720">
  <img src="docs/assets/movestop-mobile.jpg" alt="Menu do MOVESTOP em uma tela mobile" width="220">
</p>

## Produção

**https://movestop.wired.rs** — build servido pelo Bun, duelo online via `/ws`; deploy automático pelo GitHub Actions no instabox e Coolify. Detalhes em `docs/DEPLOY.md`.

## Rodar

```bash
bun install
bun run dev      # http://localhost:5173
bun run build
bun run typecheck:server
bun run preview
bun run test:e2e # verificações no navegador (Chrome; PW_CHANNEL=msedge para outro)
```

Em desenvolvimento, `http://localhost:5173/?sandbox` abre uma arena de testes: teclas 1–9 e 0 criam inimigos no cursor, B cria o chefe final. O sandbox não entra no build de produção.

## Controles — desktop

| Ação | Tecla |
| --- | --- |
| Mover (e fazer o tempo andar) | `WASD` / setas |
| Mirar | mouse |
| Atirar | clique esquerdo / `Espaço` |
| Cortar (combo de 3; finisher reflete uma bala) | `F` |
| Aparar / refletir um projétil | clique direito / `E` / `Q` |
| Dash | `Shift` |
| Iai (golpe especial, foco cheio) | `R` |

**Foco** enche com abates, cortes e aparos. Com 100, o botão `Iai` acende. O Iai avança em linha, corta tudo no caminho e desacelera o mundo por meio segundo.

## Controles — celular

Os controles aparecem só durante a partida, nos cantos, com fundo translúcido:

- **Joystick esquerdo**: mover. O tempo anda enquanto você se move.
- **Arraste na metade direita**: mirar e atirar. Um toque dispara uma bala; segurar mantém o fogo. O anel aparece onde o dedo toca.
- **Cortar**: combo de katana.
- **Aparo**: janela curta em tempo real, cone frontal e um projétil por ação. Ataques pesados não são refletidos.
- **Dash**.
- **Iai**: acende quando o foco está cheio.
- **Tela cheia**: disponível no briefing e no canto dos controles; tenta girar para paisagem em navegadores compatíveis.

O HUD no celular mantém munição, vida, objetivo e tempo; radar e dicas de teclado ficam ocultos para não cobrir o campo. No iPhone, se a API não estiver disponível, adicione o site à Tela de Início e abra por lá.

## Dificuldade

A campanha tem quatro modos, escolhidos no briefing antes de entrar:

- **Fácil:** mais vida e munição; inimigos mais lentos e menos frequentes.
- **Normal:** middle pace between Easy and Hard. Default for new saves.
- **Difícil:** inimigos mais rápidos e agressivos. Escudos levam dois tiros ou um corte.
- **Impossível:** inimigos resistentes, implacáveis, com menos munição e invulnerabilidade curta; contato também machuca. O aparo é mais exigente.

As novas ameaças da campanha incluem o **Artilheiro**, cujo círculo de impacto continua em tempo real, e o **Monge**, cujas placas congelam com o mundo. Pedras rachadas podem ser destruídas e deixar de proteger você.

A escolha fica salva localmente e vale para a campanha. O duelo online continua com regras competitivas fixas.

## Duelo online

O modo online é um **duelo 1v1 autoritativo**. O servidor em `server/` guarda a arena, a simulação, a vida, munição, dano, aparo, foco, rounds e o vencedor; o cliente só envia intenções de movimento, mira e ações. Não há posição, hit ou resultado decidido no navegador.

```bash
bun run server     # HTTP + WebSocket em http://localhost:8788
bun run dev        # Vite em :5173; /ws é proxiado para :8788
```

- **Partida rápida** entra na fila pública.
- **Criar sala** abre uma sala privada com código de 6 caracteres; o oponente entra com o código.
- **Sair** no HUD pede confirmação em dois toques; a saída dá vitória ao oponente.
- **Revanche** volta para a fila e cria uma nova sala; não preserva a dupla nem o placar anterior.
- O servidor valida Origin, limita conexões/IP, tamanho de mensagem, taxa e sequência; cooldowns, munição, foco e acertos são todos checados no servidor.
- Em produção, use TLS (`wss://`) atrás de um proxy, `ALLOWED_ORIGINS`, `NODE_ENV=production` e o `Dockerfile`. Veja `docs/ONLINE.md`.

The optional [duel leaderboard](docs/LEADERBOARD.md) is disabled by default. Guest play does not require a Google account.
- **Limitations:** duel rooms are ephemeral and in memory; there are no player accounts, ranking, reconnect, spectators or chat. Campaign progress and earned coins remain local and editable. The optional payment service has a separate paid wallet, signed Stripe webhooks and recovery keys; it does not change duel simulation. See [payment release gates](docs/PAYMENTS.md) before enabling real charges.

## Estrutura

- `src/game/game.ts` — engine, câmera, combate, IA, ondas, chefe.
- `src/game/levels.ts` — nove fases, inimigos e expansão do campo aberto.
- `src/game/navigation.ts` / `src/game/dodge.ts` — rotas dos inimigos (campo de fluxo) e desvio de tiros no Impossível.
- `src/game/ronin.ts` — regras do midboss Ronin (combo do Impossível e flechas do céu na fase 2).
- `src/game/landscape.ts` — vale, rio, ponte, templo, árvores, clima.
- `src/game/backdrop.ts` — panorama pintado das montanhas, sol/lua e floresta distante.
- `src/game/voxel.ts` — avatares, haori, lâmina, sombras.
- `src/ui/ui.ts` / `src/style.css` — menu, HUD, loja, personagens e controles de toque.
- `src/ui/online.ts` / `src/online.css` — lobby, fila, HUD e resultado do duelo.
- `src/multiplayer/` — transporte WebSocket e adaptador de input.
- `server/` — servidor autoritativo, salas, validação e hardening.
- `tests/` — 436 tests covering movement, the time rule, navigation, AI, difficulty, saves, frame pacing, protocol, rounds, combat, snapshots, abuse, proxy IP handling, and the first-play tutorial. Payment tests (gameplay ledger, PostgreSQL via PGlite, hardening) are in `tests/payments*.test.ts`.
- `e2e/` — verificações no navegador: inimigos e combate no sandbox, renderização e economia de energia, e layout do HUD no desktop e no celular.

## Open source

MOVESTOP is released under the [MIT License](LICENSE). The project is currently created and maintained by [@luis-ota](https://github.com/luis-ota); a friend may help later, but no one else currently owns part of it.

- [Contributing guide](CONTRIBUTING.md)
- [Roadmap board](https://github.com/users/luis-ota/projects/1)
- [Roadmap](ROADMAP.md)
- [Code of Conduct](CODE_OF_CONDUCT.md)
- [Security policy](SECURITY.md)
- [Maintainers](MAINTAINERS.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

Issues and pull requests are welcome. There is no CLA at this time.

## Payments

See [docs/PAYMENTS.md](docs/PAYMENTS.md) for Stripe Checkout, PostgreSQL, recovery,
refund review, tests and launch requirements. Configure secrets only through Coolify;
never create a `.env` file or commit credentials. Paid coins can buy gameplay upgrades,
so the current catalog must not be marketed as cosmetics-only or "no pay-to-win".
The older [business research](docs/BUSINESS.md) is planning material, not a description
of the implemented payment architecture.
