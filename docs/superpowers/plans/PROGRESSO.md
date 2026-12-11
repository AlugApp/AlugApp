# Progresso da proteção dos aluguéis

Desenho: `docs/superpowers/specs/2026-12-07-protecao-alugueis-design.md`
Planos: `docs/superpowers/plans/2026-12-08-entrega-{1,2,3,4}-*.md`, executados em ordem.

## Regras do dono do produto

- Todo o trabalho fica na branch `feat/protecao-alugueis`; o merge é do dono.
- Commits **sem** linha `Co-Authored-By`.
- Só existe o banco de produção, com pagamentos reais do Mercado Pago. Quem implementa **não** aplica migrations nem roda SQL: escreve a migration, o rollback e o script de `supabase/testes/`. Ao fim de cada entrega, o dono aplica no SQL Editor, roda o script e devolve o resultado antes da entrega seguinte.
- Edge Functions: `deno check --no-lock supabase/functions/<nome>/index.ts` antes do commit.
- Testes do app: `CI=true npx react-scripts test --watchAll=false` e `npx tsc --noEmit`.

## Estado em 08/12/2026

### Entrega 1 — Base legal

| Task | Estado | Commits |
|---|---|---|
| 1. Termos de Uso | concluída e revisada | `f009138`, `02a86dd` |
| 2. Anúncio protegido | concluída e revisada; faixa da reposição ajustada depois | `4b819f1`, `36b16c6` |
| 3. Contrato no banco | concluída e revisada duas vezes (achados, CPF mascarado e ajustes da segunda revisão corrigidos), **aguarda o dono** aplicar `20261217_cadastro_sem_oraculo_cpf` e `20261217_contrato_aluguel` e rodar `teste_base_legal.sql` | `ffbfc35`, `8d1f692`, `9e54c0a`, `ef2d8f1` |
| 4. Contrato no app | concluída e revisada (achados da revisão corrigidos) | `3854299`, `6738032` (merge `3ee6a94`) |
| 5. Guarda e exclusão | concluída e revisada (achados da revisão corrigidos, inclusive os NOT NULL de produção) | `0ba53ab`, `a978074` (merge `7dc7ef2`) |
| 6. Política e documentação | concluída (conferida pelo coordenador) | `2cf7f49` (merge `f96e404`), `102be66` |

Suíte do app depois da Task 3 (com a main mesclada em `589d692`): 51 suítes, 171 testes passando (AUT-165 novo); `tsc` limpo.

Suíte do app com as Tasks 3, 4 e 6 juntas (`3ee6a94`): 55 suítes, 186 testes passando (AUT-157 a 163 e 166 a 169 novos); `tsc` limpo.

Suíte do app com a Entrega 1 inteira (`7dc7ef2`): 55 suítes, 187 testes passando; `tsc` limpo; todos os SQL da Entrega 1 passam no verificador de sintaxe (só parser, nada foi rodado em banco).

**Entrega 1 em produção desde 08/12/2026.** O dono aplicou `20261214` a `20261218` e `20261220_taxa_paga_pelo_locador`, e o `teste_base_legal.sql` voltou com todas as linhas OK nas 4 seções. No mesmo dia: `mp-criar-pagamento` publicada com `_shared/split.ts` (código conferido no painel antes e depois), merge do AlugApp/AlugApp#60 (`4a7b704`, site na Vercel) e espelho em CAMPUSCEUB/alugApp#228. Falta o Lucas liberar o app Android novo (o antigo recebe "Atualize o AlugApp para pedir este aluguel").

### Entregas 2, 3 e 4 — ajustes aos planos (decididos em 08/12/2026)

Os planos foram escritos antes da Entrega 1 e da taxa entrarem; valem com estes ajustes:

- **Numeração das migrations** (20261219 e 20261220 já existem): Entrega 2 = `20261221_evidencias`, `20261222_evidencias_maquina_estados`; Entrega 3 = os nomes do plano somados de 2 dias (`20261221`→`20261223` … `20261227`→`20261229`); Entrega 4 = `20261230_reputacao_factual`, `20261231_denuncia_avaliacao`, `20270101_termos_v4`.
- **Numeração dos testes Jest** (AUT-170 a 182 já são da taxa): somar 13 aos números dos planos. Entrega 2 = AUT-183 a 202; Entrega 3 = AUT-203 a 232; Entrega 4 = AUT-233 a 242.
- **Sem marca de rascunho jurídico** nos Termos, na Política e nos modelos de contrato (o dono decidiu publicar sem revisão de advogado, como na Entrega 1).
- **Taxa paga pelo locador** (`20261220`): quem aluga paga o valor do aluguel mais a tarifa do meio de pagamento; a taxa do AlugApp sai do valor do locador. Textos de contrato e regras de reembolso/indenização das Entregas 2 e 3 partem desta regra, não da antiga.
- Commits sem `Co-Authored-By` (regra do dono, vale acima do trailer escrito nos planos). Quem aplica as migrations é o dono (os planos citam o Lucas).
- As três entregas são feitas em sequência no código, sem pausa entre elas; nada é aplicado em banco até o dono decidir a janela.
- **Funções redefinidas partem da versão mais recente**, não da citada no plano: procurar a última definição em todas as migrations (`grep -ln "function public.<nome>" supabase/migrations/*.sql`). Em especial `mp_processar_pagamento_server` (última: `20261220_z_pix_pago_com_saldo.sql`, já em produção), `fn_solicitacao_protege_colunas` e o CHECK de status de `solicitacao_aluguel` (conferir `20261215_entrega_retirada.sql`).
- **Entrega 3 com a taxa paga pelo locador:**
  - Teto do locatário = `valor_aluguel_centavos`. Quem aluga não paga a taxa do AlugApp na regra nova, então não existe acréscimo da taxa no teto nem a chave `devolver_taxa_alugapp` (nem a tabela `config_protecao`, se ela só servia para isso).
  - Indenização: `calcularSplitServerCentavos(valor, 0, aliquota_gateway_bps, tarifa_fixa_centavos)` (mesma ordem de parâmetros em `_shared/split.ts`): quem paga a indenização paga o valor mais a tarifa do meio de pagamento, e o locador recebe o valor, sem taxa do AlugApp.
  - Receita líquida do locador (Dashboard/insights) parte do valor líquido que ele recebe (já descontada a taxa do AlugApp, como em `src/lib/historico.ts`), menos o reembolsado, mais a indenização recebida.
  - Item 1 do checklist de sandbox: num estorno parcial de pagamento com `marketplace_fee`, quanto sai do saldo do locador e se o MP devolve a ele a parte proporcional da taxa do AlugApp. Registrar o resultado como limitação conhecida se não devolver.
  - Funções que mexem em dinheiro (`mp-webhook-worker`, `mp-reconcile`, `mp-estornar-pagamento` e as novas) sobem com a pasta `_shared` inteira (`mp.ts`, `split.ts` e os módulos novos). Antes de publicar, conferir no painel se o código em produção é o da main.
- AUT-243 (modal "Solicitar Aluguel") e AUT-244 (denúncias que não carregam no Admin) ficaram fora das faixas acima; o próximo número livre é AUT-245.

### Entrega 2 — Provas (estado em 09/12/2026)

Pronta na integração, junto com a denúncia de avaliação da Entrega 4 (Task 3), para publicar antes do resto.

- Banco: `20261221_evidencias`, `20261222_evidencias_maquina_estados` (+ rollbacks; desfazer 20261222 antes de 20261221) e `supabase/testes/teste_provas.sql`. Denúncia: `20261231_denuncia_avaliacao` (+ rollback) e a seção 2 de `supabase/testes/teste_reputacao.sql` (a seção 1, da reputação, só entra com a Entrega 3).
- Edge Functions novas: `evidencia-iniciar`, `evidencia-registrar`, `evidencia-url`, `evidencias-manutencao` (interna, `x-internal-secret`), com `_shared/auth.ts`, `evidencia_regras.ts`, `evidencia_servidor.ts`. Agendamentos de `evidencias-manutencao` no bloco comentado de `supabase/functions/README.md`, rodados pelo dono depois da publicação.
- App: provas no Chat (contrato v2+), verificação das provas, Termos `2026-12-v2` e Política. Contrato v1 e pedidos sem contrato continuam com a foto de antes.
- Revisões independentes das Edge Functions, do banco e da denúncia; achados corrigidos:
  - Funções: tipo pelo conteúdo do arquivo, arquivo apagado só na recusa do registro, corrida e 404 do Storage.
  - Banco: Termos e modelo só trocam se o vigente for anterior; cabeçalho avisa que rodar de novo só vale antes da Entrega 3; trava `for no key update` ao iniciar; o teste do bucket grava um arquivo de teste (desfeito) antes de conferir que ninguém o vê.
  - Denúncia: `for key share` + FK tratada ("Avaliação não encontrada."); `nota_copia` sem NOT NULL; a cópia guarda `idsolicitacao`; no Admin, o erro da decisão fica no modal com o motivo e a lista recarrega, e aparece aviso quando as denúncias não carregam (AUT-244).
- Decisões:
- Os avisos `restricao_aplicada` e `restricao_removida` não têm categoria: aparecem sempre, como os avisos de prazo.
- Quem está restrito ainda grava o aceite do contrato, mas o pedido não muda de status. O aceite repetido é idempotente, então depois de quitar a pessoa aceita normalmente.
- Os anúncios que já existem continuam editáveis, mas não recebem pedidos enquanto a conta estiver restrita. O Admin não remove a restrição da própria conta.
- `20261229` parte da `v_fato_solicitacoes` de `20261125_mercadopago_pagamentos`. O dono confirmou em produção, em 09/12/2026, que ela filtra moderação e tem `aguardando_devolucao`.
  - O registro da prova não confere de novo a etapa nem o bloqueio da conta depois de iniciada. Um cancelamento ou banimento dentro dos 15 minutos só deixa uma prova a mais, sem mudar status nem completar etapa.
  - O job de 5 anos das denúncias decididas fica para uma migration **posterior a 20261231**, que redefine `job_apagar_registros_vencidos()` da Entrega 3, junto com o teste "decidida há 5 anos e 1 dia some no job".
- Depois da 20261221, `teste_base_legal.sql` seção 1 falha de propósito (os Termos vigentes passam a ser v2).
- Ordem de publicação:
  1. SQL: 20261221 → 20261222 → 20261231.
  2. `teste_provas.sql` e `teste_reputacao.sql` (seção 2) OK.
  3. Edge Functions.
  4. Merge.
  5. Agendamentos.
- **Publicada em 09/12/2026:**
  - SQL aplicado.
  - Testes: 97 linhas OK em `teste_provas.sql` e 33 em `teste_reputacao.sql` (seção 2).
  - Edge Functions publicadas pelo painel, iguais ao commit 07ef67b:
    - JWT ligado nas três do app;
    - JWT desligado na `evidencias-manutencao`.
  - Merge AlugApp/AlugApp#63 (f34f461), com a Vercel publicada; espelho CAMPUSCEUB/alugApp#231.
  - Agendamentos entregues ao dono para rodar no SQL Editor.

### Entrega 3 — Reclamação (estado em 10/12/2026)

Integração nesta branch, por cherry-pick sobre a main com a Entrega 2:
- Task 1 e Task 8: app da reclamação no Chat.
- Tasks 2 a 5: banco (`20261223` a `20261226`).
- Task 6: Edge Functions do dinheiro.
- Task 9: dossiê (`20261228`).
- Correção AUT-245: provas da reclamação são obrigatórias e só contam as ainda sem reclamação, como em `conferir_provas_reclamacao`.
- Aviso `provas_serao_apagadas` às duas partes 30 dias antes da regra de 1 ano, prometido na Política da Entrega 2 (`privado.lembrar_prazos`, de hora em hora, uma vez por aluguel e parte).

- Task 7: restrição (`20261227`, AUT-212/213).
- Task 10: avisos (23 tipos), Admin em leitura, receita líquida e Termos v3 (`20261229`, AUT-228 a 232).
- Checagens na integração completa: `tsc` OK, 76 suítes e 268 testes, pgcheck OK em todas as migrations, rollbacks e testes. Nas Edge Functions só ficam os 2 erros antigos de `mp.ts` e os do pdf-lib, cujos tipos não são baixados no verificador offline.

Decisões:
- A remoção da restrição pelo Admin marca as dívidas daquele momento como dispensadas (`restricao_dispensada_em`), sem comparar relógios. Um descumprimento novo restringe de novo.
- Reembolso do aluguel no MP: só as reclamações do locatário viram `resolvida_no_mp`. A de dano do locador retoma com 72 h novas.
- A limpeza de 5 anos das denúncias decididas ficou na `20261226`, com `to_regclass` e SQL dinâmico. Em produção a `20261231` já existe, e numa instalação nova a tabela é procurada só na hora do job.

Limitações conhecidas (do agente do banco, a confirmar com o dono):
1. Pagamento por fora sem resposta de quem recebe: o caso fica parado, com um aviso só. **Decisão do dono (09/12/2026): manter assim** (silêncio não confirma nem nega).
2. Locador que nunca reconecta o Mercado Pago: a indenização nunca vira descumprida (`sem_consulta`).
3. Chargeback final: a reclamação fica pausada.
4. Indenização paga com valor diferente: continua na lista de vencidos.
5. Disputa no pagamento da indenização: só gera alerta.
6. Aluguel encerrado antes de `20261221`: `encerrado_em` nulo e fora da guarda automática. Sem efeito antes de 2031; corrigir com um preenchimento antes disso.
7. Dívida em aberto com mais de 5 anos: o registro fica.

Notas de aplicação:
- Ordem: `20261223` → `20261229`.
- O rollback da `20261225` recusa rodar com a `20261226` aplicada.
- A guarda de 5 anos no teste só confere conectado como postgres (SQL Editor).
- Depois da `20261223`, a seção 1 do `teste_provas.sql` mostra o contrato v3, como esperado.

#### Revisões e correções (09 e 10/12/2026)

Cinco revisões independentes, em duas voltas:
- 1ª volta: banco do dinheiro, Edge Functions do dinheiro e restrição.
- 2ª volta, sobre o resultado da 1ª: dinheiro; e restrição, app e testes.

Os achados reais foram corrigidos nesta branch.

Principais correções:
- **Disputa no MP:** o `approved` que encerra a disputa era ignorado (mesma chave de idempotência da 1ª aprovação). Agora a disputa é reprocessada; isso também vale para aluguéis sem reclamação.
- **Estorno em dobro:**
  - `mp-estornar-pagamento` recusa (409) quando já existe estorno automático.
  - O por fora confirmado na desistência cancela o pedido.
  - Estorno feito fora do app quita a linha.
  - Estorno ainda em processamento no MP não gera outro pedido.
  - Pagamento em dobro possível (app e por fora) gera alerta e aviso às partes.
- **Estados presos:**
  - `aguardando_estorno` com reembolso total.
  - Acordo de estorno com o pagamento já devolvido: o aceite é recusado, e a reclamação do locatário sem acordo vira `resolvida_no_mp`.
  - Job do webhook parado em `processando` (ignorado depois de 2 h).
  - Listas `LIMIT 20` com reserva (`processando_ate`, `for update skip locked`).
  - Estorno indefinido por 24 h vira alerta `estorno_indefinido`.
- **Desistência:** com estorno em aberto (pendente, falhou, recebimento negado ou descumprido sem quitação), o aluguel não segue e o Chat não começa entrega nem recebimento. Com recebimento negado, o locador pode tentar de novo ou informar outro por fora.
- **Falhas:** erro de leitura do banco não é mais tratado como "locador sem MP". 408, 409, 429 e 5xx do MP são indefinidos. Descumprimento só 1 h depois do prazo, sem webhook na fila.
- **Indenização:** grava o meio e a tarifa reais; alerta se o líquido ficar abaixo do acordado. A receita líquida (relatórios e painel) usa o valor recebido.
- **Restrição:**
  - A remoção pelo Admin dispensa as dívidas daquele momento (`restricao_dispensada_em`).
  - O pedido de quem ficou restrito não é aceito.
  - Quem está restrito não renova anúncio.
  - Quem espera resposta é avisado (`pedido_locador_indisponivel`).
  - O item retido na reclamação não aceita outro pedido.
- **Textos:** contrato v3 (cláusulas 8, 11, 12 e 13), Termos 5 e 6 e avisos alinhados ao código antes de aplicar (o modelo v3 não muda depois de aplicado).

Decisões tomadas por Claude, seguindo o spec (o dono pode rever):
- Folga de 1 h também em `marcar_descumprido_server`.
- `recebimento_negado` conta como em aberto na trava do aluguel. Na guarda de 5 anos, conta só por 5 anos a partir da negativa.

Mudanças intencionais no fluxo que já está em produção (aluguéis v1/v2), para conferir no smoke test:
- O Admin não estorna mais; a falha aparece só em `mp_alertas` (plano, Task 6).
- Respostas novas de `mp-estornar-pagamento` (409 e 503, e o texto da conta desconectada).
- `refunded` de pagamento duplicado não cancela mais o aluguel.
- Renovação do token relê a credencial antes de marcar a conta como revogada.

Limitações conhecidas novas (DOCUMENTACAO 15.7):
- Corrida de segundos entre a conferência e um estorno manual no painel do MP.
- Locador que revoga o OAuth e deve um estorno, se o token do AlugApp não ler o pagamento: depende do item de sandbox 6 da 15.6.
- Formato da lista `refunds`: item de sandbox 7.

Checagens finais (`ecdb12a`):
- `tsc` OK.
- 80 suítes e 280 testes.
- pgcheck e corpos SQL OK nos 17 arquivos da Entrega 3.
- Deno: só os 3 avisos antigos de `mp.ts` e os do pdf-lib.

Jest da Entrega 3: AUT-203 a 232 e 243 a 257.

#### Aplicação em produção (10/12/2026)

- O dono aplicou as migrations `20261223` a `20261229` no SQL Editor, todas sem erro.
- `teste_dossie.sql` e `teste_receita_liquida.sql`: tudo OK.
- Merge no AlugApp/AlugApp#64 (`12a14a6`) e no espelho CAMPUSCEUB/alugApp#232 (`4fd1075`), com a mesma árvore (`ef9990c`). O site publicado já usa os Termos v3.
- `teste_reclamacao.sql`: 8 linhas FALHOU, todas por erro do script, não do banco. Não foi preciso migration de correção.
  - 7 casos chamavam a função e liam o estado no mesmo comando. O PostgreSQL lê com a foto do início do comando, então a leitura enxergava o estado de antes da chamada. Os casos seguintes do script, que leem em outro comando, passaram, o que mostra que as funções gravaram certo. Correção: o resultado da chamada vai para `v_res` e a leitura fica no comando seguinte. Foram 10 comandos; em 3 deles o estado não mudava e por isso passavam.
  - "Jobs que citam descumprimento": `privado.lembrar_prazos` só lê o status `acordo_descumprido`, para o aviso de provas que serão apagadas. A conferência passou a procurar gravação: `set status`, `descumprido_em = now()`, `reclamacao_encerrar(..., 'acordo_descumprido')` ou `marcar_descumprido`.
  - Uma varredura comando a comando não achou o mesmo padrão nos outros scripts de teste nem nas migrations das Entregas 3 e 4.

- O dono rodou de novo o `teste_reclamacao.sql` corrigido: as 5 seções voltaram todas OK.
- O dono ligou os 6 agendamentos SQL do fim da `20261226`. A conferência em `cron.job` mostrou os 6 ativos, sem repetição. Em `cron.job_run_details`, as primeiras execuções dos 5 jobs `reclamacao-*` (16h00 a 16h30 UTC) terminaram todas com `succeeded`; o `guarda-apagar-registros` roda só no dia 1 de cada mês.
- "Última atualização" dos Termos e da Política passou para 10 de dezembro de 2026, o dia da publicação (roteiro 15.6).
- Merge do AlugApp/AlugApp#65 (`6ef039a`). Depois da apresentação final, por decisão do dono, o CAMPUSCEUB/alugApp não recebe mais atualizações: tudo vai só para o AlugApp/AlugApp.
- Edge Functions publicadas pelo painel, por decisão do dono, antes do roteiro de sandbox do Mercado Pago, que fica para depois.
  - Antes de publicar, o código em produção do `mp-webhook-worker` e do `mp-reconcile` (`a3acafe`) e do `mp-estornar-pagamento` (`e513ff6`) foi conferido igual ao git.
  - Publicadas iguais à main `6ef039a`: `mp-webhook-worker`, `mp-reconcile`, `mp-estornar-pagamento`, `dossie-gerar` e `mp-criar-pagamento-indenizacao` (JWT ligado nas duas últimas) e `acordos-executar` (JWT desligado). Cada uma leva `../_shared/mp.ts`, `acordo_regras.ts` e `split.ts`, mais `auth.ts` e `dossie_secoes.ts` quando importa.
  - Depois de recarregar o painel, a impressão SHA-256 de cada arquivo bateu com a main, e cada função recusou a chamada sem login ou sem o segredo interno.
- O dono ligou os agendamentos HTTP do README (`acordos-executar-estornos` e `acordos-executar-vencidos`), os 2 ativos. Nas primeiras execuções, do `vencidos` (17h30 UTC) e do `estornos` (17h35 UTC), as respostas foram 200 com `ok` e nada a verificar; o `mp-reconcile` novo já devolve os campos das indenizações.

Próximos passos:
1. Roteiro de sandbox do Mercado Pago (DOCUMENTACAO 15.6, itens 1 a 7), adiado pelo dono. Até lá, acompanhar os primeiros estornos e indenizações reais.
2. Entrega 4: publicada em 10/12/2026 (ver abaixo). Falta o dono conferir no site o roteiro "Depois de publicar" da DOCUMENTACAO 16.5 e, se quiser, rodar de novo o `teste_reputacao.sql` corrigido.

### Entrega 4 — reputação e Termos v4 (estado em 10/12/2026)

A denúncia de avaliação (Task 3, `20261231`) já está em produção desde a Entrega 2. O resto está na branch `e4/reputacao`, rebaseada sobre a main com a Entrega 3 e a correção do `teste_reclamacao` (`6ef039a`), no PR AlugApp/AlugApp#66:
- reputação factual no banco: `20261230_reputacao_factual`, rollback e seção 1 do `teste_reputacao.sql`. A migration para com erro se faltarem as colunas da Entrega 3 (`reclamacao.idsolicitacao`, `aberta_por`, `status`, `quitado_em`, `solicitacao_aluguel.recebido_em`). Os nomes batem com a Entrega 3 aplicada;
- selo de fatos no perfil público e no pedido pendente (AUT-233 a 236);
- Termos `2026-12-v4` com as seções 9 "Reputação" e 10 "Avaliações e denúncias" (as seguintes passam a 11 a 14), Política 3.1 e 3.2, `20270101_termos_v4` com rollback, AUT-242 e DOCUMENTACAO 16. Os casos manuais são CT-065 a 067.

Conferido depois do rebase:
- as referências internas dos Termos seguem a numeração nova;
- fora da página, só há referências às seções 6 e 7, que não mudaram;
- a `20270101` usa a mesma trava de versão da `20261223` e só troca se a vigente for a v3 ou a v4;
- o QASE tem 334 casos, sem duplicados.

Aplicação em produção (10/12/2026): o dono aplicou a `20261230` e a `20270101` sem erro; a conferência mostrou `2026-12-v4`, `anon` e `logado` true e ninguém com a v4 aceita ainda. No `teste_reputacao.sql`, a seção 2 deu tudo OK e a seção 1 teve uma linha FALHOU, erro do script: o caso "Canal de moderação" inseria um pedido com `eh_moderacao`, e o gatilho `fn_solicitacao_validar_insert` grava o status `moderacao`, que a lista de status recusa (esse tipo de linha não entra no banco; o canal de moderação do app usa outro mecanismo). O caso passou a marcar como de moderação um aluguel concluído com `recebido_em`.

Merge do AlugApp/AlugApp#66 (`f4efec4`) logo depois do SQL, autorizado pelo dono. Publicação da Vercel conferida: a página dos Termos mostra a `2026-12-v4` com a data de 10 de dezembro de 2026, o JavaScript publicado só tem a `2026-12-v4` e a Política traz o legítimo interesse.

A base legal da reputação na Política 3.1, legítimo interesse (art. 7º, IX, da LGPD), foi escolhida na execução; o dono autorizou publicá-la assim no merge.

As Tasks 4, 5 e 6 foram feitas em paralelo, cada uma numa branch própria (`feat/protecao-t4`, `-t5`, `-t6`) a partir de `ef9de65`, revisadas e depois mescladas aqui.

Fora dos planos, já na branch: `supabase/migrations/20261214_agendamentos_mp.sql` liga os agendamentos `mp-expirar-pagamentos` e `mp-reconcile-30m` (independente; pode ser aplicada antes).

### Correção urgente: Pix pago com saldo (08/12/2026)

Um aluguel real ficou em "Aguardando pagamento" com o pagamento aprovado no Mercado Pago: o locatário pagou o checkout de Pix com o saldo da conta Mercado Pago, que o Checkout Pro do Pix também oferece, e `mp_processar_pagamento_server` recusou como `divergencia_metodo`.

- `20261220_z_pix_pago_com_saldo.sql`: checkout de Pix aceita saldo (`account_money`) e grava o aviso `pix_pago_com_saldo` (info); checkout antigo pago com saldo casa também com checkout de Pix; cria `privado.mp_reprocessar_pix_pago_com_saldo(p_idsolicitacao)` e a roda uma vez para liberar os pedidos já travados por esse motivo.
- Rollback: `supabase/rollback/20261220_z_pix_pago_com_saldo_rollback.sql`. Teste: `supabase/testes/teste_pix_pago_com_saldo.sql`.
- Publicada sozinha na main, antes das Entregas 2 a 4. **Quem redefinir `mp_processar_pagamento_server` (Entrega 3, Task 4) parte desta versão**, não da de 20261220.
- Aplicada em produção em 08/12/2026 (teste 7/7 OK). O pedido travado tinha o alerta marcado como resolvido no Admin, então foi liberado com `privado.mp_reprocessar_pix_pago_com_saldo(82)` depois de reabrir o alerta.

### Correção: "Solicitar Aluguel" cortado (08/12/2026)

O modal não tinha altura máxima nem rolagem, e a barra inferior (z-50) ficava por cima dele, escondendo "Cancelar" e "Ver contrato e pedir". Agora ele fica em z-[80] (abaixo do contrato, z-[90]), tem altura limitada à tela, o conteúdo rola, os botões ficam fixos no rodapé, e um erro leva a rolagem de volta ao topo. Teste AUT-243 (a numeração 183–242 está reservada para as Entregas 2 a 4).

### Varredura do front-end, lote 1 (10/12/2026)

Varredura do código das telas em 10/12/2026 (5 frentes, só leitura): cerca de 140 achados, separados em 3 lotes. O dono autorizou só o lote 1, na branch `fix/lote1-varredura`:
- **Câmera no site:** o `vercel.json` mandava `camera=()` e `microphone=()`, e as provas do contrato v2+ só são feitas com a câmera ao vivo; no navegador nenhum aluguel novo passava da entrega. Agora `camera=(self), microphone=(self)` (AUT-258).
- **Câmera e janelas de baixo dentro do Chat** ficavam atrás da barra inferior: a conversa é um `fixed` sem z-index, que forma uma camada própria abaixo da BottomNav (z-50). Agora a conversa tem `z-[60]`; o aviso do topo (z-[200]), o diálogo (z-[100]) e o aviso de Favoritos (z-[150]) continuam por cima.
- **Notificações em tempo real paravam na renovação do token (~1 h):** o efeito do App dependia do objeto `session` e reabria os canais com o mesmo nome enquanto os antigos ainda saíam (o realtime-js devolve o canal que está saindo, e o `subscribe()` dele não faz nada). Agora o efeito depende só de haver sessão, e os canais do App e do Chat usam `nomeCanalUnico` (AUT-259).
- **Admin:** `loadData` apagava a mensagem de sucesso ou de erro de toda ação; agora só o botão "Atualizar" limpa.
- **Admin, tarifas:** campo vazio virava 0% (`Number('')` é 0). Agora `lerRascunhoTarifa` recusa vazio, negativo, 3 casas decimais e valores acima dos limites de `admin_atualizar_tarifa_pagamento`, e a confirmação mostra o valor antigo e o novo (AUT-260).
- **Detalhe do anúncio:** no PC a aba Visão Geral rola (antes o fim ficava cortado); a descrição tem "Ver mais" (`DescricaoAnuncio`, AUT-261).
- **Biografia do Editar Perfil:** o `update` nunca enviou `bio`, e o texto sumia depois de "Perfil atualizado com sucesso!". O dono conferiu no SQL Editor que a coluna `users.bio` não existe em produção (`tem_bio = false`) e decidiu tirar o campo da tela (AUT-262; AUT-144 passa a usar o Estado como último campo). O gatilho `fn_users_limites` continua lendo `bio` como jsonb e não depende da coluna.

Suíte do app: 83 suítes, 293 testes passando; `tsc` limpo. O próximo AUT livre é o 263.

**Lote 1 publicado em 11/12/2026:** merge do AlugApp/AlugApp#68 (`c74d47a`), autorizado pelo dono; CI e Vercel com sucesso. Conferido no site: o cabeçalho `Permissions-Policy` já traz `camera=(self), microphone=(self)`, e o JavaScript publicado (`main.2e15f44d.js`) tem a conversa em `z-[60]`, o "Ver mais / Ver menos", a confirmação das tarifas e não tem mais o campo Biografia. Falta o dono conferir no site, com um aluguel real, as provas da entrega (a câmera abre e "Tirar foto" fica acima da barra inferior) e os avisos de mensagem depois de 1 hora com o site aberto.

### Varredura do front-end, lote 2 (11/12/2026)

Autorizado pelo dono em 11/12/2026, na branch `fix/lote2-varredura`. Feito em 4 frentes (Admin, conta, anúncios, Chat e pagamento), cada uma revisada por um revisor independente; os achados das revisões foram corrigidos antes do PR. Base comum: `JanelaSobreposta` (janela com cabeçalho e rodapé fixos, só o meio rola, `max-h` em `dvh`, acima da barra inferior; Esc e X travados durante uma ação; clique fora não fecha), AUT-263.

**Conta e login em duas etapas:**
- **A2 (parte da tela):** a conta só aparece depois da checagem das duas etapas. Se a checagem falha, aparece "Não foi possível abrir sua conta" com "Tentar novamente" e "Sair", e o acesso não é liberado. A checagem vem antes do "Complete seu perfil" e dos Termos. Depois do código certo, o perfil é relido já em aal2. A política aal2 no banco continua fora (AUT-286, AUT-287).
- **M20:** a tela do código tem "Sair", cria um desafio novo a cada tentativa e separa as mensagens (código incorreto, vencido, sem conexão, muitas tentativas).
- **A10:** erro de rede ao ler o perfil mostra a tela de erro, nunca o "Complete seu perfil"; uma releitura que falha depois de salvar mantém o perfil na tela (AUT-288, AUT-293).
- **M15:** `USER_UPDATED` e `MFA_CHALLENGE_VERIFIED` não remontam a tela (AUT-289, AUT-290).
- **"Sair" sem internet** (achado da revisão): a sessão é apagada do aparelho mesmo sem resposta do servidor; a conta de quem saiu não reabre na renovação do token nem na volta à aba, e o próximo login entra (AUT-300). Resposta atrasada de outra conta não grava o perfil na sessão nova (AUT-301).
- **A12 (Perfil e sino):** Deletar Conta, Alterar Senha e Ativar Duas Etapas usam `JanelaSobreposta`; fechar a janela na mensagem de sucesso não apaga mais o fator recém-ativado. O menu do sino termina acima da barra inferior e só a lista rola (AUT-291, AUT-292).

**Anúncios, fotos e valores:**
- **A7:** `sanitizarValor` e `lerValor` com a mesma regra: vírgula é decimal; ponto seguido de 3 dígitos é milhar ("2.000" = R$ 2.000,00); "25.5" e "2.00" são decimais. Um dígito além do limite entra para a validação mostrar o erro de máximo, em vez de virar outro valor válido. Abaixo da diária, da reposição e da diária de atraso aparece "Valor entendido: R$ …"; o filtro de preço do Início mostra "de R$ X a R$ Y" e aceita até R$ 1.000.000 (AUT-276 a AUT-279, AUT-302, AUT-303; AUT-106 e AUT-153 ajustados).
- **A5:** no Editar, o X só marca a foto ("Será removida" / "Desfazer"); a remoção acontece ao salvar, depois de reordenar e subir as novas, e só se sobrar ao menos uma foto. O Editar exige uma foto, como o Criar (AUT-280, AUT-281).
- **A6:** foto que falha é marcada "Não enviada", o aviso diz qual foto, e "Tentar de novo" reenvia só as que faltam no mesmo anúncio. Se nenhuma foto sobe, a tela não diz "publicado com sucesso" (o anúncio fica sem foto, corrigível pelo Editar). Uma foto cuja resposta se perdeu é procurada antes de gravar de novo, sem duplicar (AUT-282, AUT-283, AUT-305).
- **M1 e M2:** botões ficam "Anúncio publicado" / "Alterações salvas"; a mensagem do topo rola para a vista com `role="alert"`. No Criar, do "Publicar" em diante os campos e as fotos ficam travados (ajustes pelo Editar); no Editar, os campos travam enquanto salva e "Tentar de novo" grava tudo (AUT-304).
- **A13 (anúncios):** Início, Meus Anúncios, Detalhe e Editar mostram `ErroCarregar` com "Tentar novamente"; "não encontrado" só quando a leitura deu certo. No Início, só a busca mais recente grava itens e erro (AUT-284, AUT-285, AUT-306).

**Chat, provas, reclamação e pagamento:**
- **A14:** "Pagar" (aluguel e indenização) e "Abrir" das provas abrem a aba no próprio toque (`window.open('', '_blank')`, `opener` zerado) e navegam depois; se a geração falha, a aba fecha; se o navegador bloqueia, o link vira o botão principal. Trava síncrona contra toque duplo. Cada toque chama o servidor (o reaproveitamento do link guardado foi retirado na revisão: pularia as conferências do servidor, poderia reabrir checkout vencido e cobrar total diferente do botão). Depois de abrir, aparece por 5 minutos "Se o pagamento não abriu, toque aqui", retirado quando o status muda. No app nativo, o mesmo `window.open(url)` de antes (AUT-264 a AUT-266, AUT-308, AUT-309, AUT-312; AUT-198 e AUT-220 ajustados).
- **A12 e M37:** foto do estado, avaliação e conexão do Mercado Pago usam `JanelaSobreposta`; "Informar Devolução sem Foto" e "Rejeitar" (M50) pedem confirmação.
- **M43 a M49, M51 a M53:** conversa conferida depois de cada espera; releitura ao voltar para a aba (no máximo uma a cada 5 s); mudança de status com `.select()` e aviso "Este aluguel mudou…" quando nada mudou; campo de mensagem não trava durante o envio e o texto que falha é guardado por conversa; erros da câmera por tipo; falha ao consultar a conta do Mercado Pago não vira "não conectada"; só a leitura mais recente grava a lista, e `await load(true)` espera a mais recente; rolagem só perto do fim; local do aluguel também em reclamação; erro na leitura do contrato da reclamação (AUT-267 a AUT-275, AUT-310, AUT-311, AUT-314; AUT-194 ajustado).
- **Teclado:** `useDialogoAcessivel` não trata Tab/Esc quando o foco está em outra janela modal por cima (a confirmação), e o Tab roda dentro dela (AUT-313).

**Admin:**
- **A12 e M29:** as 6 janelas usam `JanelaSobreposta`; os erros de preços, excluir anúncio e excluir conta aparecem dentro da janela.
- **A13 (Admin):** `listarAdminsServidor`, `listarTarifasPagamento`, `listarCategoriasVideo` e `listarLogsAuditoriaAdmin` devolvem `null` no erro; cada seção mostra o aviso e "Tentar novamente". Sem a lista de admins, Banir, excluir conta e mudar quem é admin ficam escondidos e recusados; "Desbanir" continua (quem está banido não é admin) (AUT-294 a AUT-299, AUT-307).

Mudanças que o dono vai notar: quem tem duas etapas digita o código antes do "Complete seu perfil" e dos Termos; janelas novas fecham com Esc e não fecham com clique fora; "1.000.00" no campo de valor é lido como R$ 100.000,00 (milhar incompleto) e o "Valor entendido" mostra isso.

Suíte do app: 97 suítes, 352 testes passando; `tsc` limpo. O próximo AUT livre é o 315.

A conferir em aparelho depois de publicar: "Pagar" no iPhone (Safari e app instalado na tela inicial) e no Android pelo navegador.

Lote ainda não autorizado:
- **Lote 3 (Android):** botão voltar do Android, "Baixar dossiê" no app e área segura no Android 15+.

### Antes de aplicar (dono)

- Ordem de aplicação da Entrega 1 (a mesma ordem dos nomes): `20261214_agendamentos_mp` (independente), `20261215_termos_uso`, `20261216_anuncio_protecao`, `20261217_cadastro_sem_oraculo_cpf`, `20261217_contrato_aluguel`, `20261218_guarda_exclusao`. **Não** reaplicar `20261215_entrega_retirada` nem `20261219_conta_mp_consulta_restrita` (já aplicadas em produção). A `20261218` para com erro se a `20261217_contrato_aluguel` ainda não tiver sido aplicada. Depois delas, a `20261220_taxa_paga_pelo_locador` (taxa do AlugApp descontada do locador; mesclada nesta branch em `e2e6af0`).
- Aplicar `20261216` em diante só junto com a publicação do site (Vercel) e do app Android com as Tasks 2 e 4: depois delas, o app antigo não cria anúncio nem pede aluguel.
- Taxa: a `20261220` vai **antes** de publicar a Edge Function `mp-criar-pagamento`, e o site sobe logo depois da função (nunca antes: o site novo mostraria R$ 10,10 e a função antiga cobraria R$ 11,11). `mp-criar-pagamento` importa `_shared/mp.ts`, que agora importa `_shared/split.ts`: publicar com a pasta `_shared` inteira. Em caso de reversão, voltar só a Edge Function e manter a migration. Suíte com a taxa mesclada (`e2e6af0`): 58 suítes, 200 testes; `tsc` limpo.
  - `20261217_cadastro_sem_oraculo_cpf` pode ir antes da publicação do app e tem de ir **antes de (ou junto com)** `20261217_contrato_aluguel`: sem ela, o CPF mascarado do anexo vira o CPF inteiro em umas mil perguntas a `cadastro_existe`. O app atual continua funcionando com ela: a pré-checagem do CPF passa a responder "não existe" e o CPF repetido é recusado ao gravar o perfil (índice `users_cpf_hash_key`, erro 23505), que o app atual e o novo já mostram como "CPF já cadastrado. Utilize outro CPF ou faça login.".
  - `20261217_contrato_aluguel` para com erro logo no começo se encontrar `contrato_aluguel` sem a coluna `anexo_completo_cifrado` (versão anterior da migration aplicada): rodar o rollback dela e aplicar de novo.
- Antes de aplicar `20261216`: se a coluna `item.valor_reposicao` já existir (alguma versão antiga da migration aplicada), conferir `select count(*) from public.item where valor_reposicao < 1` (esperado 0). Se a coluna ainda não existir, a consulta dá erro de coluna inexistente e não há o que conferir.
- `teste_base_legal.sql` roda as quatro seções (a 4 é a Task 5: exclusão pelo Admin e pela própria pessoa, com e sem contrato, aluguel pendente recusado, conta sem `auth_id`, registros mantidos e login limpo) com usuários criados pelo próprio script (nenhum perfil real é usado ou alterado). `pg_temp.teste_criar_usuario` preenche todas as colunas NOT NULL de `users` em produção (`fullName`, `email`, `cpf`, `birthDate`, `phone`, `gender`, `created_at`, `is_banned`; `id` vem do padrão da tabela), sempre com um CPF válido e livre (`pg_temp.teste_cpf_livre`); o parâmetro `p_com_cpf` ficou só por compatibilidade. Cada seção termina com a linha "Seção N executada até o fim" = ok; se ela vier com erro ou "ausente", a seção parou no meio.
- As linhas "servidor (service_role)" usam `set role service_role`. Se vier "permission denied to set role", o papel postgres do projeto não pode assumir service_role e o teste não rodou (não é falha da migration).
- A linha "postgres (SQL Editor) / Apagar o contrato de teste" confere que, no SQL Editor, a sessão é do postgres (o gatilho de DELETE exige `current_user` e `session_user` = postgres). Se ela falhar, o erro mostra os dois nomes: avisar antes de contar com a limpeza manual ou com o job de guarda da Task 5.
- Seção 3 também testa o CPF sem oráculo (`20261217_cadastro_sem_oraculo_cpf`): conta logada sem perfil e usuário com perfil recebem "não existe" de `cadastro_existe` com o CPF de outro usuário do script; trocar o CPF já gravado (pelo de outra pessoa ou por um livre) dá "O CPF não pode ser alterado pelo app. Fale com o suporte do AlugApp."; editar o perfil sem mexer no CPF continua valendo; a conta sem perfil que cria o perfil com o CPF de outra pessoa recebe `23505 users_cpf_hash_key` (o índice que o CompletarPerfil procura) e, com um CPF livre, grava o perfil.

### Decisões tomadas durante a execução

- Ordem de publicação: migrations antes do app. O app pode contar com as colunas novas, exceto em telas que bloqueiam a entrada (Task 1 trata a coluna ausente como "sem bloqueio").
- Task 1: o gatilho de `users` também cobre INSERT, para o `upsert` do CompletarPerfil não gravar aceite falso; CompletarPerfil grava o aceite dos Termos (cadastro pelo Google não vê a tela duas vezes).
- Task 2: `item.exige_video` não tem valor padrão (o gatilho preenche pela categoria em todo INSERT).
- Task 2 (ajuste pedido pelo dono em 08/12/2026, antes de aplicar em produção): valor de reposição de **R$ 1,00 a R$ 1.000.000,00**, inclusive (constantes `VALOR_REPOSICAO_MINIMO`/`VALOR_REPOSICAO_MAXIMO`; o campo aceita 7 dígitos antes da vírgula). A diária de atraso continua de R$ 0,01 a R$ 999.999,99. A migration `20261216` recria o `check` da reposição em toda execução.
- **Para a Task 3:** o cliente pode voltar `item.diaria_atraso` a nulo num UPDATE; ler sempre `coalesce(i.diaria_atraso, i.valor_aluguel_diario)` (texto do contrato e `diaria_atraso_centavos`).
- A regra "anúncio sem valor de reposição não recebe pedidos" é garantida na Task 3 (`previa_contrato` recusa) e na Task 4 (botão desabilitado).
- Task 3, quem chamou: no gatilho BEFORE (`trg_solicitacao_regras_contrato`, security invoker) vale `current_user in ('anon','authenticated')`. Nas funções security definer `current_user` é o dono, então elas usam o JWT: `privado.chamada_do_servidor()` (sem claims = SQL Editor/conexão direta; `role` = `service_role`), `meu_usuario_id()` e `is_admin()`. O gatilho AFTER que cria o contrato só olha se o pedido tem hash: a exigência "pedido do app precisa de hash" fica no BEFORE.
- Task 3, ordem dos gatilhos de `solicitacao_aluguel`: no INSERT, `trg_solicitacao_regras_contrato` roda antes de `trg_solicitacao_validar_insert` e `trg_00_solicitacao_cria_contrato` é o primeiro AFTER (o valor já recalculado pelo servidor). No UPDATE, as regras rodam depois de `trg_solicitacao_protege_colunas` (participante, papel e conta Mercado Pago já conferidos). `trg_solicitacao_contrato_anexo` é AFTER UPDATE OF status.
- Task 3, texto e hash: o texto sai só do servidor (`previa_contrato` e o gatilho usam a mesma `privado.montar_texto_contrato`); hash SHA-256 do texto em UTF-8. Sem `now()` e sem CPF no texto; partes por nome e id AlugApp. Marcadores trocados numa passada só (um nome com `{{x}}` não é trocado de novo); nomes com espaços e caracteres de controle normalizados. Dinheiro no formato R$ 1.500,00, igual em qualquer idioma do servidor. O modelo é gravado sem `\r`, então o hash não depende do fim de linha do arquivo.
- Task 3, corrida entre prévia e pedido: o gatilho trava o anúncio (`for no key update`, a mesma trava do UPDATE de `trg_atualiza_disponivel`) e confere `calcular_valor_aluguel` = `valor_total_previsto` antes de comparar o hash. Qualquer diferença dá "O contrato foi atualizado. Revise e aceite de novo." e desfaz o pedido.
- Task 3, `previa_contrato` também recusa anúncio com reposição fora de R$ 1,00 a R$ 1.000.000,00 e anúncio sem o aviso de que não há caução (mensagem própria).
- Task 3, colunas que o app não lê (grant por coluna): os IPs dos aceites (`aceite_locatario_ip`, `aceite_locador_ip`), `anexo_completo_cifrado` e `anexo_completo_hash_sha256`. **Para a Task 4:** ler `contrato_aluguel` com as colunas pelo nome; `select('*')` falha.
- Task 3, contrato imutável (`trg_contrato_aluguel_imutavel`, vale até para o dono do banco): o aceite do locador (data e IP) e o anexo (os cinco campos) entram uma vez, cada grupo inteiro no mesmo UPDATE (também garantido por `check`); o resto nunca muda. Só o postgres conectado como ele apaga contrato (`trg_contrato_aluguel_sem_apagar`, BEFORE DELETE e BEFORE TRUNCATE, exige `current_user` e `session_user` = postgres; uma função security definer chamada pela API não passa): a limpeza manual do rollback e o job de guarda da Task 5 rodam no SQL Editor ou no pg_cron como postgres. service_role (Edge Functions) só tem SELECT em `contrato_aluguel` e `modelo_contrato` (sem INSERT, UPDATE, DELETE e TRUNCATE); quem grava são as funções e gatilhos security definer. `aceitar_contrato` pode ser chamada de novo sem erro (não muda data nem IP) e só aceita com o pedido pendente.
- Task 3, modelo publicado (`trg_modelo_contrato_imutavel`): só `vigente` muda. Texto novo é versão nova.
- Task 3, anexo de identificação (pedido do dono de 08/12/2026), gravado quando o status entra em aprovado, aguardando_entrega, em_andamento, aguardando_devolucao ou concluido:
  - `anexo_identificacao`, visível às duas partes: nome completo e CPF mascarado `***.456.789-**` (ocultos os 3 primeiros dígitos e os 2 verificadores);
  - `anexo_completo_cifrado`, só para o AlugApp: nome completo e CPF inteiro, cifrado como `users.cpf` (`enc:v1:`, chave `cpf_chave` do Vault; abre com `privado.decifrar_cpf`). Fica no contrato, então sobrevive à anonimização da conta (Task 5 limpa `users.cpf`); fornecido só quando a lei exigir;
  - três hashes SHA-256: `hash_sha256` (texto do contrato), `anexo_hash_sha256` (anexo mascarado), `anexo_completo_hash_sha256` (anexo completo antes de cifrar). O último não vai para o app: com o nome e os 6 dígitos do meio, ele revelaria o CPF em umas mil tentativas.
  - Se falhar, só registra um aviso no log do Postgres ("Anexo de identificação do aluguel N não gerado: ..."), nunca impede a confirmação do pagamento, e tenta de novo na próxima mudança de status. A geração fica em `privado.gerar_anexo_contrato(idsolicitacao)`, usada pelo gatilho e por `privado.gerar_anexos_pendentes()` (só o postgres executa; ver "Anexos pendentes" abaixo).
- Task 3, CPF sem oráculo (`20261217_cadastro_sem_oraculo_cpf`, pedido da revisão de 08/12/2026): `cadastro_existe` mantém a assinatura `(p_email, p_phone, p_cpf)`, mas não consulta o CPF e responde "não existe" para ele; e-mail e telefone seguem iguais. O gatilho novo `trg_users_cpf_fixo` (BEFORE UPDATE, depois de `trg_users_cpf_aceite`) recusa, para `anon` e `authenticated`, qualquer UPDATE que mude o `cpf_hash` de um perfil que já tem CPF, antes do índice único: sem ele, trocar o próprio CPF pela API e ver se dava 23505 era outro oráculo sem limite. Servidor, SQL Editor e funções security definer passam. O CompletarPerfil não pergunta mais pelo CPF e mostra "CPF já cadastrado..." quando o perfil é recusado pelo `users_cpf_hash_key` (AUT-165).
- Task 3, texto do modelo v1 escrito com os pedidos do dono de 08/12/2026: resumo no início, cláusula clara de reposição (perda, não devolução, quebra sem conserto e conserto até o limite), cláusulas de proteção do AlugApp (não guarda o dinheiro do aluguel nem valores em disputa) e registros guardados por 5 anos depois do fim do aluguel; fotos e vídeos pelo prazo dos Termos (90 dias; 1 ano em reclamação sem acordo ou com acordo descumprido, como no desenho). Sem marca de rascunho: o dono decidiu, em 08/12/2026, publicar sem revisão de advogado. No v1, o registro do estado do item diz sempre "fotos" (o vídeo só entra no texto a partir de um modelo com número 2 ou maior).
- Task 3, Termos de Uso ajustados no mesmo commit (anexo mascarado; 5 anos para os registros; 90 dias / 1 ano para fotos e vídeos). A versão continua `2026-12-v1`, porque os Termos ainda não foram publicados.
- Task 3, pedidos feitos antes de `20261217` não têm contrato e seguem as regras de hoje (o locador aceita sem contrato).

- Task 4, pedido: o botão "Ver contrato e pedir" chama `previa_contrato` e relê `item.valor_reposicao` ao mesmo tempo; o destaque do valor de reposição no modal usa o valor relido (o texto do servidor é o que vale). "O contrato foi atualizado" reabre a prévia nova com a caixa desmarcada. Erros do INSERT que não são do contrato continuam "Erro ao enviar solicitação: ...". Anúncio sem valor de reposição: "Alugar" e "Ver contrato e pedir" desabilitados, com o motivo.
- Task 4, aceite no Chat: o app decide se o pedido tem contrato por `solicitacao_aluguel.hash_contrato_visto` (a linha que já vem carregada). Sem hash: aceita como antes. Com hash: confere a conta Mercado Pago, lê o contrato, abre o modal "Aceitar contrato e pedido", chama `aceitar_contrato` e só então muda o status. Se a leitura do contrato falhar, mostra "Não foi possível abrir o contrato. Tente novamente." e não muda nada. Aceite e mudança de status não são uma operação só: se a mudança falhar, tocar em "Aceitar" de novo segue direto para o status.
- Task 4, leitura de `contrato_aluguel`: sempre com as colunas pelo nome (`COLUNAS_CONTRATO`, `COLUNAS_RESUMO`), nunca IP nem `anexo_completo_*`. O "Ver contrato" aparece para as duas partes e mostra o anexo mascarado. O modal do contrato prende o foco, fecha com Esc (fora do envio) e devolve o foco a quem abriu.
- Task 4, aba "Regras" do anúncio e regras do cadastro de anúncio alinhadas com o contrato v1 (pagamento pelo app via Mercado Pago; reposição, ou conserto até o valor de reposição; diária de atraso; sem caução).
- Task 6: Política de Privacidade com bases legais (art. 7º, V e VI), tabela de guarda (5 anos depois do fim do aluguel; fotos e vídeos 90 dias / 1 ano), anexo mascarado e exclusão com anonimização. Corrigido o trecho antigo que dizia que o app não processa pagamentos (agora cita o Mercado Pago). Marca de rascunho mantida; a data de "Última atualização" deve ser trocada no dia da publicação. `DOCUMENTACAO.md` ganhou a seção 13 (Entrega 1) com o roteiro de publicação. `qase/casos.json` com AUT-150 a 169 e os casos manuais CT-057 e CT-058 (nada foi enviado ao QASE).

- Task 5, fatos de produção conferidos pelo dono em 08/12/2026 (consultas só de estrutura): `users` tem NOT NULL em `fullName`, `email`, `cpf`, `birthDate`, `phone`, `gender`, `created_at` e `is_banned`; índices únicos em `email`, `lower(email)`, `phone` (quando não nulo), `auth_id` e `cpf_hash`; nenhum `check` e nenhuma FK; o único gatilho em `auth.users` é `on_auth_user_email_updated` (copia o e-mail novo para `users.email`); o corpo de produção de `delete_user_account(text)` veio de `pg_get_functiondef` e agora está versionado; ainda existe `delete_user_account()` sem parâmetro; buckets `items` e `avatars` são públicos.
- Task 5, anonimização (`privado.anonimizar_usuario`, usada pelo Admin e pela própria pessoa): antes de limpar, gera o anexo que faltar nos aluguéis pagos; grava o perfil antes de `auth.users` (a cópia de e-mail do gatilho só regrava o mesmo marcador); valores neutros nas colunas obrigatórias; `is_banned = true` (fecha a janela do JWT ainda válido); no login, `banned_until` daqui a 100 anos (o Auth não lê `infinity`), marcador de e-mail, telefone e metadados limpos, senha e tokens `''`, e apaga sessões, refresh tokens, one-time tokens, identidades, MFA e flow_state; apaga notificações, favoritos e preferências; anúncios saem do ar por exclusão lógica. Ficam: pedidos, contratos, transações, pagamentos, mensagens, avaliações e chamados. Auditoria `anonymize_user` só com "Usuário #id" (autor "próprio usuário" quando é a própria pessoa).
- Task 5, conta com aluguel em andamento (pendente até aguardando_devolucao, como parte ou dona do anúncio) não é excluída nem anonimizada: o anexo só nasce no pagamento. Conta anonimizada não é desbanida por nenhuma chamada com JWT (só pelo SQL Editor).
- Task 5, o desvio do gatilho de CPF usa o JWT (servidor, admin ou o dono da conta), porque `fn_users_cpf_aceite` é security definer e lá dentro `current_user` é o dono.

- Taxa paga pelo locador (decisão do dono em 08/12/2026, feita na branch `feat/taxa-paga-pelo-locador`, a partir da main): quem aluga paga o valor do aluguel mais a tarifa do Pix ou do cartão; a taxa do AlugApp (10%) sai do valor do locador como `marketplace_fee` (aluguel de R$ 10,00 no Pix: o locatário paga R$ 10,10 e o locador recebe R$ 9,00). Nesta branch, o texto do contrato v1 (resumo e cláusula 3), os Termos (seção 5) e as Regras do anúncio e do cadastro de anúncio já dizem isso. Os textos de `FormAnuncio`, `Chat`, `Perfil` e `DetalhesItem` ("Opções ao pagar") vêm da branch da taxa: no merge da main nesta branch, ficar com os textos novos. **Aplicar a `20261217` só depois deste ajuste** (o v1 não muda depois de aplicado).

### Pendências da Task 5 (para o dono decidir)

- **Arquivos de foto no Storage:** o bucket `avatars` é público e não tem policy de DELETE; a anonimização limpa `avatar_url`, mas o arquivo continua acessível a quem tiver a URL (o mesmo vale para as fotos de anúncio na exclusão sem contrato). A Política foi ajustada para não prometer que o arquivo é apagado. Resolver com uma policy de DELETE do dono no bucket e a remoção pelo app, ou junto com o job de fotos da Entrega 2.
- Tokens do Mercado Pago em `privado.contas_recebedor` de quem foi anonimizado: ficam por causa de estornos; decidir prazo.
- `auth.audit_log_entries` fica (log de segurança do Auth). `cpf_hash` fica até a limpeza da Entrega 3.
- Menores: policy `mensagem_delete_admin` ainda deixa admin apagar mensagem pela API; selo próprio para `anonymize_user` no log do Admin; diálogo de exclusão de anúncio no Admin ainda fala em apagar fotos e mensagens; a "exclusão física" do Admin não apaga `auth.users` (comportamento antigo).

### Pendências da Task 3 (para o dono conferir)

- **Publicação:** depois de aplicar `20261217`, o app atual não consegue pedir aluguel ("Atualize o AlugApp para pedir este aluguel.") e o locador não consegue aceitar pedido com contrato até ter o botão de aceite. Aplicar junto com a publicação da Task 4 no site e no Android.
- Task 4: no Chat, "O contrato mudou. Abra de novo e aceite." (hash divergente no aceite do locador) só mostra o erro, sem reabrir sozinho; não deve acontecer, porque o hash gravado não muda.
- Task 6: `qase/README.md` ainda cita as faixas antigas de casos (CT-001 a CT-050, AUT-001 a AUT-088).
- Textos jurídicos (contrato v1, Termos e Política) publicados sem revisão de advogado, por decisão do dono em 08/12/2026; marcas de rascunho retiradas. Depois de aplicado, o v1 não pode mudar; uma revisão vira modelo novo (`v2`, número 2), marcado como vigente no lugar do v1.
- Modalidade (entrega ou retirada) não aparece no texto do contrato: confirmar com o dono se deve entrar.
- ~~Funções do Admin que apagam pedidos com contrato~~ e ~~mensagens do chat na exclusão de conta~~: resolvidas na Task 5 (anonimização em vez de apagar). O job anual que apaga o que passou dos 5 anos ainda não existe (entra numa entrega futura, antes de 2031) e precisa incluir as mensagens do chat.
- Entrega 2: o job que apaga fotos e vídeos (90 dias / 1 ano) ainda não existe. Até ele existir, as fotos ficam guardadas por mais tempo do que os Termos dizem; publicar os Termos junto com o job ou avisar o advogado.
- Troca da chave `cpf_chave` do Vault: ver "Troca da chave cpf_chave" abaixo (também no cabeçalho de `20261217_contrato_aluguel.sql`).
- O que sobra do oráculo de CPF: ao gravar o perfil, um CPF que já existe é recusado (23505) e a conta pode tentar outro; um CPF livre fica gravado e não muda mais pelo app. Cada palpite errado custa uma conta nova (e-mail confirmado ou conta Google), sujeita aos limites de cadastro do Supabase Auth. Não dá para fechar sem tirar a checagem de CPF repetido.
- Achado fora do escopo, sem mudança: `cadastro_existe` responde a visitante (anon), sem limite, se um e-mail ou um telefone tem cadastro. O Cadastro e o CompletarPerfil dependem disso. Não revela CPF; avaliar limite de chamadas ou mensagem genérica numa entrega futura.
- Achado fora do escopo, já resolvido: `locador_tem_conta_recebedor_ativa` usava `current_user` dentro de security definer. Corrigido na main por `20261219_conta_mp_consulta_restrita` (aplicada em produção pelo dono em 08/12/2026; teste com 4 OK).
- Achado fora do escopo: o `check` de status de `solicitacao_aluguel` não tem `'moderacao'`. O teste do canal de moderação aceita só sucesso sem contrato ou o erro 23514 desse `check` (roda depois de todos os gatilhos BEFORE).
- Testes que não dá para fazer no script de produção: anúncio com reposição fora da faixa (o `check` não deixa criar) e troca do modelo vigente (mexeria na linha v1, que já existe). O segundo foi trocado por mudar o preço do anúncio do próprio script entre a prévia e o pedido (mesmo mecanismo de hash).
- Rollback `20261217_contrato_aluguel`: para com erro se já houver contrato gravado (são registros legais). O rollback de `20261217_cadastro_sem_oraculo_cpf` volta o `cadastro_existe` de `20261213` e tira `trg_users_cpf_fixo`; com o contrato aplicado, isso reabre o oráculo.
- Testes que não dá para fazer no script de produção: a mensagem "Não é permitido apagar o contrato de um aluguel." (só o postgres tem DELETE, e no SQL Editor a sessão já é dele) e uma função security definer chamada pela API tentando apagar; `privado.gerar_anexos_pendentes()` (passaria por contratos reais). O script confere a consulta de pendentes e a geração só no pedido dele, e que anon, authenticated e service_role não executam as duas funções.

#### Anexos pendentes

Consulta de conferência (esperado 0):

```sql
select count(*)
from public.contrato_aluguel c
join public.solicitacao_aluguel s on s.idsolicitacao = c.idsolicitacao
where c.anexo_identificacao is null
  and not s.eh_moderacao
  and s.status in ('aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao', 'concluido');
```

Quando rodar: uma vez por semana, sempre que o log do Postgres mostrar "Anexo de identificação do aluguel N não gerado", depois de mexer no segredo `cpf_chave` do Vault e antes de gerar um dossiê. Se der mais que 0, rodar no SQL Editor `select privado.gerar_anexos_pendentes();`, que devolve quantos anexos gerou. Os que falharem de novo deixam o mesmo aviso no log do Postgres; o motivo mais comum é o `cpf_chave` ausente no Vault.

#### Troca da chave cpf_chave

A chave cifra `users.cpf` e `contrato_aluguel.anexo_completo_cifrado` e é a chave do HMAC de `users.cpf_hash`. Numa transação só, como postgres no SQL Editor, numa hora de pouco uso:

1. `lock table public.users, public.contrato_aluguel in exclusive mode;`
2. Copiar para uma tabela temporária o texto decifrado com a chave antiga (`privado.decifrar_cpf`) de cada `anexo_completo_cifrado` e de cada `users.cpf`.
3. Trocar o segredo `cpf_chave` no Vault (`vault.update_secret`).
4. `alter table public.contrato_aluguel disable trigger trg_contrato_aluguel_imutavel;`
5. Recifrar cada anexo com `privado.cifrar_texto` **só** quando `privado.hash_texto(texto decifrado) = anexo_completo_hash_sha256` (prova de que o texto não mudou). Se algum não conferir, `rollback`.
6. `alter table public.contrato_aluguel enable trigger trg_contrato_aluguel_imutavel;`
7. Regravar `users.cpf` com os dígitos da tabela temporária: o gatilho `trg_users_cpf_aceite` cifra com a chave nova e recalcula `cpf_hash`.
8. Conferir as contagens e dar `commit`.

Alternativa sem desligar o gatilho: segredo novo no Vault com o prefixo `enc:v2:`, `privado.decifrar_cpf` escolhendo a chave pelo prefixo, e o `check` de `anexo_completo_cifrado` e o gatilho de `users` aceitando `enc:v2:`. O que está em `enc:v1:` continua legível e nada é recifrado.

### Pendências menores para a revisão final da Entrega 1

- Task 1: a tela de Termos aparece antes das telas de MFA e de troca de senha; URL dos Termos repetida em 5 arquivos (existe `URL_TERMOS`).
- Task 2: `exige_video` sem padrão quebra inserts que pulam gatilhos; no EditarItem, o valor salvo de `exige_video` vence a sugestão da categoria em anúncios antigos; faixa "sem reposição" não some ao digitar; `eslint-disable` no carregamento do EditarItem; AUT-156 só cobre a chamada da RPC.
