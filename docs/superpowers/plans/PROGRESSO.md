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
| 3. Contrato no banco | concluída e revisada (achados da revisão e CPF mascarado corrigidos), **aguarda o dono** aplicar `20261217` e rodar `teste_base_legal.sql` | `ffbfc35`, `8d1f692` |
| 4. Contrato no app | a fazer | — |
| 5. Guarda e exclusão | a fazer | — |
| 6. Política e documentação | a fazer | — |

Suíte do app depois da Task 3 (com a main mesclada em `589d692`): 51 suítes, 170 testes passando; `tsc` limpo.

Fora dos planos, já na branch: `supabase/migrations/20261214_agendamentos_mp.sql` liga os agendamentos `mp-expirar-pagamentos` e `mp-reconcile-30m` (independente; pode ser aplicada antes).

### Antes de aplicar (dono)

- Antes de aplicar `20261216`: se a coluna `item.valor_reposicao` já existir (alguma versão antiga da migration aplicada), conferir `select count(*) from public.item where valor_reposicao < 1` (esperado 0). Se a coluna ainda não existir, a consulta dá erro de coluna inexistente e não há o que conferir.
- `teste_base_legal.sql` roda as três seções com usuários criados pelo próprio script (nenhum perfil real é usado ou alterado). Cada seção termina com a linha "Seção N executada até o fim" = ok; se ela vier com erro ou "ausente", a seção parou no meio.
- A linha "Apagar o contrato de um aluguel" (service_role) usa `set role service_role`. Se vier "permission denied to set role", o papel postgres do projeto não pode assumir service_role e o teste não rodou (não é falha da migration).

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
- Task 3, contrato imutável (`trg_contrato_aluguel_imutavel`, vale até para o dono do banco): o aceite do locador (data e IP) e o anexo (os cinco campos) entram uma vez, cada grupo inteiro no mesmo UPDATE (também garantido por `check`); o resto nunca muda. Só o papel `postgres` apaga contrato (`trg_contrato_aluguel_sem_apagar`, BEFORE DELETE e BEFORE TRUNCATE): a limpeza manual do rollback e o job de guarda da Task 5 rodam como postgres; service_role (Edge Functions) é barrado. `aceitar_contrato` pode ser chamada de novo sem erro (não muda data nem IP) e só aceita com o pedido pendente.
- Task 3, modelo publicado (`trg_modelo_contrato_imutavel`): só `vigente` muda. Texto novo é versão nova.
- Task 3, anexo de identificação (pedido do dono de 08/12/2026), gravado quando o status entra em aprovado, aguardando_entrega, em_andamento, aguardando_devolucao ou concluido:
  - `anexo_identificacao`, visível às duas partes: nome completo e CPF mascarado `***.456.789-**` (ocultos os 3 primeiros dígitos e os 2 verificadores);
  - `anexo_completo_cifrado`, só para o AlugApp: nome completo e CPF inteiro, cifrado como `users.cpf` (`enc:v1:`, chave `cpf_chave` do Vault; abre com `privado.decifrar_cpf`). Fica no contrato, então sobrevive à anonimização da conta (Task 5 limpa `users.cpf`); fornecido só quando a lei exigir;
  - três hashes SHA-256: `hash_sha256` (texto do contrato), `anexo_hash_sha256` (anexo mascarado), `anexo_completo_hash_sha256` (anexo completo antes de cifrar). O último não vai para o app: com o nome e os 6 dígitos do meio, ele revelaria o CPF em umas mil tentativas.
  - Se falhar, só registra um aviso (nunca impede a confirmação do pagamento) e tenta de novo na próxima mudança de status.
- Task 3, texto do modelo v1 escrito com os pedidos do dono de 08/12/2026: resumo no início, cláusula clara de reposição (perda, não devolução, quebra sem conserto e conserto até o limite), cláusulas de proteção do AlugApp (não guarda o dinheiro do aluguel nem valores em disputa) e registros guardados por 5 anos depois do fim do aluguel; fotos e vídeos pelo prazo dos Termos (90 dias; 1 ano em reclamação sem acordo ou com acordo descumprido, como no desenho). Marca `-- RASCUNHO: revisar com advogado antes de publicar` acima do insert. No v1, o registro do estado do item diz sempre "fotos" (o vídeo só entra no texto a partir de um modelo com número 2 ou maior).
- Task 3, Termos de Uso ajustados no mesmo commit (anexo mascarado; 5 anos para os registros; 90 dias / 1 ano para fotos e vídeos). A versão continua `2026-12-v1`, porque os Termos ainda não foram publicados.
- Task 3, pedidos feitos antes de `20261217` não têm contrato e seguem as regras de hoje (o locador aceita sem contrato).

### Pendências da Task 3 (para o dono conferir)

- **Publicação:** depois de aplicar `20261217`, o app atual não consegue pedir aluguel ("Atualize o AlugApp para pedir este aluguel.") e o locador não consegue aceitar pedido com contrato até ter o botão de aceite. Aplicar junto com a publicação da Task 4 no site e no Android.
- Advogado: revisar o texto antes de aplicar. Depois de aplicado, o v1 não pode mudar; uma revisão vira modelo novo (`v2`, número 2), marcado como vigente no lugar do v1.
- Modalidade (entrega ou retirada) não aparece no texto do contrato: confirmar com o dono se deve entrar.
- Funções do Admin que apagam pedidos de verdade vão falhar quando o pedido tiver contrato (chave com `on delete restrict`). Tratar na Task 5.
- Task 5: a guarda de 5 anos inclui as mensagens do chat (cláusula 10 e Termos), mas o desenho só lista linhas de contrato, evidência, reclamação e dossiê no job de guarda. Garantir que as mensagens de aluguel com contrato não sejam apagadas antes de 5 anos (nem na exclusão de conta).
- Entrega 2: o job que apaga fotos e vídeos (90 dias / 1 ano) ainda não existe. Até ele existir, as fotos ficam guardadas por mais tempo do que os Termos dizem; publicar os Termos junto com o job ou avisar o advogado.
- Se a chave `cpf_chave` do Vault for trocada, além de `users.cpf` é preciso cifrar de novo `contrato_aluguel.anexo_completo_cifrado`.
- Achado fora do escopo: `locador_tem_conta_recebedor_ativa` (security definer) usa `current_user`, que lá dentro é sempre o dono; qualquer usuário logado consegue saber se outro usuário tem conta Mercado Pago ativa. Não foi mudado.
- Achado fora do escopo: o `check` de status de `solicitacao_aluguel` não tem `'moderacao'`. O teste do canal de moderação aceita só sucesso sem contrato ou o erro 23514 desse `check` (roda depois de todos os gatilhos BEFORE).
- Testes que não dá para fazer no script de produção: anúncio com reposição fora da faixa (o `check` não deixa criar) e troca do modelo vigente (mexeria na linha v1, que já existe). O segundo foi trocado por mudar o preço do anúncio do próprio script entre a prévia e o pedido (mesmo mecanismo de hash).
- Rollback `20261217`: para com erro se já houver contrato gravado (são registros legais).

### Pendências menores para a revisão final da Entrega 1

- Task 1: a tela de Termos aparece antes das telas de MFA e de troca de senha; URL dos Termos repetida em 5 arquivos (existe `URL_TERMOS`).
- Task 2: `exige_video` sem padrão quebra inserts que pulam gatilhos; no EditarItem, o valor salvo de `exige_video` vence a sugestão da categoria em anúncios antigos; faixa "sem reposição" não some ao digitar; `eslint-disable` no carregamento do EditarItem; AUT-156 só cobre a chamada da RPC.
