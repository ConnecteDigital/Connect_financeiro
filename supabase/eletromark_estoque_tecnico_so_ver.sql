-- Eletromark: o técnico só VÊ o estoque dele (sem cadastrar, editar ou apagar).
-- A baixa da peça ao fechar o serviço continua funcionando normalmente.
update tenants
set call_form_config = coalesce(call_form_config, '{}'::jsonb) || jsonb_build_object('tecnico_stock_readonly', true)
where slug = 'eletromark-refrigeracoes';

select name, call_form_config ->> 'tecnico_stock_readonly' as tecnico_so_visualiza
from tenants where slug = 'eletromark-refrigeracoes';
