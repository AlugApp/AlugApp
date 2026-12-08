# Proteção dos aluguéis sem responsabilizar o AlugApp — Design

Data: 2026-12-07 (revisado em 2026-12-08, duas rodadas de revisão) ·
Status: aguardando aprovação do dono do produto

## 1. Por que

Hoje, se algo quebra num aluguel, existem só três fotos (antes, recebimento e
devolução) e a boa-fé das partes. O objetivo do dono do produto é que **o
AlugApp e seus desenvolvedores não sejam responsabilizados por quebra de
contrato entre locador e locatário**. A plataforma aproxima as partes, registra
provas e aplica as próprias regras da casa. Não guarda dinheiro em disputa e
não decide quem tem razão.

Ressalva jurídica (vai para a documentação do projeto): "nunca ser
responsabilizado" não é garantível. O AlugApp cobra 10% e processa o pagamento,
o que o aproxima do modelo "Mercado Livre" na jurisprudência. O CDC anula
cláusulas que excluem responsabilidade (art. 25 e art. 51, I). O desenho
**reduz o risco e documenta a diligência**. Os textos finais (Termos de Uso,
modelos de contrato, Política de Privacidade) devem ser revisados por advogado
ou professor de Direito.

## 2. Objetivos, não objetivos e anti-objetivos

**Objetivos**
- Deixar escrito e aceito, por cada usuário e em cada aluguel, que o contrato
  é entre locador e locatário e que o AlugApp é só intermediário.
- Provas (foto e, quando o item "funciona", vídeo) com horário e integridade
  verificáveis por terceiros, dentro dos limites descritos em 5.2.
- Um rito de reclamação igual para os dois lados, que leva a um acordo entre
  as partes ou a um dossiê para a Justiça.
- Reputação feita só de fatos que o próprio app presenciou.

**Não objetivos (fora deste projeto)**
- Caução de qualquer tipo (rejeitada: depende do saldo do locador e expõe a
  plataforma). Pré-autorização no cartão. Seguro de terceiros. Assinatura por
  provedor externo (fica preparada, não implementada). ICP-Brasil. iOS.

**Anti-objetivos (se acontecer, o projeto falhou mesmo funcionando)**
- O AlugApp decidir valores ou quem tem razão.
- O AlugApp guardar dinheiro em disputa.
- **Dinheiro se mover sem o "Aceito" explícito de quem paga.** Silêncio nunca
  vira acordo. Exceções, todas escritas no contrato que as duas partes
  aceitaram, executadas pelo servidor sem ninguém decidir:
  1. desistência do locatário antes da entrega = estorno total (5.3);
  2. pagamento sem aluguel válido volta automaticamente (pagamento após
     cancelamento/expiração, pagamento duplicado) (5.3).
- O app exibir acusações (conteúdo ou contagem de reclamações, direta ou
  indiretamente).
- Prometer nas telas, nos Termos ou no dossiê mais do que as provas provam.

## 3. Restrições do projeto existente

- **Zero trust no banco.** A máquina de estados do aluguel é o gatilho
  `fn_solicitacao_protege_colunas` (security invoker de propósito, #187;
  versão vigente em `supabase/migrations/20261206_split_pagamentos_mp_v1.sql`).
  Ela **retorna cedo para quem não é `anon`/`authenticated`**
  (linhas 521-524), então RPCs security definer e jobs não passam por regra
  nenhuma ali. Há um segundo gatilho, `trg_00_solicitacao_colunas_cliente`
  (`20261213_varredura_seguranca.sql`), que valida colunas que o cliente pode
  mexer, incluindo o formato das URLs das fotos.
- **Validações do INSERT do pedido** rodam em gatilhos que checam
  `current_user in ('anon','authenticated')`: banido (varredura:169), anúncio
  excluído (item_exclusao_logica:55), validade do anúncio
  (anuncio_validade:52), limites dos campos (limites_campos:177). Uma RPC
  security definer pularia todas; o Postgres não permite `SET ROLE` dentro de
  security definer.
- **Status permitidos** têm CHECK em `solicitacao_aluguel` (última versão em
  `20261201_status_aguardando_devolucao.sql`). Status novos exigem atualizar o
  CHECK e as listas de "status ativos" espalhadas (disponibilidade do item,
  `datas_reservadas_item`, bloqueio de exclusão, views de insights/dashboard).
- **Pedido de aluguel hoje** é um INSERT direto do cliente
  (`DetalhesItem.tsx:352`, política `solicitacao_insert_locatario`); o valor é
  recalculado no gatilho por `calcular_valor_aluguel` (execução só para
  service_role).
- **Pagamentos.** Split Mercado Pago com OAuth do locador: o dinheiro vai para
  a conta MP dele; o AlugApp retém só `marketplace_fee`. Checkout Pro
  (preferências). O webhook e o `mp-reconcile` localizam o aluguel por
  `external_reference = solicitacao_aluguel.codigo_referencia`
  (`processPaymentViaRpc` em `_shared/mp.ts:498`, `mp-reconcile:43-49`).
  O estorno atual (`mp-estornar-pagamento`) é sempre **total**, só antes da
  entrega: o locatário pode em `aprovado`; locador ou Admin em
  `aguardando_entrega` (linhas 124-138). Os alertas
  `pagamento_apos_cancelamento` (varredura:462-506) e `pagamento_duplicado`
  (split:836-854) hoje dependem de o Admin estornar; o texto de
  `travarERegistrarFalhaEstorno` manda o Admin "mediar".
- **Fotos de vistoria hoje**: o cliente envia para o bucket **público**
  `items` em `rental/<idsolicitacao>-<etapa>-<ts>` e grava a URL pública em
  `foto_antes_url`, `foto_recebimento_url`, `foto_devolucao_url`.
- **Exclusões pelo Admin**: `admin_delete_user` e `admin_delete_item`
  (`20261126_admin_blindagem.sql:320-440`) fazem DELETE físico de pedidos,
  pagamentos e mensagens.
- **Dados pessoais em `users`**: `fullName`, `email`, `phone`, `gender`,
  `avatar_url`, `cep`, `rua`, `numero`, `complemento`, `bairro`, `cidade`,
  `estado`, `cpf` (cifrado), `cpf_hash`.
- **Avaliações**: `avaliacao` é pública (`20261112_rls_seguranca.sql:486`),
  com nota e comentário livre (censura de palavrões no servidor), exibida em
  `AvaliacoesUsuario` (DetalhesItem e Perfil); `PerfilPublico` mostra a média.
- **Migrations**: idempotentes, com rollback em `supabase/rollback/`,
  numeradas em sequência depois de `20261214_*`. O dono do produto aplica
  manualmente no SQL Editor e publica as Edge Functions. **O Claude não faz
  commits.**
- **Agendamentos**: pg_cron disponível; o padrão do projeto é deixar o
  `cron.schedule(...)` documentado como comentário no fim da migration para
  rodar à mão (ver `20261125_mercadopago_pagamentos.sql`).
- **Notificações**: tabela `notificacoes_app` + preferências por categoria
  (`src/lib/preferenciasNotificacao.ts`, `categoriaDoTipo`). Tipos não
  mapeados numa categoria sempre notificam.
- **Aceite de política**: padrão existente `users.aceite_privacidade_em` +
  componente `AceitePrivacidade`.
- **Android**: Capacitor 8 embarcando o build web. O manifest não tem
  `CAMERA` nem `RECORD_AUDIO`.
- **Testes**: CI roda `tsc --noEmit` e Jest. Não há harness de teste SQL.
- **Plano Supabase desconhecido** (gratuito = 1 GB de Storage). Lista real de
  categorias desconhecida (dados de referência citam Ferramentas, Esportes,
  Eletrônicos, Móveis).

## 4. Abordagens consideradas

| | Abordagem | Troca | Decisão |
|---|---|---|---|
| A | Estender o que existe: regras no banco (máquina de estados, tabelas novas, RPCs) e Edge Functions só para o mundo externo (MP, carimbo de tempo, Storage, PDF) | Segue o padrão zero trust; reaproveita Chat, estorno, notificações e aceite. Mais SQL numa função já grande | **Escolhida** |
| B | Módulo de reclamações em TypeScript (Edge Functions donas da lógica) | Mais legível/testável, mas divide as regras do aluguel e exige exceção para funções mudarem estado | Rejeitada |
| C | Serviços prontos (captura de provas, plataformas de mediação) | Custo por uso; mediação põe um terceiro decidindo | Rejeitada |

Também rejeitadas no caminho: caução cobrada junto e devolvida por estorno
(depende do saldo do locador), caução retida pelo AlugApp (plataforma vira
custodiante e juíza), pré-autorização no cartão (só crédito, 7 dias, exige
trocar o Checkout Pro), assinatura por provedor externo (custo e atrito; o que
protege a plataforma são os Termos e as provas).

## 5. Desenho

Quatro entregas, nesta ordem (cada uma útil sozinha):

1. Base legal · 2. Provas · 3. Reclamação · 4. Reputação factual

### 5.0 Regras transversais

**Versão do contrato decide as regras.** Cada entrega publica uma versão nova
do modelo de contrato (`v1` na Entrega 1, `v2` na 2, `v3` na 3). O contrato
gravado no aluguel guarda a versão e os valores congelados (5.1). A máquina de
estados, as RPCs e os jobs decidem o que exigir **pela versão gravada no
contrato do aluguel**, nunca pelo estado atual do sistema:
- aluguel sem contrato (criado antes da Entrega 1) → fluxo antigo, sem rito;
- `v1` → fotos como hoje, sem rito de reclamação no app;
- `v2` → provas novas (5.2), sem rito;
- `v3` → provas + rito de reclamação + confirmação/conclusão automáticas
  (5.3).
O texto de cada versão só promete o que já existe naquela versão.

**Onde fica cada validação.**
- Transições feitas pelo cliente (UPDATE em `solicitacao_aluguel`): no
  gatilho `fn_solicitacao_protege_colunas`. Como ele é security invoker, lê
  `contrato_aluguel`, `evidencia` e `reclamacao` por funções auxiliares
  security definer que devolvem só booleanos, no padrão de
  `locador_tem_conta_recebedor_ativa` (ex.: `contrato_aceito_locador(id)`,
  `evidencias_completas(id, momento)`).
- O pedido continua sendo um INSERT do cliente (5.1), para que todas as
  validações de INSERT atuais continuem rodando como o cliente.
- RPCs security definer (`aceitar_contrato`, `abrir_reclamacao`,
  `responder_proposta`, `registrar_devolucao_reclamacao`,
  `contestar_devolucao` etc.) e jobs **não passam pelo gatilho**: cada uma
  valida por conta própria participante, papel, status, versão do contrato,
  restrição de conta e prazos, na mesma transação, com `select ... for update`
  na solicitação. Uma função `validar_transicao(...)` compartilhada evita
  duplicar regra entre o gatilho e as RPCs.
- Edge Functions só falam com o mundo externo e chamam RPCs `_server`
  (service_role) que fazem as validações.

### 5.1 Entrega 1 — Base legal

**Termos de Uso**
- Página estática `public/termos-de-uso.html`, no mesmo estilo de
  `politica-privacidade.html`, com versão no texto (ex.: `2026-12-v1`).
- Conteúdo mínimo: AlugApp é intermediário e não é parte do aluguel; não cobra
  caução nem garante itens; contrato é entre as partes; as duas exceções de
  movimento automático de dinheiro (seção 2); rito de reclamação e prazos (a
  partir da v3); descumprir acordo gera restrição de conta; o que as provas
  provam e o que não provam (5.2); avaliações são conteúdo dos usuários e
  podem ser denunciadas; guarda de dados; foro/Juizado. Rascunho escrito pelo
  builder, marcado para revisão jurídica.
- `users.aceite_termos_em timestamptz` e `users.aceite_termos_versao text`,
  protegidos como `aceite_privacidade_em`. Aceite no cadastro; contas
  existentes aceitam no próximo login, com o mesmo bloqueio de tela do
  `AceitePrivacidade`. Versão nova dos Termos pede novo aceite.

**Aviso ao locador**
- Ao publicar ou editar anúncio, caixa obrigatória: "Entendo que o AlugApp não
  cobra caução nem garante o item. A proteção vem do contrato e das provas."
- Guardado por item: `item.aviso_sem_caucao_aceito_em timestamptz`.
- A mesma frase entra no contrato.

**Campos novos no anúncio** (`FormAnuncio`)
- `item.valor_reposicao numeric(12,2)` — obrigatório em anúncios novos.
  Anúncio antigo sem esse valor **não aceita pedidos**: a prévia do contrato
  não é gerada, o botão "Pedir" mostra o motivo e o locador recebe aviso para
  completar. Limites no estilo de `20261208_limites_campos.sql`.
- `item.diaria_atraso numeric(12,2)` — padrão = `valor_aluguel_diario`,
  editável.
- `item.exige_video boolean` — caixa "Este item liga, tem motor, bateria ou
  partes móveis". Vem marcada se `categoria.sugere_video = true`; o locador
  pode mudar (decisão do dono: opção C). Só tem efeito em contratos `v2+`.
- `categoria.sugere_video boolean default false`, editável pelo Admin.

**Contrato por aluguel** (decisão do dono: aceite dentro do app, opção A)
- `modelo_contrato (versao text pk, texto text, vigente boolean, criado_em)`
  com placeholders. Um único modelo vigente.
- `contrato_aluguel` (1 por `idsolicitacao`, FK `on delete restrict`):
  - `versao_modelo`, `texto` (cópia final preenchida), `hash_sha256`;
  - **valores congelados**: `valor_aluguel_centavos`,
    `valor_reposicao_centavos`, `diaria_atraso_centavos`, `exige_video`;
    tetos, prazos e exigências de prova leem daqui, nunca do item;
  - `aceite_locatario_em`, `aceite_locatario_ip`, `aceite_locador_em`,
    `aceite_locador_ip`;
  - `anexo_identificacao` (texto) + `anexo_hash_sha256` + `anexo_gerado_em`.
  - Sem UPDATE/DELETE para clientes.
- **Identificação**: o texto aceito (e o hash) identifica as partes só pelo
  **nome e pelo id AlugApp**, sem CPF nenhum (nem mascarado). O **anexo de
  identificação com CPF completo** das duas partes é gerado pelo servidor
  quando o pagamento é aprovado e fica visível só às duas partes e no dossiê.
  - *Alterado em 08/12/2026 (decisão do dono):* o anexo visível às partes
    (`anexo_identificacao`) traz o nome completo e o CPF **mascarado**
    (`***.456.789-**`). A cópia completa (CPF inteiro) fica cifrada em
    `anexo_completo_cifrado`, com hash em `anexo_completo_hash_sha256`, só
    para o AlugApp, e só sai quando a lei exigir. O dossiê usa o anexo
    mascarado. `cadastro_existe` deixou de responder sobre CPF e o app não
    troca mais o CPF já gravado, para o anexo mascarado não virar oráculo do
    CPF inteiro (`20261217_cadastro_sem_oraculo_cpf.sql`).
- **Texto determinístico**: o texto preenchido depende só de dados do pedido
  (item, datas, valores calculados pelo servidor, nomes/ids, versão). Nada de
  `now()` ou data de geração dentro do texto; datas e horários de aceite
  ficam nas colunas. Assim o hash da prévia e o do pedido batem.
- Fluxo:
  1. **Prévia**: RPC `previa_contrato(iditem, inicio, fim)` (security definer)
     monta o texto com a **mesma** `calcular_valor_aluguel` e devolve texto +
     hash. Recusa se o item não tem `valor_reposicao` ou se o locador está
     restrito.
  2. **Pedido**: continua o INSERT direto do cliente, com uma coluna nova
     `solicitacao_aluguel.hash_contrato_visto`. Todos os gatilhos de
     validação atuais continuam rodando como o cliente. Um gatilho **AFTER
     INSERT** (security definer) regenera o texto a partir da linha já
     validada (com o valor recalculado no BEFORE), compara com
     `hash_contrato_visto` e cria o `contrato_aluguel` com o aceite do
     locatário. Se o hash não bater ou faltar, **aborta o INSERT**.
     `hash_contrato_visto` entra na lista de colunas imutáveis do gatilho de
     UPDATE. `DetalhesItem` só ganha esse campo.
  3. **Aceite do locador**: `aceitar_contrato(idsolicitacao, hash)` grava o
     aceite; a transição `pendente → aguardando_pagamento` exige
     `contrato_aceito_locador(id)`.
- **IP**: dado auxiliar, nunca prova única. Usar o cabeçalho definido pela
  infraestrutura que o cliente não controla (verificar `cf-connecting-ip`; se
  não existir, o último valor de `x-forwarded-for`), nunca o primeiro valor
  de `x-forwarded-for`.
- O contrato (e o anexo, depois do pagamento) fica acessível às duas partes
  no Chat ("Ver contrato").
- Ponto único de assinatura (gatilho do pedido / `aceitar_contrato`) para um
  provedor externo poder entrar depois sem mudar o resto.

**Guarda e exclusão (LGPD)**
- `contrato_aluguel`, `evidencia`, `reclamacao`, `reclamacao_proposta` e
  `dossie_gerado` referenciam a solicitação com `on delete restrict`.
- **Prazo de guarda dos registros** (linhas, não arquivos): **5 anos** após o
  fim do aluguel (CDC art. 27). Depois disso, um job anual apaga essas linhas
  (e então a solicitação pode ser apagada).
- `admin_delete_user`: se a pessoa tiver **qualquer** aluguel com contrato,
  a conta é **anonimizada** em vez de apagada: `fullName` vira "Usuário
  removido", e `email`, `phone`, `gender`, `avatar_url`, `cep`, `rua`,
  `numero`, `complemento`, `bairro`, `cidade`, `estado` e `cpf` são limpos;
  login bloqueado. `cpf_hash` **fica** enquanto houver restrição ou acordo
  descumprido em aberto (impede recadastro com o mesmo CPF para fugir da
  dívida) e é limpo depois. Sem contrato, segue a exclusão física de hoje.
  Base: LGPD art. 7º, VI (exercício regular de direitos em processo).
- `admin_delete_item`: item com aluguel com contrato vira exclusão lógica
  (já existe em `20261204_item_exclusao_logica.sql`), nunca DELETE físico.

### 5.2 Entrega 2 — Provas

**Quando** (decisão do dono; só em contratos `v2+`)

| Momento | Quem | Item com `exige_video` | Item sem |
|---|---|---|---|
| Entrega (`aprovado → aguardando_entrega`) | Locador | foto + vídeo | foto |
| Recebimento (`aguardando_entrega → em_andamento`) | Locatário | foto + vídeo | foto |
| Devolução (`em_andamento → aguardando_devolucao`) | Locatário | foto + vídeo | foto |
| Abrir reclamação (v3) | Quem abre | ver 5.3 | ver 5.3 |
| Item devolvido durante reclamação (v3) | Quem devolve | foto + vídeo | foto |

Qualquer parte pode registrar provas extras (momento `livre`) durante o
aluguel ativo e durante a reclamação.

**Captura**
- Só câmera ao vivo dentro do app: `getUserMedia` + `MediaRecorder` para
  vídeo e captura de quadro (canvas) para foto. Sem seletor de arquivo, sem
  galeria. Mesmo código no site e no Android.
- Vídeo: o app para a gravação em 60 s; alvo 720p e ~1 Mbps; preferir
  `video/webm` (VP8/Opus), com alternativa `video/mp4` onde o navegador só
  oferecer isso. O servidor **limita pelo tamanho** (até 10 MB para vídeo),
  não pela duração (o WebM do MediaRecorder costuma vir sem duração no
  cabeçalho). Foto: JPEG até 5 MB.
- Android: adicionar `CAMERA`, `RECORD_AUDIO` e `MODIFY_AUDIO_SETTINGS` ao
  manifest; confirmar em aparelho real que o WebView do Capacitor concede o
  `getUserMedia`.

**Armazenamento e acesso**
- Bucket novo **privado** `evidencias`, caminho
  `<idsolicitacao>/<uuid>.<ext>`. **Nenhuma política de INSERT, UPDATE,
  DELETE nem SELECT para clientes**: upload só pela URL assinada emitida pelo
  servidor; leitura só por URL assinada.
- Leitura: Edge Function `evidencia-url(id)` confere se quem pede é parte do
  aluguel (ou Admin em denúncia de fraude) e devolve URL assinada de leitura
  válida por 5 min.

**Registro de horário e integridade**
- Tabela `evidencia`: `id uuid`, `idsolicitacao`, `idreclamacao` (nulo),
  `momento` (`entrega`, `recebimento`, `devolucao`, `reclamacao`,
  `devolucao_reclamacao`, `livre`), `tipo` (`foto`, `video`), `autor`,
  `caminho`, `mime`, `tamanho_bytes`, `sha256`, `codigo_desafio` (só vídeo),
  `desafio_emitido_em`, `registrado_em` (relógio do servidor),
  `tsa_token_base64 text`, `tsa_url`, `tsa_em`, `arquivo_apagado_em`. Só a
  service role escreve. FK `on delete restrict`.
- Fluxo em duas chamadas a Edge Functions:
  1. `evidencia-iniciar(idsolicitacao, momento, tipo)`: chama RPC `_server`
     que confere participante, papel, status e versão do contrato; cria a
     linha com `desafio_emitido_em` (e código de 4 dígitos, para vídeo) e
     devolve URL assinada de upload.
  2. Vídeo: o app mostra o código grande na tela e pede para a pessoa lê-lo
     em voz alta no início. Envia o arquivo para a URL assinada.
  3. `evidencia-registrar(id)`: baixa o objeto, confere tamanho e mime,
     calcula SHA-256, grava `registrado_em = now()` e **recusa se passou de
     15 min desde `desafio_emitido_em` (foto e vídeo)**. Pede carimbo
     RFC 3161 a uma TSA gratuita (ex.: FreeTSA) sobre o hash; se a TSA
     falhar, a evidência vale assim mesmo e o job de 5.5 tenta de novo.
- A máquina de estados passa a exigir, para cada transição da tabela acima,
  evidências registradas do tipo e autor certos (via
  `evidencias_completas`). As colunas `foto_*_url` continuam para aluguéis
  antigos e `v1`.
- Tela de verificação para as partes: lista de provas com hash, horário do
  servidor e status do carimbo.

**O que as provas provam (e o que não provam)** — este texto vai para os
Termos, para a tela de verificação e para o dossiê, sem exageros:
- Provam: "este arquivo, com esta impressão digital, foi enviado pela conta
  X entre W (emissão do desafio) e Y (registro no servidor), e não mudou
  desde então"; com carimbo, uma entidade independente atesta que o hash
  existia em Y. No vídeo, o código falado indica que a gravação aconteceu
  depois de W.
- Não provam: que o arquivo foi capturado pela câmera do app (a URL assinada
  aceita qualquer arquivo; a captura ao vivo é uma barreira de interface),
  quem estava segurando o celular, nem que o item mudou de mãos.

**Guarda dos arquivos** (as linhas seguem os 5 anos de 5.1)
- Sem reclamação: arquivos apagados 90 dias após o fim do aluguel.
- Reclamação encerrada com acordo cumprido: 90 dias após o encerramento.
- Reclamação sem acordo ou com acordo descumprido: 1 ano após o encerramento,
  com aviso às partes para baixarem os arquivos.

**Privacidade**: atualizar `politica-privacidade.html` (vídeo, voz, imagem do
ambiente, anexo com CPF; finalidade; quem acessa; prazos de guarda de
arquivos e registros; base legal = execução de contrato e exercício regular
de direitos).

### 5.3 Entrega 3 — Reclamação (os dois lados; decisão do dono; contratos `v3`)

**Exceções automáticas de dinheiro** (decisão do dono: manter a desistência;
Admin sem poder de estorno)
- **Desistência antes da entrega**: enquanto o aluguel está `aprovado` (o
  locador ainda não registrou a entrega), o locatário desiste com estorno
  total. Regra escrita no contrato.
- **Pagamento sem aluguel válido volta**: pagamentos que caem nos alertas
  `pagamento_apos_cancelamento` e `pagamento_duplicado` são estornados
  automaticamente pelo servidor (com o token OAuth do locador). Regra escrita
  nos Termos e no contrato.
- Se um desses estornos automáticos falhar (saldo, conta revogada), o locador
  é notificado e tem 72 h para tentar de novo pelo app ou pagar por fora
  (mesmo mecanismo do acordo); depois, restrição de conta.
- O locador continua podendo estornar por conta própria (é o dinheiro dele).
- **O Admin não estorna.** Ele vê os alertas e as falhas; o texto de
  `travarERegistrarFalhaEstorno` e das notificações ao Admin deixa de falar
  em "mediar".

**Confirmação e conclusão automáticas** (com prazo para contestar)
- **Recebimento**: se o locatário não confirmar nem abrir reclamação em 48 h
  depois do mais tardio entre o início do aluguel (00:00 de
  `data_inicio_prevista`, horário de Brasília) e o registro da entrega, o
  recebimento é confirmado automaticamente (`aguardando_entrega →
  em_andamento`, gravando `recebido_em`). Não move dinheiro.
- **Devolução**: se o locador não confirmar nem abrir reclamação em 48 h
  depois de `devolucao_informada_em`, o aluguel conclui automaticamente. Não
  move dinheiro. O locador continua podendo confirmar antes.
- Colunas novas em `solicitacao_aluguel`: `recebido_em` e
  `devolucao_informada_em` (gravadas pelo servidor nas transições).

**Quem abre e quando**

| Quem | Motivo | Quando | Status de origem | Prova |
|---|---|---|---|---|
| Locatário | `nao_funciona` | No recebimento, no lugar de "Confirmar" | `aguardando_entrega` | obrigatória (foto; + vídeo se `exige_video`) |
| Locatário | `nao_entregue` | A partir da data de início, até a confirmação automática | `aguardando_entrega` (em `aprovado` usa a desistência) | opcional |
| Locador | `dano` | Até 48 h após `devolucao_informada_em` | `aguardando_devolucao` | obrigatória (foto; + vídeo se `exige_video`) |
| Locador | `atraso` | Até 48 h após `devolucao_informada_em`, se ela for depois de `data_fim_prevista` | `aguardando_devolucao` | opcional |
| Locador | `nao_devolvido` | (a) a partir de 7 dias após `data_fim_prevista`; ou (b) até 48 h após `devolucao_informada_em` ("ele disse que devolveu, mas não recebi") | (a) `em_andamento`; (b) `aguardando_devolucao` | opcional |

- `motivos text[]`: o locador pode combinar `dano` e `atraso` na mesma
  reclamação.
- "Recebi com problema" encerra o aluguel: o item volta ao locador e o acordo
  define a devolução do dinheiro.
- **Uma reclamação por lado por aluguel** (no máximo duas). A segunda pode
  ser aberta com o aluguel já em `em_reclamacao`, dentro da janela do motivo
  dela contada do evento original (ex.: o locatário abriu `nao_entregue`; o
  locador, que tem prova de entrega e sabe que o item está com o locatário,
  pode abrir `nao_devolvido` quando a janela dele abrir). Cada reclamação tem
  rito e dinheiro próprios.
- Em `nao_devolvido`, se o item voltar durante a reclamação, o locador pode
  **acrescentar `dano`** até 48 h depois da devolução registrada, sem abrir
  outra reclamação: as propostas em aberto ficam `substituida`, a contagem de
  rodadas **volta para 1** e o locador (quem abriu) faz a primeira proposta
  com o novo teto.

**Novo status** `em_reclamacao`.
- Entrada: transições da tabela acima, só pela RPC `abrir_reclamacao`.
- Saída: `em_reclamacao → concluido`, só pelo servidor, quando **todas** as
  reclamações do aluguel encerram.
- **Item mudando de mãos dentro da reclamação**:
  - `registrar_devolucao_reclamacao(idreclamacao)`: quem está com o item
    (locatário em `nao_funciona` e `nao_devolvido`) registra que devolveu,
    com prova (momento `devolucao_reclamacao`); grava `item_devolvido_em`.
  - `contestar_devolucao(idreclamacao)`: o outro lado responde **"não
    recebi"** em até 48 h; grava `devolucao_contestada_em`, limpa
    `item_devolvido_em` e notifica. O fato vai para o dossiê.
  - Sem contestação em 48 h, a devolução registrada vale.
- Disponibilidade do item: bloqueada enquanto o item está com o locatário
  (`nao_funciona` e `nao_devolvido` sem `item_devolvido_em` válido);
  liberada em `dano`, `atraso` e `nao_entregue`. Atualizar
  `fn_atualiza_disponivel_item`, `datas_reservadas_item` e as demais listas
  de status ativos.
- Dashboard, insights e Histórico: aluguel concluído vindo de reclamação conta
  receita **líquida** (pago − estornado + indenização recebida pelo locador,
  conforme o lado); listas de status ganham `em_reclamacao`.

**Tabelas**
- `reclamacao`: `id`, `idsolicitacao`, `aberta_por` (`locador` |
  `locatario`; a direção do dinheiro deriva daqui; `unique (idsolicitacao,
  aberta_por)`), `motivos text[]`, `descricao`, `teto_centavos`, `status`
  (`aberta`, `pausada_mp`, `aguardando_pagamento`, `aguardando_estorno`,
  `acordo_cumprido`, `sem_acordo`, `acordo_descumprido`, `resolvida_no_mp`),
  `valor_acordado_centavos`, `item_devolvido_em`, `devolucao_contestada_em`,
  `pausada_em`, `por_fora_oferecido_em`, `recebido_confirmado_em`,
  `recebimento_negado_em`, `quitado_em`, `aberta_em`, `encerrada_em`.
- `reclamacao_proposta`: `id`, `idreclamacao`, `rodada` (1–3), `autor`,
  `valor_centavos`, `mensagem`, `criada_em`, `prazo_em` (= criada + 72 h),
  `resposta` (`aceita`, `recusada`, `contraproposta`, `expirada`,
  `substituida`), `respondida_em`.

**Rito**
1. Quem abre informa motivo(s), descrição, prova (conforme a tabela) e o
   primeiro valor (≤ teto).
2. A outra parte, em 72 h: aceita, contrapropõe (nova rodada, papéis
   invertidos) ou recusa. **Na 3ª rodada só cabe aceitar ou recusar.**
3. Recusa, prazo vencido ou fim das rodadas → `sem_acordo`. Silêncio nunca é
   aceite.
4. Acordo existe quando uma proposta é aceita pela outra parte. O
   consentimento de quem paga é a própria proposta ou o "Aceito" dele.

**Tetos** (sempre a partir dos valores congelados no contrato)
- Dias de atraso = `max(0, data da devolução − data_fim_prevista)`, onde a
  data da devolução é `devolucao_informada_em`, `item_devolvido_em` válido ou,
  se o item não voltou, a data da proposta.
- Locador: `valor_reposicao_centavos` (se `dano` ou `nao_devolvido` estiver
  nos motivos) + `diaria_atraso_centavos` × dias de atraso (sempre).
- Locatário (decisão do dono: a taxa do AlugApp volta quando o aluguel não
  aconteceu): em `nao_entregue` e `nao_funciona`, `valor_aluguel_centavos` +
  **a parte da taxa do AlugApp que o MP devolver** num estorno desse valor.
  O mecanismo exato é decidido **depois do teste em sandbox** (seção 7,
  primeiro risco), com a regra: a taxa do AlugApp nunca pode sair do saldo do
  locador. Se o MP não devolver a taxa proporcionalmente num estorno parcial,
  o teto fica em `valor_aluguel_centavos` e a devolução da taxa é registrada
  como limitação conhecida (ou resolvida por outro caminho que o teste
  mostrar).

**Com acordo**
- Locatário paga (reclamação aberta pelo locador): Edge Function
  `mp-criar-pagamento-indenizacao` cria preferência com o token OAuth do
  locador, `marketplace_fee = 0`, tarifa do MP repassada ao pagador (mesma
  conta do split atual com 0 bps de plataforma),
  `external_reference = 'ind-' || reclamacao.id`. Prazo: 72 h.
- Locador devolve (reclamação aberta pelo locatário): estorno **parcial**
  (`amount` no `/refunds`) com o token OAuth do locador, disparado só pelo
  servidor quando o acordo se forma (nenhum cliente envia valor). O
  processamento do reembolso parcial em `mp_processar_pagamento_server` não
  pode cancelar o aluguel nem mudar o status da solicitação nesse caso.
- **Roteamento e reconciliação**: o roteamento por prefixo `ind-` fica em
  `processPaymentViaRpc` (`_shared/mp.ts`), indo para uma RPC nova
  `mp_processar_indenizacao_server`; o `mp-reconcile` passa a varrer também
  indenizações pendentes. **Nenhuma reclamação vira `acordo_descumprido`
  antes de o job consultar o MP** e confirmar que o pagamento não existe.
- **Quando o app não consegue mover o dinheiro** (prazo de estorno do MP
  vencido, conta MP do locador desconectada ou revogada): o app oferece
  "Pagar por fora" (Pix entre as partes; grava `por_fora_oferecido_em`) e
  quem recebe confirma com "Recebi" (`recebido_confirmado_em`). Ninguém sofre
  restrição por limite técnico; o prazo de 72 h corre a partir da oferta. Se
  quem recebe nega o recebimento (`recebimento_negado_em`), a reclamação vai
  para `sem_acordo` com o fato no dossiê, sem restrição automática.
- Pago/estornado → `acordo_cumprido`. Não pago no prazo por quem tinha como
  pagar → `acordo_descumprido` e restrição de conta.
- **Quitação tardia**: com a reclamação em `acordo_descumprido`, quem deve
  tem sempre um botão "Quitar agora", que gera uma preferência nova com o
  mesmo valor (ou repete o estorno, ou oferece o "por fora"). Pagou →
  `quitado_em`, a restrição sai sozinha; o status fica `acordo_descumprido`
  (fato histórico).
- **Disputa paralela no Mercado Pago**: se a transação do aluguel entrar em
  `em_disputa` ou `chargeback`, a reclamação vai para `pausada_mp`
  (`pausada_em`; prazos congelados; estorno parcial bloqueado; jobs pulam
  reclamações pausadas). Se o MP resolver com reembolso, a reclamação encerra
  como `resolvida_no_mp`; se o MP encerrar sem reembolso, a reclamação volta
  de onde parou com prazos renovados.

**Restrição de conta**
- Não usar `is_banned`: ele impede pagar (o `mp-criar-pagamento` recusa
  banidos), e a pessoa precisa conseguir quitar.
- `users.restrito_por_acordo_desde timestamptz`: impede pedir aluguel,
  aceitar pedidos e publicar anúncios; não impede login, Chat nem quitar.
  **Os anúncios de um locador restrito não aceitam pedidos** (o "Pedir" some
  com aviso, e o gatilho de INSERT recusa). Sai sozinha quando tudo o que a
  pessoa deve está quitado. Admin pode tirar à mão (auditado).

**Sem acordo → dossiê**
- Edge Function `dossie-gerar(idreclamacao)` gera PDF (ex.: `pdf-lib`) para
  qualquer das partes: anexo de identificação (*alterado em 08/12/2026:* o
  anexo mascarado, `anexo_identificacao`, com CPF `***.456.789-**`; a cópia
  completa cifrada só sai quando a lei exigir), contrato completo + hash +
  aceites, linha do tempo do aluguel (incluindo confirmações automáticas e
  contestações), lista de provas com SHA-256, horários do servidor e status
  do carimbo, o texto "o que as provas provam" (5.2), mensagens do Chat da
  conversa do aluguel no período, propostas e respostas, data/hora de
  geração. O hash de cada PDF fica registrado em `dossie_gerado`. Os arquivos
  de vídeo/foto são baixados à parte por `evidencia-url`.

**Admin**: não participa do rito e não move dinheiro. Vê reclamações em modo
leitura na aba Aluguéis, aplica/remove restrição com motivo (log de auditoria
existente), trata denúncias de avaliação e age em denúncia de fraude.

**Notificações** (`notificacoes_app`): reclamação aberta, nova proposta, acordo
formado, pagamento/estorno pendente, item devolvido, devolução contestada,
confirmação/conclusão automática, encerramento, restrição aplicada/removida.
**Avisos de prazo (lembrete de 24 h, prazo vencido, confirmação automática
prestes a acontecer) não são mapeados em `categoriaDoTipo`**, para que nunca
possam ser silenciados.

**UI**: tudo como cartões no Chat, onde o fluxo do aluguel já acontece.

### 5.4 Entrega 4 — Reputação factual (decisão do dono: só fatos)

- RPC `reputacao_factual(idusuario)` (security definer, só números):
  - aluguéis realizados: concluídos **que passaram por `em_andamento`**
    (`recebido_em` preenchido), sem distinguir os que tiveram reclamação;
  - acordos descumpridos (fato da própria pessoa: aceitou e não cumpriu);
  - `cpf_informado` (= tem `cpf_hash`; o selo diz **"CPF informado"**,
    porque o app só confere os dígitos).
- **Não exibir** "reclamações sem resposta" nem "concluídos sem
  reclamação": revelam reclamações recebidas e são fáceis de manipular.
- Exibir no cartão do pedido (Chat), para o locador decidir, e no
  `PerfilPublico`. Sem bloqueio automático por reputação.
- **Avaliações existentes** (decisão do dono: manter): estrelas e comentários
  continuam (conteúdo de terceiros, Marco Civil art. 19). Novo botão
  **"Denunciar avaliação"** (qualquer pessoa logada, com motivo); o Admin
  revisa na aba de avaliações e remove o que violar os Termos (auditado). Os
  números factuais somam às estrelas.

### 5.5 Jobs agendados

Funções SQL (ou Edge Function quando falam com o mundo externo), com o
`cron.schedule(...)` comentado no fim da migration, no padrão do projeto.
Todos **pulam reclamações `pausada_mp`** e só agem em aluguéis cuja versão de
contrato prevê a regra.

| Job | O que faz | Frequência |
|---|---|---|
| `confirmar_recebimentos_vencidos` | `aguardando_entrega` sem confirmação nem reclamação 48 h após início/entrega → `em_andamento` | a cada 15 min |
| `concluir_devolucoes_vencidas` | `aguardando_devolucao` sem confirmação nem reclamação há 48 h → `concluido` | a cada 15 min |
| `validar_devolucoes_reclamacao` | devolução registrada na reclamação sem contestação em 48 h passa a valer | a cada 15 min |
| `expirar_propostas` | proposta sem resposta após 72 h → `expirada`, reclamação → `sem_acordo` | a cada 15 min |
| `lembrar_prazos` | aviso 24 h antes de qualquer prazo do rito, de pagamento e das confirmações automáticas | a cada hora |
| `verificar_acordos_vencidos` (Edge) | consulta o MP (reconcile) e só então marca `acordo_descumprido` + restrição | a cada 30 min |
| `estornar_pagamentos_invalidos` (Edge) | estorno automático de `pagamento_apos_cancelamento` / `pagamento_duplicado` | a cada 30 min |
| `tsa_tentar_novamente` (Edge) | carimbo pendente de evidências | a cada hora |
| `apagar_arquivos_vencidos` (Edge) | apaga do Storage os arquivos fora do prazo e marca `arquivo_apagado_em` | 1x/dia |
| `apagar_registros_vencidos` | apaga linhas de contrato/evidência/reclamação/dossiê com mais de 5 anos e limpa `cpf_hash` de contas anonimizadas sem pendência | 1x/ano (ou mensal) |

## 6. Prazos (resumo)

| Regra | Prazo |
|---|---|
| Recebimento confirmado sozinho | 48 h após início/entrega |
| Locador reclamar após devolução informada | 48 h (depois conclui sozinho) |
| Locador abrir "não devolvido" sem devolução informada | 7 dias após a data de fim |
| Contestar devolução registrada na reclamação | 48 h |
| Responder proposta | 72 h por rodada, máx. 3 rodadas |
| Pagar indenização / refazer estorno / pagar por fora | 72 h |
| Desafio até o registro da prova (foto e vídeo) | 15 min |
| Guarda dos arquivos | 90 dias; 1 ano se sem acordo/descumprido |
| Guarda dos registros (linhas) | 5 anos |

## 7. Riscos e verificações obrigatórias (sandbox MP)

- **Primeiro a testar**: estorno parcial em pagamento com `marketplace_fee` —
  quanto sai da conta do locador e quanto da taxa do AlugApp volta. Define o
  teto do locatário (5.3).
- Prazo máximo de estorno do MP (aluguéis podem durar até 365 dias e o
  pagamento acontece antes do início) — coberto pelo "pagar por fora".
- Preferência com `marketplace_fee = 0` aceita no Checkout Pro com token do
  vendedor.
- Estorno parcial em pagamento sob mediação/chargeback falha — coberto por
  `pausada_mp`.
- Estorno automático de pagamento duplicado/após cancelamento com token do
  locador.
- `getUserMedia` no WebView do Capacitor 8 em aparelho real.
- Cabeçalho de IP confiável no PostgREST do Supabase.
- Cota de Storage do plano e disponibilidade da TSA gratuita.
- Revisão jurídica dos Termos, dos modelos de contrato (v1–v3) e da Política
  de Privacidade.

## 8. Deixado para quem implementar

Layout e textos de interface, divisão em componentes, nomes finais de
funções/colunas (mantendo o sentido), estrutura dos testes (Jest para lógica
de front e utilitários; roteiro de verificação manual para SQL e Edge
Functions), rascunho dos textos jurídicos, tabela e fluxo da denúncia de
avaliação.

## 9. Decisões do dono do produto

1. Objetivo: o AlugApp não ser responsabilizado por quebra de contrato entre
   as partes.
2. Sem caução; opção 1 (acordo entre as partes, contrato forte).
3. Vídeo gravado no app com prova de horário.
4. Filtro de vídeo: opção C (categoria sugere, locador decide, fica no
   contrato).
5. Assinatura: aceite dentro do app (opção A).
6. Reclamação para os dois lados.
7. Reputação só com fatos.
8. Abordagem A; quatro entregas.
9. Desistência antes da entrega com estorno total mantida; Admin sem poder de
   estorno.
10. Avaliações mantidas, com denúncia.
11. Taxa do AlugApp volta ao locatário quando o aluguel não aconteceu
    (mecanismo condicionado ao teste em sandbox).

## 10. Decisões tomadas pelo Claude (para conferência do dono)

1. "Avisar o locador sobre a caução" = aviso de que não há caução nem
   garantia (caixa obrigatória no anúncio + cláusula no contrato).
2. Contrato aceito sem CPF (nome + id AlugApp); CPF completo só no anexo
   gerado após o pagamento e no dossiê. *Alterado em 08/12/2026 (decisão do
   dono):* o anexo visível às partes e o dossiê têm o CPF mascarado
   (`***.456.789-**`); a cópia completa fica cifrada, só para o AlugApp, e
   só sai quando a lei exigir.
3. Exclusão pelo Admin anonimiza a conta sempre que houver contrato;
   `cpf_hash` fica enquanto houver dívida; registros guardados por 5 anos.
4. Pedido continua INSERT do cliente, com `hash_contrato_visto` e gatilho
   AFTER INSERT que cria o contrato (preserva todas as validações atuais).
5. Valores do anúncio congelados no contrato.
6. Versão do contrato por entrega decide as regras de cada aluguel.
7. Segunda exceção automática: pagamento sem aluguel válido volta.
8. Confirmação automática do recebimento e conclusão automática da devolução
   após 48 h, com reclamação possível dentro do prazo.
9. "Não devolvido" também a partir da devolução informada (contra o falso
   "Devolvi"); "não recebi" contra devolução registrada na reclamação.
10. Atraso como motivo próprio, combinável com dano; dias de atraso sempre no
    teto do locador.
11. "Recebi com problema" encerra o aluguel; não há "fica com o item com
    desconto".
12. Uma reclamação por lado (máx. duas por aluguel); 3 rodadas, a última só
    aceita/recusa; acrescentar dano reinicia na rodada 1.
13. Prova opcional em `nao_entregue`, `nao_devolvido` e `atraso`.
14. "Pagar por fora" com confirmação de quem recebe quando o app não consegue
    mover o dinheiro; quitação tardia sempre disponível.
15. Reclamação pausa durante disputa no Mercado Pago.
16. Restrição por dívida separada do banimento; anúncios do restrito não
    aceitam pedidos.
17. Fotos também só pela câmera do app; limite de 15 min para foto e vídeo;
    vídeo limitado por tamanho (10 MB).
18. Guarda de arquivos 90 dias / 1 ano.
19. Carimbo de tempo por TSA gratuita (RFC 3161), não ICP-Brasil.
20. Reputação: "aluguéis realizados" (passaram por `em_andamento`) e
    "acordos descumpridos"; selo "CPF informado".
