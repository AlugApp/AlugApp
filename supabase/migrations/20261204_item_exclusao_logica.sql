-- =============================================================================
-- Exclusão lógica de anúncios (item.excluido_em)
-- =============================================================================
-- Ao excluir um anúncio, Meus Anúncios apagava as conversas, as solicitações e
-- as fotos do item e depois o próprio item. O banco recusava a exclusão das
-- solicitações ("Erro ao remover histórico de aluguel"). Mesmo quando aceitava,
-- o histórico de aluguéis, os pagamentos e as avaliações do item se perdiam.
--
-- Agora excluir um anúncio só preenche item.excluido_em. O item continua no
-- banco, então o histórico, o chat, os pagamentos, as fotos e as avaliações
-- continuam ligados a ele. O app esconde os anúncios removidos da busca, de
-- Meus Anúncios e das contagens do anunciante.
--
-- Esta migration:
--   1. cria a coluna item.excluido_em (null = anúncio ativo);
--   2. cria trg_item_exclusao_logica (before update em item):
--      - recusa a remoção quando há solicitação pendente ou aluguel ativo,
--        com a mesma regra de trg_item_bloqueia_delete_ativo;
--      - grava a hora do servidor em excluido_em;
--      - mantém disponivel = false enquanto o anúncio estiver removido,
--        inclusive quando trg_atualiza_disponivel recalcula a disponibilidade;
--      - só administradores reativam um anúncio removido;
--   3. cria trg_solicitacao_00_item_removido (before insert em
--      solicitacao_aluguel), que recusa pedido novo para anúncio removido;
--   4. mostra a situação "Removido" em insights.v_fato_itens;
--   5. tira do locador a permissão de apagar solicitações e dos participantes a
--      de apagar mensagens do chat. Só a exclusão antiga usava essas permissões,
--      e o APK instalado ainda roda essa versão. Administradores continuam
--      podendo apagar (políticas *_delete_admin).
--
-- Pode rodar mais de uma vez. Desfazer: supabase/rollback/20261204_item_exclusao_logica_rollback.sql
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. Coluna
-- -----------------------------------------------------------------------------
alter table public.item add column if not exists excluido_em timestamptz;

comment on column public.item.excluido_em is
  'Quando o anunciante removeu o anúncio. Null = anúncio ativo. O item fica no banco para manter o histórico de aluguéis.';

-- -----------------------------------------------------------------------------
-- 2. Regras da remoção
-- -----------------------------------------------------------------------------
-- Sem security definer: current_user precisa ser o papel de quem chamou
-- (anon/authenticated), como em fn_item_bloqueia_delete_ativo.
create or replace function public.fn_item_exclusao_logica()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_usuario_app boolean := current_user in ('anon', 'authenticated') and not public.is_admin();
begin
  -- Remoção
  if old.excluido_em is null and new.excluido_em is not null then
    if v_usuario_app and exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = old.iditem
        and s.eh_moderacao = false
        and s.status in ('pendente', 'aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    ) then
      raise exception 'Não é possível excluir um anúncio com solicitações ou aluguéis ativos'
        using errcode = '42501';
    end if;
    new.excluido_em := now();
  end if;

  -- Reativação
  if old.excluido_em is not null and new.excluido_em is null then
    if v_usuario_app then
      raise exception 'Somente administradores podem reativar um anúncio removido'
        using errcode = '42501';
    end if;
    new.disponivel := not exists (
      select 1 from public.solicitacao_aluguel s
      where s.iditem = new.iditem
        and s.eh_moderacao = false
        and s.status in ('aguardando_pagamento', 'aprovado', 'aguardando_entrega', 'em_andamento', 'aguardando_devolucao')
    );
  end if;

  if new.excluido_em is not null then
    new.disponivel := false;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_item_exclusao_logica on public.item;
create trigger trg_item_exclusao_logica
  before update on public.item
  for each row execute function public.fn_item_exclusao_logica();

-- -----------------------------------------------------------------------------
-- 3. Pedido novo para anúncio removido
-- -----------------------------------------------------------------------------
-- O "00" no nome faz este trigger rodar antes de trg_solicitacao_validar_insert
-- (o Postgres executa os triggers do mesmo evento em ordem alfabética). Assim o
-- locatário vê "anúncio removido" e não "item indisponível".
create or replace function public.fn_solicitacao_item_removido()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(new.eh_moderacao, false) = false
     and new.iditem is not null
     and exists (
       select 1 from public.item i
       where i.iditem = new.iditem and i.excluido_em is not null
     ) then
    raise exception 'Este anúncio foi removido pelo anunciante' using errcode = '22023';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_solicitacao_00_item_removido on public.solicitacao_aluguel;
create trigger trg_solicitacao_00_item_removido
  before insert on public.solicitacao_aluguel
  for each row execute function public.fn_solicitacao_item_removido();

-- -----------------------------------------------------------------------------
-- 4. insights.v_fato_itens: situação "Removido"
-- (mesmas colunas e ordem de 20261201_status_aguardando_devolucao.sql)
-- -----------------------------------------------------------------------------
create or replace view insights.v_fato_itens as
with pedidos as (
  select iditem,
         count(*)                                                       as solicitacoes,
         count(*) filter (where status in
           ('aprovado','aguardando_entrega','em_andamento','aguardando_devolucao','concluido')) as aceitas,
         coalesce(sum(valor_total_previsto) filter (where status = 'concluido'), 0) as receita
  from public.solicitacao_aluguel
  where coalesce(eh_moderacao, false) = false
  group by iditem
), pof as (
  select categoria, sum(despesa_mensal) as gasto_mensal_familia
  from insights.ref_pof_categoria group by categoria
)
select
  i.iditem                                                       as item_id,
  i.nome                                                         as item,
  coalesce(c.nome_categoria, 'Sem categoria')                    as categoria,
  coalesce(i.estado, 'Não informado')                            as conservacao,
  i.created_at::date                                             as data_anuncio,
  date_trunc('month', i.created_at)::date                        as mes,
  case
    when i.excluido_em is not null then 'Removido'
    when i.disponivel then 'Disponível'
    else 'Alugado agora'
  end                                                            as situacao,
  i.valor_aluguel_diario                                         as diaria,
  i.valor_aluguel_semana                                         as semanal,
  i.valor_aluguel_mensal                                         as mensal,
  coalesce(i.desconto_percentual, 0)                             as desconto_pct,
  1                                                              as itens,
  coalesce(p.solicitacoes, 0)                                    as solicitacoes,
  coalesce(p.aceitas, 0)                                         as aceitas,
  coalesce(p.receita, 0)                                         as receita,
  coalesce(pr.uf, 'Não informado')                               as uf,
  coalesce(pr.grande_regiao, 'Não informado')                    as grande_regiao,
  pof.gasto_mensal_familia,
  round(pof.gasto_mensal_familia / nullif(i.valor_aluguel_diario, 0), 1) as diarias_equivalentes,
  ipca.alta_desde_2020_pct                                       as alta_preco_compra_2020_pct,
  ipca.variacao_12m_pct                                          as alta_preco_compra_12m_pct
from public.item i
left join public.categoria c          on c.idcategoria = i.idcategoria
left join pedidos p                   on p.iditem = i.iditem
left join insights.v_perfil_usuario pr on pr.auth_id = i.idlocador
left join pof                         on pof.categoria = c.nome_categoria
left join insights.ref_ipca_categoria ipca on ipca.categoria = c.nome_categoria;

-- -----------------------------------------------------------------------------
-- 5. Histórico protegido contra exclusão pelo app
-- (políticas criadas em 20261112_rls_seguranca.sql)
-- -----------------------------------------------------------------------------
drop policy if exists solicitacao_delete_locador on public.solicitacao_aluguel;
drop policy if exists mensagem_delete_participante on public.mensagem;

commit;
