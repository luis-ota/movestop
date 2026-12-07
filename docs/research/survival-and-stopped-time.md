# Planejamento: modo Sobrevivência e o uso do tempo parado

> Documento de planejamento e arquitetura, não de implementação. Serve para discutir a direção do jogo antes de abrir qualquer issue.

## 1. Modo Sobrevivência (roguelite de ondas infinitas)

### Ideia
Um modo **à parte da campanha**: ondas infinitas e cada vez mais difíceis, com melhorias escolhidas entre as ondas. A run termina quando o jogador morre, e a pontuação é a onda alcançada.

A proposta é construir um protótipo, jogar os dois modos lado a lado e **só depois decidir** a direção do jogo:
- só a campanha;
- só a sobrevivência;
- os dois, com a campanha servindo de introdução à sobrevivência, ou o contrário.

### O que muda em relação ao gênero
- **O tempo do mundo continua mandando.** O relógio da run, o ritmo das ondas e os chefes contam no tempo do mundo, não no tempo real. Ficar parado não faz a run avançar.
  - Isso inverte a pressão típica do gênero. Em survivors, o tempo real empurra o jogador. Aqui, quem empurra é o próprio jogador, porque só o movimento faz o tempo correr.
- **Mira e ataques manuais.** A parte roguelite está nas melhorias e na escalada das ondas, não no ataque automático.
  - Pergunta em aberto: testar um ataque automático leve (por exemplo, só o corte) para ver se combina?
- **Entre as ondas, escolher 1 de 3 melhorias.** Exemplos:
  - +1 bala no pente;
  - recarga do corte menor;
  - janela de aparar maior;
  - Iai acerta mais alvos;
  - bala atravessa um inimigo;
  - dash mais longo.
- **Chefes recorrentes.** A cada 10 ondas vem um chefe: o Ronin, depois o Relojoeiro, depois versões reforçadas.
- **Arena fixa no começo**, uma ou duas, com cobertura e barris. Arenas sorteadas ficam para depois.

### Como encaixa no código atual
O estado de hoje:
- O jogo tem `mode: 'menu' | 'game' | 'duel'` em `src/game/game.ts`.
- As fases são `LevelDef` com ondas fixas (`waves: Spawn[][]`) em `src/game/levels.ts`.
- O sandbox já monta uma arena própria: `startSandbox` → `buildSandboxLevel` → `loadLevel`.
- O posicionamento seguro e semeado está em `placeSpawn` / `selectSpawnCell`.

O modo novo segue o mesmo caminho do sandbox. Por partes:

1. **`src/game/survival.ts`, com as regras puras** (testáveis sem Three.js):
   - **Diretor de ondas.** Cada onda tem um orçamento que cresce com o número da onda, e cada tipo de inimigo tem um custo.
     - Os tipos vão sendo liberados ao longo da run: Atirador cedo, Sombra e Monge depois.
     - O diretor também decide elites (com mais vida ou velocidade) e os chefes.
     - O sorteio usa uma semente: a mesma semente gera as mesmas ondas.
   - **Catálogo de melhorias.** Cada melhoria tem id, raridade, limite de pilhas e efeito. O diretor sorteia 3 sem repetir.
   - **Estado da run.** Onda atual, abates, melhorias, semente e tempo do mundo decorrido.
2. **`Game.startSurvival(seed)`.** Carrega a arena com `loadLevel`. No lugar de ler a próxima onda de `level.waves`, `spawnWave` pede a próxima ao diretor. O posicionamento continua no `placeSpawn`.
3. **`PlayerStats`, para juntar os números do jogador.** Hoje munição, recargas e janelas vêm de `levels.ts` e `difficulty.ts`.
   - As melhorias precisam de um valor derivado: base + dificuldade + melhorias, lido pelo combate.
   - É a maior refatoração do plano e deve vir primeiro, separada.
   - A campanha se beneficia também, porque os números do jogador ficam num lugar só.
4. **UI:**
   - a entrada "Sobrevivência (Experimental)" no menu;
   - a tela de escolha de melhoria;
   - o HUD com a onda e as melhorias ativas;
   - o fim de run, com onda, abates e recorde.
5. **Persistência.** O recorde fica salvo localmente numa chave própria (`movestop.survival.v1`), separado do save da campanha.
   - No começo não há moedas nem loja.
   - O ranking online só depois da decisão de direção.

### Riscos
- **Desempenho.** O gênero pede muitos inimigos, e hoje o jogo é medido com cerca de 10. Para chegar perto disso:
  - um limite de inimigos simultâneos (20 a 30);
  - reaproveitar malhas em vez de recriar;
  - medir o `updateEnemies` e o `NavGrid` antes e depois.
- **Legibilidade.** Com muitos inimigos, os ataques simultâneos viram ruído. As fichas de ataque (do planejamento da IA) ajudam muito aqui.
- **Balanceamento.** As melhorias mexem em números que a campanha assume fixos. O `PlayerStats` isola isso.

### Ordem sugerida
1. `PlayerStats`, sem mudar o comportamento.
2. O diretor de ondas e o catálogo de melhorias, com testes.
3. O protótipo jogável numa arena, marcado como Experimental.
4. Uma rodada de testes de jogo e a decisão de direção.

## 2. O tempo parado como ferramenta (hoje há pouco incentivo)

### O problema
O centro do jogo é "pare e o mundo congela", mas parar quase não dá vantagem:
- parado, o jogador vê a cena, mas não ganha nada além de tempo para pensar;
- quem anda sem parar e reage por reflexo joga quase igual a quem para e lê a cena.

A mecânica que define o jogo está subaproveitada. O objetivo é fazer **parar ser uma decisão interessante**, não só uma pausa.

### Direções possíveis
Para discutir, não para fazer todas.

**A. Parar para ver: informação que só existe parado**
- Com o tempo parado, aparecem as trajetórias das balas, o alvo do avanço do Ronin e o laser que o Relojoeiro está carregando.
- Andando, essa informação some ou fica mais fraca.
- É a direção mais barata e mais coesa: parar = ler. Não muda nenhuma regra de combate.

**B. Parar para planejar, andar para executar**
- Parado, o jogador marca inimigos ou pontos. Ao andar, a ação planejada acontece: o Iai percorre as marcas, ou um dash segue a rota marcada.
- É o que mais diferencia o jogo de outros do gênero, porque transforma o tempo parado numa fase de planejamento.
- É a direção mais cara e mexe na sensação de controle. Vale prototipar isolado no sandbox.

**C. Recompensar quem leu a cena**
- **Abate limpo:** abater com pouca distância andada desde a última parada dá foco.
- **Aparo lido:** aparar uma bala que estava visível enquanto o jogador estava parado vale mais que um aparo por reflexo.
- **Por um triz:** uma bala que passa perto sem acertar enche um pouco de foco, com limite.
- Regra de ouro: só ganha quem enfrentou uma ameaça real. **Parado sem perigo nunca rende nada**, senão vira farm.

**D. Medir e mostrar a eficiência**
- No fim da fase, mostrar a razão entre o tempo do mundo e o tempo real, os metros andados e uma nota de leitura (S/A/B).
- Isso deixa claro que existe outra forma de ser bom no jogo além de ser rápido.
- Talvez uma categoria de ranking por menor tempo do mundo, já que hoje o ranking por velocidade premia correr.

**E. Na Sobrevivência**
- Melhorias que só funcionam com o tempo parado. Por exemplo:
  - "parado por 1 s, a próxima bala atravessa";
  - "o primeiro corte depois de voltar a andar é crítico".
- Isso amarra o modo novo à mecânica central, em vez de ser um survivor genérico.

### Cuidados
- **Não punir quem joga rápido.** Os bônus são um caminho extra, nunca uma exigência para passar de fase.
- **Nada de farm parado.** Toda recompensa depende de uma ameaça real.
- **Acessibilidade.** As linhas de trajetória precisam funcionar com os filtros de cor e respeitar o movimento reduzido.
- **Combinar com a pulsação de ação.** Hoje uma ação faz o tempo correr a 0,6 durante a recarga dela (`src/game/timeflow.ts`). As ideias B e C precisam respeitar isso, para que agir parado continue tendo custo.

### Sugestão de caminho
1. Começar pela **A** (informação parada) e pela **D** (nota de leitura): são baratas e mostram rápido se os jogadores passam a parar mais.
2. Se funcionar, testar a **C** (foco por leitura).
3. A **B** (planejar e executar) é a aposta maior. Vale um protótipo isolado antes de qualquer decisão.
4. A **E** entra junto com o protótipo da Sobrevivência.
