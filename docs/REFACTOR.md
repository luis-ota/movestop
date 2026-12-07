# Refatoração do código: `game.ts`, `ui.ts` e CSS

Mapa da divisão feita nas issues #24 (`game.ts`), #23 (`ui.ts`) e #22 (CSS), e as regras para continuar sem desfazer o trabalho. Nenhuma regra de jogo, número de ajuste, texto ou estilo visível mudou nesta refatoração.

## Resultado

| Arquivo | Antes | Depois |
|---|---|---|
| `src/game/game.ts` | 4.662 linhas, ~120 métodos privados | 1.410 linhas |
| `src/ui/ui.ts` | 1.763 linhas | 394 linhas |
| `src/style.css` | 98,0 kB, 25 seletores repetidos no nível raiz | 95,7 kB, 10 classes mortas removidas, 15 repetições unidas |

## `src/game`: o jogo

### O padrão
- **`Game`** (`game.ts`) é o coordenador. Ele guarda o estado compartilhado (cena, câmera, jogador, listas de inimigos, balas, colisores, relógio, nível), mantém a API pública usada por `main.ts`, a UI e os testes, roda o laço de quadros (`loop`) e chama os sistemas dentro de `updateGame`, **na mesma ordem de antes**.
- **Sistemas** (`src/game/systems/*.ts`) são funções `fn(g: Game, ...)`, sem classe. Eles leem e escrevem o estado do `Game` recebido.
  - Importam `Game` **só como tipo** (`import type`). Não há import de valor de `game.ts`, então não existe ciclo em tempo de execução.
  - Um sistema chama outro diretamente: por exemplo, `killEnemy(g, e)` de `enemies.ts`.
- **`game-types.ts`** tem os tipos das entidades (`Enemy`, `Bullet`, `Boss`, `RoninState`, …), as constantes de ajuste da cena (`CAMERA_RIG`, `PLAYER_RADIUS`, `ENEMY_TURN_RATE`, …) e helpers pequenos (`clamp`, `damp`, `angleLerp`). `game.ts` reexporta os tipos públicos (`HudState`, `Loadout`, `GameResult`, …), então quem importava de `game.ts` continua igual.
- **Regras puras** continuam onde já estavam, com testes unitários próprios: `ronin.ts`, `clockmaker.ts`, `timeflow.ts`, `spawn.ts`, `movement.ts`, `navigation.ts`, `dodge.ts`, `difficulty.ts`. A divisão é esta:
  - um sistema **aplica** a regra na cena;
  - a regra em si fica no módulo puro.

### Mapa dos sistemas
| Módulo | O que faz | Funções principais |
|---|---|---|
| `camera.ts` | câmera da campanha, do menu e do duelo; tremor | `updateCamera`, `updateMenuCamera`, `updateDuelCamera` |
| `arena.ts` | tema, montagem da arena e do menu, rochas, barris, limpeza | `applyTheme`, `buildArena`, `buildMenu`, `disposeLevel`, `disposeGroup` |
| `player-actions.ts` | ações e movimento do jogador, dano no jogador | `tryShoot`, `trySlash`, `trySpecial`, `tryParry`, `tryDash`, `deflect`, `reflectBullet`, `movePlayer`, `hitPlayer` |
| `waves.ts` | ondas, posicionamento seguro, fim de fase | `spawnWave`, `placeSpawn`, `spawnEnemy`, `checkWaveProgress`, `completeLevel` |
| `enemies.ts` | IA e movimento dos inimigos comuns, esquiva, dano e morte | `updateEnemies`, `updateStalker`, `updateStriker`, `updateCloak`, `updateDodge`, `damageEnemy`, `killEnemy` |
| `ronin-boss.ts` | o Ronin: ataques, corrida, marcas, flechas, dano | `updateRonin`, `startRoninAttack`, `updateRoninRun`, `hitRonin` |
| `clockmaker-boss.ts` | o Relojoeiro: ataques, lasers, faixas, abertura, dano | `spawnBoss`, `updateBoss`, `fireBossBeams`, `damageBoss`, `removeBoss` |
| `bullets.ts` | balas de todos os donos | `spawnBullet`, `updateBullets`, `removeBullet`, `clearBullets` |
| `hazards.ts` | perigos no chão (morteiro, guardas, flechas do céu) | `createHazard`, `updateHazards`, `explodeHazard`, `clearHazards` |
| `pickups.ts` | barris, moedas, fragmentos, munição | `updateBarrels`, `explodeBarrel`, `updateCoins`, `updateAmmoPickups` |
| `duel-scene.ts` | cena do duelo online (balas e alvos remotos) | `updateDuel`, `syncDuelBullets` |
| `hud.ts` | estado do HUD e eventos de vitória e morte | `emitHud`, `bossBar`, `emitWin`, `emitDeath` |

`systems/index.ts` reexporta todos. Ele é exposto em desenvolvimento como `window.__MOVESTOP__.systems`, para os E2E.

### Pontos de troca (seams) para testes
Seis serviços continuam como métodos finos do `Game`, e os sistemas os chamam pela instância (`g.emitHud()`, `g.spawnBullet(...)`):

`emitHud`, `spawnBullet`, `movePlayer`, `completeLevel`, `tryShoot`, `updateCamera`

Assim, os testes unitários que montam um `Game` mínimo (`Object.create(Game.prototype)`) podem trocar esses serviços por versões falsas. **Regra:** só vira ponto de troca o que um teste realmente precisa substituir. O resto é chamado direto.

### Rastreio (`trace`)
`Game.trace` é `null` no jogo. Os E2E registram uma função para observar eventos internos sem trocar métodos da instância:
- `startRoninAttack` emite o ataque;
- `fireRoninProjectile` emite `fan:N`;
- `updateDodge` emite `dodge:<tipo>`.

Para observar algo novo num E2E, adicione um `g.trace?.('evento')` no ponto certo, em vez de trocar uma função.

### Testes
- **Unitários:** importe a função do sistema e chame com o jogo de teste, por exemplo `updateBoss(game, 0, dt)` em `tests/clockmaker-game.test.ts`.
- **E2E (no navegador):** `(window as any).__MOVESTOP__.systems.bossBar(game)`.

### Visibilidade
Campos e métodos que os sistemas usam deixaram de ser `private` em `Game` (42 continuam privados). Eles devem ser tratados como **internos do pacote `src/game`**: código fora de `src/game` usa apenas a API pública documentada nos métodos do `Game`.

## `src/ui`: a interface

O mesmo padrão, com `ui` no lugar de `g`:
- **`UI`** (`ui.ts`) guarda o estado compartilhado (raiz, tela ativa, referências do HUD, toque, modal), faz o roteamento (`screen`, `activate`, `topbar`) e mantém a API pública. Cada método público é uma **delegação de uma linha** para a função da tela, então `main.ts`, os testes e os fixtures não mudaram.
- **`ui-shared.ts`** tem os tipos de visão (`DeathView`, `WinView`, `UIActions`, `ShopTab`), os formatadores (`fmtTime`, `fmtCoins`), os ícones e as prévias dos itens (`skinThumb`, `itemPreview`, …).

| Módulo | O que tem |
|---|---|
| `ui-actions.ts` | `handle`: o despachante dos cliques (`data-action`) |
| `screens/menu.ts` | menu principal, atalho para o ranking |
| `screens/levels.ts` | seleção de fases |
| `screens/roster.ts` | personagens |
| `screens/shop.ts` | loja, cartões de item e de pacote |
| `screens/briefing.ts` | briefing antes da fase |
| `screens/end.ts` | pausa, morte, vitória, fechar configurações |
| `hud/hud.ts` | montagem do HUD, barra do chefe (`placeBossBar`), atualização |
| `hud/radar.ts` | radar |
| `touch-hud.ts` | controles de toque (ligação, reset, estado do duelo) |
| `checkout-modal.ts` | modal de item, compra, restauração |
| `effects.ts` | toast, flashes, retorno do mouse |

**Junto com o i18n:** ao migrar uma tela para o catálogo de tradução, mexa só no módulo dela. As PRs ficam pequenas e não entram em conflito.

## `src/ui`: UI Split Verification (#23)

- **Router boundary:** `UI` (`src/ui/ui.ts`) holds shared state and delegates screen rendering to `src/ui/screens/*`, `src/ui/hud/*`, `src/ui/touch-hud.ts`, `src/ui/checkout-modal.ts`, `src/ui/effects.ts`, and `src/ui/ui-actions.ts`.
- **Zero runtime circular imports:** Audited every module under `src/ui/` — all sub-modules import `UI` strictly as a type (`import type { UI }`). Unused legacy imports in `src/ui/ui.ts` were removed.

## CSS Modularization & Lazy-Loading (#22)

### Completed
- **Removed dead classes & merged duplicates:** Removed 10 unused selectors (6 dead classes) and merged all remaining duplicate root-level selectors (`.level-card .go`, `.screen.hud-screen`, `.hud-bottom`, `.hud-screen .ability`, `.hud-screen .obj-label`, `.hud-screen .hud-hints .hint-row`, `.radar`, `.focus-track`, `.focus-track i`, `.aim-hint`) while preserving exact cascade order and specificity.
- **Cleaned up `!important`:** Removed unnecessary `!important` from HUD `text-transform: none` and `body.touch .hud-bottom { animation: none }`. Only the 8 reduced-motion accessibility overrides (`settings.css`) and 2 intentional overrides (`body.touch .crosshair` and `.hud-screen .hud-objective[hidden]` in `hud.css`) remain.
- **Standardized breakpoints:** Documented the fixed breakpoint tiers in `src/styles/tokens.css` (`1180px`, `900px`, `760px`, `680px`/`681px`, `620px`, `440px`, height `700px`/`620px`/`440px`, `pointer: coarse`, `prefers-reduced-motion: reduce`) and consolidated duplicate `@media` blocks.
- **Modularized `src/style.css`:** Split `src/style.css` into 13 ordered layer/screen stylesheets under `src/styles/` (`tokens.css`, `base.css`, `menu.css`, `levels.css`, `briefing.css`, `shop.css`, `roster.css`, `overlays.css`, `modals.css`, `hud.css`, `touch.css`, `settings.css`, `responsive.css`) imported in exact cascade order from `src/style.css`.
- **Lazy-loaded non-initial CSS:** Moved `.online-forfeit` and `.online-hud` rules into `src/online.css`, moved `first-play-tutorial.css` import into `src/ui/first-play-tutorial.ts`, and switched `src/main.ts` to dynamically `import('./ui/online')` and `import('./ui/first-play-tutorial')` on demand.

### Remaining (out of CSS/UI scope)
- **`PlayerStats`:** juntar munição, recargas e janelas do jogador num valor derivado (base + dificuldade + melhorias). É o próximo passo do `game.ts` e um pré-requisito do modo Sobrevivência (`docs/research/survival-and-stopped-time.md`).

## Como continuar sem regredir
1. Comportamento novo vai no sistema certo. O `Game` só ganha estado compartilhado ou API pública.
2. Uma regra de jogo nova vai num módulo puro com teste unitário, e o sistema só a aplica.
3. Não importe `game.ts` com valor dentro de `systems/` (só `import type`). O mesmo vale para `ui.ts` dentro de `screens/`, `hud/` e afins.
4. Antes de abrir a PR, rode:
   - `bun test`
   - `bun run build`
   - `bun run typecheck:server`
   - `bun run test:e2e` (sandbox, render e layout)

   Para mudanças de CSS, rode também a comparação de estilos computados descrita acima.
