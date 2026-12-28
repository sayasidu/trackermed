# trackermed

Painel de estudo para medicina. Site estático — basta servir os arquivos (GitHub Pages).

## Identidade visual · tema Rosé

O site usa a paleta **Rosé**: ameixa profunda, creme rosado, rosa framboesa e
blush, com degradê-assinatura rosa→lilás e modo escuro em tons de ameixa. Os
nomes das variáveis CSS antigas (`--cobalt`, `--acid`, `--ink`, `--paper`)
foram mantidos por compatibilidade — só os valores mudaram (em `app.css`).

## Casca do painel (menu, busca, perfil)

Todas as páginas do painel — inclusive a home — usam a mesma casca, definida em
`app.css` (seção "CASCA DO PAINEL") e montada por `theme.js` (`uiInit`):

- **Menu lateral agrupado** (Visão geral · Organização · Estudo · Desempenho),
  com ícones. O HTML do menu é estático e repetido em cada página; a lista
  `NAV` em `theme.js` espelha esse menu para a busca e para a barra do celular
  — ao criar/renomear uma página, atualizar os dois.
- **Busca rápida** (botão no topo do menu, `Ctrl/⌘+K` ou `/`): páginas, ações
  (novo plano, nova disciplina, registrar estudo, trocar tema), planos,
  disciplinas do plano em edição e próximas provas. Ignora acentos.
- **Perfil** (cartão no pé do menu): nome, aparência (claro, escuro ou
  automático — segue o sistema), atalho pra conta/sincronização e o
  **Recomeçar do zero**.
- **Celular (≤ 900px)**: o menu vira gaveta e aparece uma barra de abas fixa
  embaixo (Início · Histórico · Planejamento · Revisões · Menu).
- **Avisos** (`TrackerMedUI.toast`) com ação "Desfazer" onde faz sentido.

API: `window.TrackerMedUI = { toast, busca, perfil, renderPerfil, nome, nav }`.
Atalhos por URL usados pela busca: `planos.html?novo=1`,
`disciplinas.html?nova=1`, `disciplinas.html?edit=<id>`.

## Home · o painel do dia

`index.html` abre com a saudação pelo nome (bom dia / boa tarde / boa noite no
fuso de Cuiabá), um resumo em uma linha e quatro números: **Hoje**, **Semana**
(estudado × planejado), **Sequência** de dias e **Próxima prova**. Abaixo:

- **Sessões do dia** — os blocos planejados pra hoje nos planos em andamento;
- **Afazeres de hoje** — o mesmo widget do Histórico e do app;
- **Provas no radar** — provas do mês atual e do próximo, uma coluna por mês,
  com contagem regressiva. Reúne as provas das disciplinas
  (`trackermed.disciplinas.v1` e snapshots), a data de prova dos planos de
  residência/ENAMED (`trackermed.planos.v1`) e a prova avulsa do Dashboard
  (`trackermed.prova.v1`). **Planos concluídos e disciplinas
  concluídas/trancadas ficam fora do radar**;
- **Planos em andamento** e os totais gerais (somando todos os planos,
  inclusive os concluídos).

Na primeira visita a home pergunta o nome; depois ele é trocado no perfil. Tudo
se refaz sozinho quando o dia vira, quando a aba volta ao primeiro plano,
quando outra aba mexe nos dados e quando a nuvem sincroniza.

## Status de conclusão (planos e disciplinas)

Planos e disciplinas podem ser marcados como **concluídos** sem perder nada do
que foi cadastrado.

**Planos** (`planos.html`): no modal de edição (✎) há a caixa **"Plano
concluído"** com a data de conclusão; no cartão, os botões **✓ Concluir** /
**↺ Reabrir**. Concluir grava `concluido: true` + `concluidoEm` (semestres
também recebem `status: 'fechado'` + `fechadoEm`, formato antigo que continua
valendo) e **tira o plano dos ativos** — disciplinas, planejamento e sessões
ficam no snapshot (`trackermed.semestres.v1`) e seguem aparecendo no Histórico
e no calendário geral. Reabrir (desmarcar a caixa ou o botão) limpa as marcas e
reativa o plano, se houver vaga entre os 3 ativos. A lista tem o filtro
**Todos · Em andamento · Concluídos** (guardado em
`trackermed.planos.filtro.v1`) e separa as duas seções. Helpers:
`TrackerMedContext.isConcluido(p)`, `.concluidoEm(p)`, `.concluir(id, data)`,
`.reabrir(id)`.

**Disciplinas** (`disciplinas.html`): no modal de edição há a caixa
**"Disciplina concluída"** (+ data); no cartão, **✓ Concluir** / **↺ Reabrir**.
Concluir grava `status: 'concluida'`, `concluidaEm` e `statusAntes` (o status
pra onde ela volta ao ser reaberta). Disciplina concluída sai das metas, das
sugestões do planejamento e do radar de provas (as páginas já filtravam por
`status === 'em-curso'`), mas aulas, provas, conteúdos, materiais e sessões
continuam guardados. Filtro **Todas · Em andamento · Concluídas** (+ Trancadas,
quando houver), guardado em `trackermed.disciplinas.filtro.v1`. Os números do
topo (aulas/semana e meta) somam só o que está em curso.

Ao salvar a edição de um plano ou disciplina, o objeto antigo é preservado e só
os campos do formulário são reescritos — notas e campos extras não se perdem.

Atalhos de personalização e manutenção:

- **Recomeçar do zero**: dentro do **Perfil** (cartão no pé do menu), com
  confirmação dupla — apaga todos os dados E configurações (nome, tema,
  planos, leituras…). Com a conta conectada, a limpeza vale também pra nuvem.
  Também disponível em app → Conta.
- **Excluir leituras individualmente**: nas listas "Materiais em andamento"
  do Histórico e do Planejamento, o botão 🗑 remove só aquela leitura (as
  sessões já registradas no histórico ficam).
- **Sessão manual / reservar sessão**: além da sugestão automática, dá pra
  reservar à mão a matéria que vai estudar no dia, com horário de início e
  término (ou tempo planejado) e, opcionalmente, a atividade/etapa — em **Planejamento**
  (botão "+ Sessão manual" ou clique num horário vazio da grade) e em
  **Histórico** ("+ Reservar sessão", com a opção "Salvar e iniciar" o
  cronômetro). O registro é o mesmo bloco de estudo dos gerados
  automaticamente, então aparece nas duas telas, no calendário geral e segue o
  fluxo normal de cronômetro, progresso e conclusão.

## Afazeres do dia (lista de tarefas)

Lista simples de tarefas por dia, separada das sessões de estudo — pra anotar
o que precisa sair do papel (ler, resolver, revisar, entregar…) e marcar ao
concluir. Mora no **Histórico**, numa caixa própria logo abaixo de "Planejado
pra hoje", e segue o dia selecionado na faixa da semana (dá pra deixar tarefas
pra amanhã ou rever as de ontem). A tela inicial do **app** (`app.html`)
mostra a mesma lista, sempre de hoje. Em cada tarefa: tocar no texto ou na
caixa marca/desmarca, ✎ edita no lugar (Enter salva, Esc cancela), 🗑 exclui;
o cabeçalho mostra "x de y concluídas" e, se houver, "limpar concluídas". Em
"hoje", as tarefas de dias anteriores que ficaram sem concluir aparecem num
bloco à parte, com o dia de origem, e podem ser trazidas pra hoje uma a uma ou
todas de uma vez.

Dados na chave `trackermed.tarefas.v1` (`{ id, data, texto, feito, criadoEm,
feitoEm, ordem, movidaDe? }`); por ter o prefixo `trackermed.`, entra na
sincronização da nuvem, no backup e no "Recomeçar do zero" sem configuração
extra. Motor e widget ficam em `theme.js` (`window.TrackerMedTarefas`), então
qualquer página monta a lista com `TrackerMedTarefas.render(el, 'YYYY-MM-DD')`.

## Horário de início e término das sessões

Nos modais de sessão do **Histórico** ("+ Registrar estudo" e "+ Reservar
sessão") e do **Planejamento** ("+ Sessão manual") dá pra anotar, em horas e
minutos, quando a sessão começou e quando terminou (ex: início 14:00, término
16:30). Os três campos — início, término e tempo — andam juntos:

- o término é preenchido sozinho (início + tempo) enquanto você não digita um;
- digitando o término, o tempo passa a ser término − início (14:00 → 16:30 =
  2h30), e o tempo ainda pode ser ajustado depois (se houve pausa, por
  exemplo) sem mexer no término digitado;
- só o término, no registro, calcula o início (término − tempo);
- término antes do início é avisado no preview e bloqueia o salvamento.

O bloco guarda `ini`/`fim` como sempre (é o que a lista do dia e a grade
mostram) e, quando o término foi digitado à mão, a marca `horarioManual: true`
— é ela que diz ao ✎ pra respeitar esse término ao editar o tempo.

## Diário de estudo (Histórico) — planejar, registrar e acompanhar

O **Histórico** funciona como planejador + diário integrados. Tudo gira em
torno de três conceitos, guardados nas chaves que o site já usava:

- **Sessão** — um bloco em `trackermed.plan.v1` (o mesmo formato do
  Planejamento). Carrega o tempo *reservado* (`minutos`), o *realizado*
  (`minutosFeitos`), se foi *encerrada* (`feito`), a data real (`data`) e,
  opcionalmente, a atividade/etapa (`materialId`). É dela que Dashboard,
  Gráficos e app somam as horas.
- **Atividade** — o que a aluna quer concluir (ler o cap. 12, assistir a
  aula X). Cada **etapa** dela (leitura, resumo, questões, revisão,
  flashcards…) é um material em `trackermed.materiais.v1` ligado ao grupo por
  `atividadeId`, com unidade, total e log próprios — concluir a leitura não
  conclui o resumo. Materiais antigos são atividades de uma etapa só; nada
  precisa migrar.
- **Avanço** — lançamento no log da etapa (`{ data, qtd, de, ate, sessaoMin,
  blocoId }`). Páginas, minutos e % são *posição* ("parou na página 8" → o
  avanço é a diferença pra última posição); questões, capítulos e itens são
  quantidade.

O que o site calcula sozinho, por etapa: feito/restante/%, **tempo
realizado** (soma das sessões ligadas), **tempo reservado** (sessões ainda em
aberto), **estimativa restante** (a definida pela aluna vence, descontando o
que ela estudou depois; sem ela, o ritmo medido; sem ritmo, a proporção tempo
× avanço) e a **situação** (não iniciada / em andamento / concluída).
Corrigir ou excluir um registro recalcula tudo — e sessão reagendada nunca
conta duas vezes (o que foi feito fica no dia original, só o restante muda de
data).

Fluxo de uso, com o exemplo "ler o cap. 12 do Harrison (20 páginas)":

1. **+ Nova atividade** (ou "+ etapa" numa existente): matéria, nome, etapa
   *Leitura*, 20 páginas, prazo e estimativa opcionais.
2. **⏱ reservar** no cartão da etapa (ou "+ Reservar sessão" no dia): data,
   horário de início e término (ou tempo) — vira um bloco pendente, visível
   na faixa da semana, na lista do dia e na grade do Planejamento.
3. **+ Registrar estudo** (ou "+ sessão" no cartão): matéria, data e tempo
   bastam — ou início e término (14:00 → 16:30), que calculam o tempo. Em
   *Detalhes*, a etapa e "parou em que página?" (5), conteúdo, anotações,
   tempo reservado, sessão encerrada ou não. **Concluí este conteúdo** (fora
   dos detalhes) manda o conteúdo pras revisões. Serve pra registrar depois,
   em qualquer data, sem cronômetro. O cronômetro (▶) desemboca no mesmo
   modal, já preenchido.
4. O cartão mostra: 5 de 20 · restam 15 · 25% · realizado 2h00 · reservado
   1h30 (próx. dom 1/11) · faltam ~6h (pelo ritmo) · em andamento. Amanhã,
   "parou na 8" → 8 de 20 (40%).
5. Reorganizar: ✎ corrige qualquer sessão (tempo, data, etapa, quantidade),
   ⇄ reagenda o que ficou pra trás, ○ encerra, "registros" lista sessões e
   avanços da etapa com ✎/🗑, "✎ estimativa" define o tempo que ainda falta.

Outras chaves: `historicoEstudos` (feed das sessões e revisões) agora
sincroniza na nuvem, entra no backup e no "Recomeçar do zero".

## Sessões de revisão — registrar e editar sem cronômetro

Revisão feita fora do cronômetro também conta. Em **Revisões** (botão
"✓ Registrar revisão feita", "✎ registrar sem cronômetro" na linha de cada
revisão, ou o ○ de uma revisão pendente) e no **Histórico** (botão
"✓ Registrar revisão" do dia, ✎ ou ○ num item de revisão) abre a mesma
janela, que pede:

- **data** em que a revisão foi feita (hoje, ontem, o dia agendado ou
  qualquer data passada — nunca futura);
- **tempo** em horas e minutos (atalhos de 15 min a 2h);
- **o que revisou** (texto livre; começa com o conteúdo da revisão);
- **atividades**: resolução de questões, leitura de resumos, revisão
  teórica, flashcards, mapa mental/esquema, videoaula, caderno de erros ou
  outra (com descrição). Com *questões*, pede quantas e quantas acertou.

A mesma janela edita qualquer sessão já lançada — inclusive a que o
cronômetro contou — e tem **Apagar sessão** (a revisão volta a ficar
pendente; a avulsa some). Em modo "registrar", dá pra escolher uma revisão
pendente (atrasadas e de hoje primeiro) ou criar uma **revisão avulsa**
(matéria + conteúdo) na hora.

Tudo mora no arquivo compartilhado `revisoes.js` (motor
`TrackerMedRevisoes`, CSS com prefixo `trv-`), carregado com `?v=3` em
`revisoes.html` e `historico.html` e listado no `CORE` do `sw.js` (mesma
regra de `?v=` / `VERSION` dos simulados). Como os dados ficam ligados, sem
duplicar:

- **Um bloco por revisão.** O tempo de uma revisão vive num único bloco
  `tipo: 'revisao'` de `trackermed.plan.v1` (é dele que Home, Dashboard,
  Gráficos e o "Estudado hoje" somam as horas). O motor acha esse bloco por
  `revBlocoId` → `blocoId` → `revHistId` → `parentId` + `revisaoOrdem`, só
  entre blocos de revisão — nunca o bloco de estudo que originou a revisão.
  Se não houver bloco (avulsa, revisão única), cria um (`registroRev: true`).
  Editar troca `minutosFeitos`/`data` desse bloco e o muda de semana se a data
  mudou; nunca cria um segundo.
- **O feed acompanha o bloco.** A entrada em `historicoEstudos` guarda
  `concluido`, `minutos` (= o total do bloco), `realizadaEm` (dia em que foi
  feita), `sessaoConteudo` (o que revisou), `atividades` (lista de chaves) e
  `atividadeOutra`, `questoes`/`acertos`/`percentual`, `revBlocoId`,
  `editadoEm`, `registroManual` e `minutosEstimados` (a estimativa de antes,
  pra voltar se a sessão for apagada).
- **Um registro de questões por revisão.** As questões da revisão viram um
  único registro em `trackermed.simulados.v2` (`revHistId`); editar atualiza
  esse registro, tirar as questões o remove, e uma nova rodada do cronômetro
  soma nele. O campo "Resolução de questões" da janela é o mesmo componente do
  registro de estudo (`TrackerMedSimulados.campoQuestoes`, uma atividade só):
  tipo (✅ bloco de questões, o padrão dos novos, ou 📝 simulado), total,
  acertos, erros e tempo de resolução (se vazio, vale o tempo da revisão; não
  pode passar dele). Registros antigos mantêm o tipo que tinham.
- **Sincronia.** O motor dispara o evento `tmrevisoes` e as duas páginas
  também escutam `storage` (outra aba) e `tmsync` (nuvem). Planos de
  semestres fora de foco (`trackermed.semestres.v1`) também são lidos e
  gravados.
- **Revisões antigas.** Ao abrir as páginas, `reconciliar()` cria o bloco
  que faltava pras revisões concluídas com tempo que nunca entraram nas
  estatísticas (registro manual antigo), com id fixo `b-rev-<id>` — rodar de
  novo não duplica.

Mudanças de comportamento: o ○ de uma revisão sem tempo agora abre a janela
(antes contava os 30 min estimados como estudados); apagar uma revisão nascida
de um estudo não apaga mais o bloco do estudo; o ▶ de uma revisão nunca soma o
tempo no bloco do estudo de origem; e o "Estudado hoje" e a faixa da semana do
Histórico passam a somar as revisões feitas.

API: `abrir({ revId } | { blocoId } | { novo: true, data, discId, minutos })`,
`salvar(dados)`, `apagarSessao(revId)`, `sessaoDe(r)`, `resumoHTML(r)`,
`resumo()` (totais: tempo total/semana/hoje, sessões, feitas, pendentes,
atrasadas), `pendentes()`, `acharBloco(r)`, `removerBlocosDe(ids)` (antes de
apagar entradas do feed), `reconciliar()`, `onChange(fn)`.

## Estudos retroativos e o cronograma de revisões

Estudou e esqueceu de lançar? Dá pra abrir qualquer dia passado e registrar
(ou corrigir) o que foi feito nele — e as revisões contam a partir da **data
real em que o conteúdo foi concluído**, nunca do dia em que o registro entrou
no site.

**No Histórico**

- **📅 Ir para** (ao lado da faixa da semana) pula direto pra qualquer data;
  o botão vira **+ Registrar estudo · Ter 15/12** num dia passado. Atalho por
  URL: `historico.html?data=AAAA-MM-DD` (com `&registrar=1` já abre o
  registro).
- No registro (e no ✎ de qualquer sessão), a caixa **Concluí este conteúdo**
  fica à vista, fora dos detalhes. Marcada, a sessão entra em Revisões com
  `concluidoEm` = a data da sessão e `registradoEm` = o momento do
  lançamento. Data futura é recusada (conclusão só do que já aconteceu). A
  caixa mostra de que dia as revisões vão contar.
- Sessão antiga que fechou o conteúdo mas não foi marcada: abre o dia, ✎,
  marca a caixa, salva. O item do dia passa a mostrar **✓ concluído ·
  configurar revisões** (ou **· revisões configuradas**).
- **Corrigir a data** de um estudo cujas revisões já estão configuradas
  recalcula as revisões **pendentes** a partir da nova data (a caixa mostra
  pra onde cada uma vai antes de salvar). As já feitas — ou com tempo contado
  pelo cronômetro — ficam como estão, com data, tempo e atividades.
- Depois de salvar, o aviso traz **Configurar revisões**
  (`revisoes.html?configurar=<id>`).

**Em Revisões — a etapa de configuração**

Cada conteúdo mostra a trilha das três etapas:
**✓ Estudo concluído · ter 15/12** (· lançado hoje, se foi retroativo) ›
**✓ Revisões configuradas** (ou o botão **⚙ Configurar revisões**, enquanto
pendente) › **↻ 1 de 3 feitas · 1 atrasada · próxima ter 22/12**, e as datas
reais de cada revisão (feita ✓, atrasada, agendada). Salvar a configuração
marca **só** a etapa de configuração (`revConfigured` + `revConfiguradaEm`):
as revisões continuam pendentes até serem feitas.

- **Filtros**: Tudo · ⚙ Configuração pendente · ✓ Revisões configuradas ·
  ↻ A revisar (guardado em `trackermed.revisoes.filtro.v1`;
  `revisoes.html?filtro=configurar`). Um aviso no topo conta os conteúdos
  aguardando configuração.
- O editor pede a **data em que você concluiu o estudo** (já preenchida com
  `concluidoEm`, nunca hoje por padrão; máximo hoje) e mostra cada data —
  "já passou" quando a revisão nasce atrasada. Reconfigurar mantém as
  revisões feitas.

**Motor** (`revisoes.js`, hoje `?v=3`): `configurar(id, intervalos,
dataDeConclusao)` refaz só as pendentes, numera de novo e marca a
configuração; `rebasear(id, novaData)` é o que o Histórico chama quando a data
do estudo muda; `etapas(r)` devolve o retrato da trilha; `previsao(intervalos,
data)`, `resumoConteudos()`, `ehConteudo(r)`, `configurada(r)`,
`concluidoEmDe(r)` (entrada antiga sem `concluidoEm` usa a data do feed, que
sempre foi o dia do estudo). Os blocos de revisão no planejamento são movidos
junto, em qualquer plano (inclusive fora de foco).

## Revisões atrasadas primeiro

O que está atrasado e o que é pra hoje aparece sem precisar procurar:

- **Página Revisões.** Em "Tudo" e "↻ A revisar", a lista vem pela urgência:
  **⚠ Atrasadas** (a mais antiga em cima, com "atrasada há N dias"), **Pra
  hoje**, **Próximas** (a mais perto em cima, "amanhã", "em N dias") e, por
  último, **Conteúdos e revisões feitas**, por data, da mais recente pra mais
  antiga (como era a lista inteira). Os filtros de conteúdo (configuração
  pendente / configuradas) continuam só por data.
- **Home.** Uma faixa logo abaixo da saudação diz quantas revisões estão
  atrasadas e quantas são pra hoje, lista as três mais antigas e leva a
  `revisoes.html?filtro=arevisar`. Some quando não há nenhuma. A frase do topo
  também cita as atrasadas.
- **Afazeres** (Home, Histórico e app). As revisões programadas atrasadas
  ficam num bloco próprio no topo, da mais antiga pra mais recente, **sem o
  limite de 7 dias** (que continua valendo pros estudos pendentes).
- **Menu.** O item Revisões do menu lateral e da barra de abas do celular
  mostra quantas revisões há até hoje (atrasadas + de hoje), em vermelho
  quando alguma está atrasada.

A contagem da Home e do menu (`TrackerMedUI.revisoesPorFazer()` em
`theme.js`) lê `historicoEstudos`, que vale pra todos os planos, com a mesma
regra de "revisão a fazer" do `revisoes.js` (`ehItem`). Os afazeres seguem o
plano em foco, como o resto da agenda automática.

## Folga e férias — o site fecha e tudo é adiado (`folgas.js`)

O aluno marca um dia de folga ou um período de férias no Planejamento
("☀️ Folga ou férias"). Nesses dias o site não funciona, e o que estava
planejado vai pra depois da volta.

**A plaquinha.** Em todas as páginas e no app, "Fechado para descanso. /
Retorno programado para o dia [data]." O botão "Quero estudar" nunca abre
nada: vira a placa pra "Produtividade ou crueldade mental? / (Ainda não
sabemos.)". Abrir o site de novo no mesmo dia já mostra o verso. "Mudar a data
de retorno" é a única saída: voltar hoje, antes ou depois reorganiza o que foi
adiado. Se a folga começa com a página aberta, um cronômetro rodando ou uma
janela aberta seguram a plaquinha até terminar. O bloqueio é só da tela:
sincronização, cópias e dados seguem funcionando.

**O que é adiado** (a janela mostra tudo antes de confirmar, sem gravar nada):

| O quê | Pra onde vai |
|---|---|
| Sessões de estudo | 1º horário livre depois da volta, sem passar das horas de cada dia (`planejamento.disponibilidade`) nem cair em aula ou rotina. Todos os planos em andamento, não só o em foco. |
| Revisões | mesma ordem, até 3 adiadas por dia; as seguintes do mesmo conteúdo andam junto, pra manter o intervalo. As que já estavam atrasadas continuam atrasadas. |
| Simulados agendados | 1º dia livre; dá pra desmarcar o que tem data fixa. Do tipo "prova" já vem desmarcado. |
| Tarefas anotadas à mão | dia da volta. |
| Provas | nunca mudam; o site avisa se alguma cai no descanso ou se algo vai parar depois dela. |

Pode começar hoje: o que já foi registrado fica e só o que falta é adiado. Dia
passado não pode ser marcado.

**Mudar e desmarcar** devolvem primeiro tudo ao lugar de antes e, se for o
caso, adiam de novo com as datas novas: o resultado é o mesmo de ter marcado
assim desde o início. O que o aluno mexeu ou estudou depois não é tocado. Antes
de adiar, uma cópia de segurança (`antes-folga`).

**Nas contas.** Folga não soma nem quebra a sequência, não gera atraso, não
conta na regularidade dos Gráficos nem nas janelas de ritmo do Dashboard, e a
meta da semana encolhe com as horas que sobram (`TrackerMedFolgas.fator`).
"Gerar sugestão" pula esses dias, revisões novas caem depois deles, e sessão
manual, arrastar, reagendar e etapa nova são recusados neles.

**Dados.** `trackermed.folgas.v1` (sincroniza por registro, como as outras
listas): `[{ id, ini, fim, tipo: 'folga'|'ferias', criadoEm, manter, movidos }]`.
`manter` são os simulados que ficam no lugar; `movidos` guarda de onde saiu cada
registro (é o que permite desfazer) e some quando a folga termina. O registro
adiado ganha `adiadoDe` (a data original), que a grade mostra como "era 31/12".
`varrer()` roda pouco depois de abrir o site e recolhe o que cair numa folga por
outro caminho (um aparelho com a versão antiga, por exemplo).

## Quando começar cada assunto — datas de início agendadas (`inicios.js`)

O aluno dá uma data de início a um conteúdo inteiro ou a cada subtema (tópico),
e ela já fica no Planejamento. A janela abre por "📅 quando começar", no cartão
da matéria em Disciplinas, ou por "📅 Início dos assuntos", no Planejamento, e
mostra "Sua sequência": o que tem data em todas as matérias, em ordem.

**No dia.** Se a matéria tem uma sessão ainda sem conteúdo, o início entra nela;
senão, aparece "sem horário" e sem meta de tempo. A grade e os Afazeres mostram
a etiqueta "começa". Um conteúdo começa na data mais cedo entre a dele e as dos
subtemas; se caem no mesmo dia, aparece uma vez só (o subtema). Dá pra agendar
até dois anos à frente.

**Mudar.** Trocar a data na janela ou mover a sessão no Planejamento dá no mesmo.
Ao mudar uma data, a janela oferece "Mover junto": as próximas da mesma matéria
andam os mesmos dias. Tirar a data tira o início; a sessão que o recebeu volta a
ficar sem conteúdo. Se o dia passa sem estudo, a data fica em vermelho até o
aluno escolher outra ("começar hoje" ou um dia); nada muda sozinho.

**Com o resto do site.**

| O quê | O que acontece com os inícios |
|---|---|
| Gerar sugestão | não apaga nem repete; o início ganha o horário da sessão gerada no dia dele. Matéria com todos os conteúdos no futuro só entra a partir do primeiro início, e a meta da semana acompanha. |
| Limpar semana, recarregar | ficam; a sessão sugerida em volta sai. |
| Folga e férias | vão pra depois da volta, na mesma ordem; os seguintes andam se seriam ultrapassados (aparece na prévia). Dia de folga é recusado como data. |
| Disciplinas | renomear leva o nome novo pra sessão; apagar o conteúdo ou o tópico tira o início pendente. |

**Dados.** Não existe outra data guardada: o início É uma sessão de
`trackermed.plan.v1` com `inicio: true` e `conteudoId`/`topicoId`. `inicioNela`
(`'auto'` ou `'manual'`) marca o que entrou numa sessão que já existia e diz o
que ela era antes. Sincroniza como qualquer sessão. Se dois aparelhos sem
internet derem datas diferentes ao mesmo assunto, vale a mais cedo, e a sobra sai
na próxima vez que a data for mudada.

## Simulados, provas e simulado diagnóstico

Tudo o que é "treino por questões" mora num lugar só — a chave
`trackermed.simulados.v2` de sempre — e é cadastrado pela mesma janela, que
vive no arquivo compartilhado `simulados.js` (motor `TrackerMedSimulados`:
dados, cálculos, janela de cadastro, o painel "Simulados e provas" e o CSS
deles, com prefixo `tms-`).

**Onde aparece**

O painel **Simulados e provas** é um componente só (`TrackerMedSimulados.painel`),
montado em duas páginas: resumo (registros · média · questões), o último
diagnóstico com as áreas a priorizar e os registros mais recentes, com
Editar/Excluir, "Mostrar mais" e o link pra página completa. O botão
**+ Registrar simulado ou prova** fica na moldura de cada página e abre a mesma
janela.

- **Planejamento** (`plannerstudy.html`) — na coluna lateral, logo abaixo do
  Histórico de sugestões (formato `coluna`, 5 registros por vez).
- **Histórico** (`historico.html#simBox`) — seção própria, entre "Atividades em
  andamento" e "Últimos 7 dias" (formato `largo`, uma linha por registro, 6 por
  vez). O registro novo já nasce com a data do **dia selecionado** na faixa da
  semana (dia futuro vira hoje).
- **Simulados** (`simulados.html`) — três categorias em abas:
  - **Simulados, provas e testes**: a lista de sempre, agora com o tipo
    (📝 simulado · 🎓 prova · ✏️ teste), filtro por tipo e a régua de
    classificação (Refazer… Sensacional).
  - **Questões** (`simulados.html#questoes`): os blocos de questões (banco de
    questões, lista, app), com blocos feitos, questões resolvidas,
    aproveitamento e tempo médio por questão, e filtro por origem (Histórico,
    revisões ou cadastrados ali).
  - **Simulado diagnóstico** (`simulados.html#diagnostico`): o ponto de partida
    por área do conhecimento.

**Uma informação, três telas — sem cadastrar duas vezes.** Planejamento,
Histórico e Simulados leem e gravam a mesma chave pelo mesmo motor: nenhuma
página guarda cópia própria, então o que é registrado, editado ou apagado numa
já é o que as outras mostram. Os painéis se redesenham sozinhos quando os
registros mudam:

| De onde veio a mudança | Como o painel fica sabendo |
|---|---|
| A própria aba salvou ou apagou | evento `tmsimulados` (disparado por `save`) |
| Outra aba aberta (Planejamento ↔ Histórico ↔ Simulados) | evento `storage` |
| Outro aparelho, pela nuvem | evento `tmsync` do `sync.js` |
| Voltar pela seta do navegador, ou a aba/app voltar ao primeiro plano | `pageshow` / `visibilitychange` |

Nas três últimas o painel compara com o que viu por último e só redesenha se
algo mudou; com a janela de registro aberta, o aviso espera ela fechar (a lista
não pula durante a digitação e nada se perde).

A **revisão feita por questões** (cronômetro de revisão do Histórico → "Como
você revisou?" → Questões) continua gerando o registro sozinha — gravado pelo
motor, então aparece na hora nos painéis, marcado com "↻ de uma revisão". As
novas nascem como **bloco de questões** (aba Questões); quem já existia segue
como simulado.

**Conteúdos abordados** — além de um conteúdo específico do plano, a seleção
tem sempre **📚 Todos os conteúdos** (`conteudoId: '__todos__'`), para simulados
e provas que misturam disciplinas. No Dashboard esse registro entra na conta do
plano, mas nunca aparece em "conteúdos a reforçar" (não é um conteúdo só).

**Simulado diagnóstico** — por área você informa o **total de questões** e os
**acertos**; **erros** e **% de aproveitamento** saem sozinhos (e, se preferir
digitar os erros, os acertos é que são calculados). As áreas começam nas 5
grandes áreas e podem ser trocadas pelas disciplinas do plano, pelas do último
diagnóstico ou digitadas à mão. A aba mostra:

1. **Geral** — aproveitamento, questões, acertos, erros e a variação desde o 1º.
2. **Desempenho por área** — da mais frágil à mais forte, com barra, marca da
   meta (70%) e situação. As faixas são referência do site pra ordenar o
   estudo, não um critério oficial: **crítico** < 50% · **reforçar** 50–69% ·
   **consolidar** 70–84% · **ponto forte** ≥ 85%. Área com menos de 10 questões
   é sinalizada como amostra pequena.
3. **Por onde começar** — as até 3 áreas abaixo da meta, com a fatia dos erros
   que cada uma concentra.
4. **Evolução ao longo do tempo** — a partir do 2º diagnóstico: curva do
   aproveitamento geral e, por área, primeiro registro × mais recente.
5. **Diagnósticos registrados** — o mais antigo é a linha de base.

**Formato do registro** (compatível com o que já existia — registro sem `tipo`
é tratado como simulado):

```js
{ id, tipo: 'simulado' | 'prova' | 'teste' | 'questoes' | 'diagnostico',
  materia, questoes, acertos,
  tempo: 'HH:MM' | '',     // tempo de resolução (não entra nas horas estudadas)
  data: 'AAAA-MM-DD', planoId, planoNome, conteudoId, conteudoNome, ts,
  sessaoBlocoId, origem: 'historico',      // só se veio de uma sessão do Histórico
  fromRevisao, revHistId,                  // só se veio de uma revisão
  areas: [{ nome, questoes, acertos }] }   // só no diagnóstico; questoes e
                                           // acertos do registro são a soma
```

Home e Dashboard somam todos os tipos (são questões feitas do mesmo jeito); o
painel (Planejamento e Histórico) conta tudo menos o diagnóstico; a aba
"Simulados, provas e testes" conta esses três tipos, a aba Questões conta os
blocos de questões, e o diagnóstico tem os números dele na própria aba.

### Agendar simulados, provas e testes (planejar → concluir)

Dá pra **planejar** um simulado, uma prova, um **teste** (tipo novo: quiz ou
bateria curta de questões) ou um diagnóstico para hoje ou uma data futura, sem
que ele conte como feito. A janela de registro tem, no topo, a escolha
**✓ Já fiz · registrar o resultado** × **📅 Vou fazer · agendar**. No
agendamento entram data planejada (obrigatória), horário, questões previstas e
duração prevista (opcionais).

- **Planejamento** (`plannerstudy.html`): o botão principal do painel é
  **📅 Agendar simulado, prova ou teste**; os agendados aparecem no cabeçalho
  do dia na grade da semana e no **Calendário geral** (borda tracejada lilás;
  laranja quando atrasado). Clicar num deles abre o agendamento.
- **Histórico** (`historico.html`): botões **📅 Agendar** e **+ Registrar
  resultado** (com um dia futuro selecionado, "Registrar" vira agendamento
  daquele dia). Na lista do dia selecionado entram os agendados pra ele
  (`📅 agendado`, ○ conclui, ✎ edita) e os realizados nele (`✓ realizado`, com
  o %); a faixa da semana ganha um ponto lilás nos dias com agendamento.
- **Simulados** (`simulados.html`): a agenda fica no topo da aba "Simulados,
  provas e testes"; o filtro de tipo ganhou "Só testes"; a aba do diagnóstico
  tem **📅 Agendar diagnóstico** e, quando houver algum, o bloco
  "📅 Diagnósticos agendados".

**No painel (as três telas)** há duas seções separadas: **📅 Agendados** — do
mais próximo ao mais distante, com a situação *Agendado*, *Hoje* ou *Atrasado*
(data passou e não tem resultado) e as ações **✓ Concluir**, **Editar** e
**Cancelar** — e **✓ Realizados**, os resultados de sempre. Cancelar não apaga:
o registro vai para "Ver cancelados", de onde pode ser **reagendado** ou
excluído. Abrindo um agendamento pela grade, pelo calendário ou pela lista do
dia, a própria janela tem **Cancelar agendamento** (o botão de sair vira
"Fechar"). Se o registro foi concluído ou cancelado em outra aba/aparelho com a
janela aberta, salvar é recusado — nada é sobrescrito.

**Concluir** abre a mesma janela já no "Já fiz", com o histórico do
agendamento no topo e as questões previstas preenchidas; a data sugerida é a
planejada (se já chegou) ou hoje (se fez antes). Ao salvar, o **mesmo
registro** (mesmo id) vira resultado e passa a contar nas estatísticas — com
"Desfazer" no aviso. Resultado com data no futuro é recusado, com o atalho
"📅 Agendar para essa data".

**O que conta nas estatísticas:** só o realizado. Agendados e cancelados ficam
fora do resumo do painel, das estatísticas e da lista da página Simulados, do
diagnóstico (análise e evolução), da Home e do Dashboard
(`TrackerMedSimulados.realizado(s)`; Home e Dashboard, que leem a chave direto,
filtram `status` `'agendado'`/`'cancelado'`).

**Formato** — campos novos e opcionais no mesmo registro (sem `status` =
realizado, então nada antigo muda):

```js
{ ..., tipo: 'simulado' | 'prova' | 'teste' | 'diagnostico',
  status: 'agendado' | 'realizado' | 'cancelado',
  data,            // agendado: a data planejada · realizado: quando foi feito
  questoes, acertos,   // 0 enquanto agendado
  realizadoEm,     // ts do lançamento do resultado (quando veio da agenda)
  agenda: { criadoEm, data, dataOriginal, hora, questoes, tempo,   // previstos
            eventos: [{ em, acao: 'agendado' | 'reagendado' | 'cancelado' |
                        'reaberto' | 'concluido' | 'corrigido',
                        de, para, data }] } }
```

API nova do motor: `realizado`, `realizados`, `statusDe`, `agendados`,
`cancelados`, `agendadosDoDia`, `rotuloAgendados`, `dataPlanejada`, `horaDe`,
`atrasado`, `nReagendamentos`, `cancelar(id)`,
`agenda(el, { maxAgenda, tipos, titulo, seVazia })` (só o bloco da agenda) e
as opções de `abrir`: `{ modo: 'agendar' | 'registrar' }` e
`{ id, concluir: true }`.

Para mexer: `simulados.js` é carregado com `?v=4` em `simulados.html`,
`plannerstudy.html`, `historico.html` e `revisoes.html` e está na lista `CORE`
do `sw.js`. Mudou o arquivo → sobe o `?v=` nessas páginas e no `CORE`, e
incrementa o `VERSION` do `sw.js`.

Para pôr o painel em outra página: carregar `simulados.js?v=N` no `<head>`,
criar um elemento vazio e chamar
`TrackerMedSimulados.painel(elementoOuId, { layout: 'coluna' | 'largo', max: 5 })`.
O botão de registrar é da página — `TrackerMedSimulados.abrir({ tipo, data })`
(`data` opcional, `AAAA-MM-DD`). Quem desenha a própria lista (como
`simulados.html`) usa `TrackerMedSimulados.onChange(fn)`, que devolve a função
de cancelar.

### Simulados e blocos de questões lançados no registro de estudo

A janela **+ Registrar estudo** do Histórico (e o ✎ de uma sessão) tem a seção
**Atividades realizadas**: dá pra lançar quantos **📝 simulados** e
**✅ blocos de questões** a sessão teve, cada um com total de questões,
acertos, erros (um completa o outro), tempo de resolução e, opcionalmente, um
nome (sem nome, vale a matéria da sessão). A linha mostra o aproveitamento, a
classificação e o tempo por questão.

- **Um registro, sem cópia.** Cada atividade vira **um** registro em
  `trackermed.simulados.v2`, com `sessaoBlocoId` (o id do bloco da sessão em
  `trackermed.plan.v1`) e `origem: 'historico'`. A sessão não guarda os
  números: Simulados, aba Questões, painéis, Home e Dashboard leem esse mesmo
  registro. Data, matéria, plano e conteúdo seguem a sessão.
- **Editar e apagar.** Reabrir a sessão traz as atividades dela; tirar uma
  linha apaga o registro, mudar a data ou o conteúdo da sessão atualiza os
  registros, e apagar a sessão (ou o bloco no Planejamento) apaga as atividades
  dela (o aviso diz quantas). Corrigir os números pela página Simulados corrige
  o mesmo registro; ali a janela avisa "↳ Lançado numa sessão de estudo do
  Histórico" e a lista marca **↳ do Histórico**.
- **Agendados.** Se havia um simulado (ou prova/teste) agendado, a linha
  pergunta "Era um agendamento?": escolher um conclui o **mesmo** registro (vira
  realizado, com o evento `concluido` na agenda), em vez de criar outro.
- **Tempo.** O tempo de resolução é parte do tempo da sessão, não um tempo a
  mais: enquanto o "tempo estudado" não for mexido à mão, ele é preenchido com
  a soma das atividades, e salvar recusa atividades que somem mais que a
  sessão. As horas continuam vindo só dos blocos (nada é contado duas vezes).
- **Na lista do dia** as atividades aparecem dentro da própria sessão (sem
  linha repetida de simulado).

API do motor: `campoQuestoes(alvo, { multiplo, tipoPadrao, agendados, aoMudar })`
(o campo, usado no registro de estudo e, com uma atividade só, na revisão;
devolve `{ definir, ler, minutos, resumo, adicionar, vazio, atualizarAgenda }`),
`gravarDaSessao(blocoId, itens, { data, materia, planoId, conteudoId,
conteudoNome })` (cria, atualiza e remove para bater com a lista),
`removerDaSessao(blocoId)`, `daSessao(blocoId)`, `linhaAtividade(s)`,
`minDeTempo('HH:MM')` e `TIPOS_ATIVIDADE`.

## App no iPhone e iPad (PWA)

O site agora instala como app na tela inicial, com a tela `app.html` como início
(atalhos, resumo do dia, cronômetro e backup):

1. Abre o site no **Safari** do iPhone/iPad.
2. Toca em **Compartilhar → Adicionar à Tela de Início**.
3. O ícone do TrackerMed abre o app em tela cheia, funcionando offline.

## Sincronização na nuvem

Com uma conta (e-mail e senha), os dados sincronizam entre todos os aparelhos:
o login fica em **app → ↻ Conta e sincronização** (uma vez por aparelho; depois
todas as páginas do site sincronizam sozinhas em segundo plano). A junção é
feita registro a registro (detalhes em "Como a sincronização junta os dados",
abaixo) e no primeiro login de um aparelho que já tem dados o app pergunta qual
lado vale. O backup por
arquivo (Exportar/Importar na mesma tela) continua como plano B. A mesma tela
tem a opção **Começar do zero**, que apaga todos os dados de estudo (com
confirmação dupla) — com a conta conectada, a limpeza vale também para a nuvem
e os outros aparelhos.

Backend: Firebase (projeto `trackermed-b335e`) — Authentication (e-mail/senha) +
Cloud Firestore, plano gratuito. As chaves em `sync.js` são públicas por design;
a segurança está nas regras do Firestore, que devem ser estas (console →
Firestore → Regras):

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{uid}/{document=**} {
      allow read, write: if request.auth != null && request.auth.uid == uid;
    }
  }
}
```

Ao publicar mudanças no site, subir a versão em `sw.js` (`VERSION`) para o cache
offline trocar. As páginas do painel pedem `app.css?v=N` e `theme.js?v=N`
(quebra de cache): ao mexer nesses dois arquivos, subir o `N` nas páginas e na
lista `CORE` do `sw.js`. O mesmo vale para `sync.js?v=N` e `copias.js?v=N`,
pedidos por todas as páginas (o `app.html` incluso).

## Como a sincronização junta os dados (`sync.js`, versão 2)

- **Registro a registro.** Cada sessão, revisão, entrada do Histórico,
  simulado, atividade, tarefa, disciplina e plano é um registro (pelo `id`); as
  chaves que não são listas (nome, rotina, período, plano em foco…) valem como
  um registro só. Registros diferentes nunca brigam: entram os dois. Quando o
  mesmo registro muda em dois aparelhos, vale a edição mais recente daquele
  registro (hora da edição, não da chegada na nuvem; a hora nunca fica atrás
  da versão em que a edição se baseou). Apagar deixa uma marca de apagado com
  a hora, que segue a mesma regra contra uma edição feita no outro aparelho.
- **Por plano.** Disciplinas, planejamento, rotina, período e as outras chaves
  "vivas" ficam na nuvem separadas por plano (`chave@idDoPlano`). Trocar o plano
  em foco não muda dado nenhum; o que outro aparelho lança no plano X cai no
  plano X (nas chaves vivas, se X está em foco aqui, ou no snapshot dele em
  `trackermed.semestres.v1`). O plano em foco continua acompanhando o último
  aparelho que trocou, e a página mostra um aviso com **Atualizar**.
- **Gavetas** (`users/{uid}/r2/{gaveta}`): planejamento por semana, Histórico e
  simulados por mês, o resto numa gaveta por chave (e por plano). Uma gaveta
  nova não passa de ~700 KB (o Firestore aceita até 1 MiB); cheia, abre a
  seguinte (`+2`, `+3`…). Campos: `k` (chave), `ns` (plano), `b` (gaveta), `up`
  (hora do servidor da última gravação) e `r` (`i<id>` → `{v, x, t, d, g}`:
  valor, apagado, hora, aparelho, semana).
- **Confere antes de gravar.** Cada envio é uma transação que lê as gavetas e
  só grava o registro se a versão daqui for mais nova; se a nuvem já tem uma
  mais nova, ela vem para o aparelho. Sem internet, nada vai para a fila do
  Firestore: o aparelho anota o que mudou e sobe quando a conexão voltar.
- **Baixar só o que mudou.** O aparelho guarda até onde já viu (`up`) e escuta
  só as gavetas gravadas depois disso (com 2 minutos de folga), em vez de ler
  tudo a cada página aberta. Isso poupa a cota grátis (50 mil leituras e 20 mil
  gravações por dia).
- **Estado do aparelho** (fora do backup e do "Recomeçar do zero"):
  `tmsync.meta.v2`, `tmsync.espelho.v2` (por registro, a última versão
  combinada com a nuvem) e `tmsync.visto.v2` (o que o aparelho tem e quando
  mudou). As abas do mesmo aparelho se revezam com Web Locks.
- **Vindo da versão 1** (`users/{uid}/kv/{chave}`, chave inteira): na primeira
  abertura da versão nova, cada aparelho guarda uma cópia de segurança
  ("Antes da sincronização nova"), junta o que tem com a nuvem antiga e a nova
  (registro a registro, usando o que a versão 1 sabia das próprias mudanças
  ainda não confirmadas) e passa a usar só as gavetas. O meta antigo
  (`trackermed.sync.meta.v1`) fica marcado como migrado, pra uma aba velha
  ainda aberta não aplicar a nuvem antiga por cima. A coleção `kv` fica como
  estava (não é mais gravada pela versão nova).
- **Regras do Firestore**: as mesmas de sempre (só o próprio usuário em
  `users/{uid}/**`).

## Rede de segurança dos dados (cópias e avisos)

Além da junção registro a registro, `copias.js` garante que nada some sem
volta:

- **Cópias automáticas** de todos os dados (as mesmas chaves do backup por
  arquivo), guardadas no IndexedDB do próprio aparelho (banco
  `trackermed-copias`; não sincronizam nem gastam cota da nuvem): uma por dia e
  outra antes de importar backup, recomeçar do zero, primeira sincronização,
  trocar o plano em foco, apagar um plano, voltar para uma cópia, na primeira
  abertura da sincronização nova e quando outro aparelho apaga muita coisa de
  uma vez (5 registros ou mais, ex.: "Recomeçar do zero" lá). Ficam as 14
  diárias e as 10 outras mais recentes (das trocas de plano, só as 4 últimas).
- **Tela "Cópias de segurança"** (Perfil → 🛟 Cópias de segurança, ou app →
  Conta): por cópia, **Trazer o que falta hoje** (só acrescenta, pelo id),
  **Voltar tudo pra esta cópia** (o estado atual vira cópia antes) e
  **Baixar** (arquivo no formato do backup, importável na tela Conta).
- **Aviso de sumiço** (da versão 1 da sincronização, que resolvia pela chave
  inteira): quando uma versão da nuvem desfazia algo daqui, aparecia uma faixa
  com **Trazer de volta** (repõe o que faltou, sem apagar nada). A versão 2
  junta registro a registro e não gera mais esses avisos; a faixa continua
  para os que já estavam guardados no aparelho.
- **Faixa vermelha** quando o navegador recusa uma gravação (armazenamento
  cheio), em vez de falhar calado; e o site pede armazenamento persistente
  (`navigator.storage.persist`) pra o navegador não apagar os dados sozinho.
- O cartão do **Perfil** (pé do menu) mostra, com a conta conectada, o estado
  da sincronização em todas as páginas: ✓ sincronizado, ⏳ N alterações
  esperando internet ou ⚠ erro ao sincronizar.

API: `window.TrackerMedCopias` (`salvar`, `listar`, `abrir`, `avisar`,
`registros`, `mudancas`, …), `TrackerMedSync.pendentes()` e
`TrackerMedSync.diagnostico()` (só contagens, sem dados).

## Celular, tablet e página 404

Todas as páginas do painel cabem na largura da tela, do celular estreito
(320px) ao desktop, sem rolagem lateral. As regras comuns ficam nos blocos
`@media (max-width: 900px)` do `app.css` (menu vira gaveta + barra de abas
embaixo, topo da página quebra em linhas); o que é específico de cada
tela fica no bloco "Telas menores" do `<style>` da própria página. A grade
semanal do Planejamento, por ter 7 colunas, rola de lado dentro da própria
caixa em vez de espremer.

`404.html` é a página que o GitHub Pages mostra pra qualquer endereço que não
existe — no visual do site, com atalhos de volta. É autossuficiente (estilo
embutido e links absolutos) porque pode ser servida a partir de qualquer
caminho.

## Proposta de design do app

A proposta que deu origem ao app é uma página interativa do próprio site:
[`TrackerMed App.dc.html`](https://cortexmd.com.br/TrackerMed%20App.dc.html) —
protótipo navegável do iPhone, layout do iPad e as decisões técnicas.
`support.js` e `ios-frame.jsx` são o runtime dela (gerados pelo Claude Design;
não editar à mão). Precisa de internet — o protótipo carrega React/Babel de CDN.
