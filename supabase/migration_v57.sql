-- Migration v57 — Eletromark: mais canais no chamado
--   🤝 Indicação, 👤 Clientes Marcos Paulo
-- Já inclui os de parceria da v55 (Henrique, Rodrigues, Paulo), caso ela não
-- tenha rodado. Não duplica nada. Pode rodar de novo.

update tenants t
set call_form_config = jsonb_set(
  coalesce(t.call_form_config, '{}'::jsonb), '{call_channels}',
  coalesce(t.call_form_config -> 'call_channels', '[]'::jsonb) || coalesce((
    select jsonb_agg(n.ch order by n.ord)
    from (values
      (1, jsonb_build_object('value', 'parceria_henrique',     'label', '🤝 Parceria Henrique')),
      (2, jsonb_build_object('value', 'parceria_rodrigues',    'label', '🤝 Parceria Rodrigues')),
      (3, jsonb_build_object('value', 'parceria_paulo',        'label', '🤝 Parceria Paulo')),
      (4, jsonb_build_object('value', 'indicacao',             'label', '🤝 Indicação')),
      (5, jsonb_build_object('value', 'clientes_marcos_paulo', 'label', '👤 Clientes Marcos Paulo'))
    ) as n(ord, ch)
    where not exists (
      select 1 from jsonb_array_elements(coalesce(t.call_form_config -> 'call_channels', '[]'::jsonb)) c
      where c ->> 'value' = n.ch ->> 'value'
    )
  ), '[]'::jsonb)
)
where t.slug = 'eletromark-refrigeracoes';

-- Conferir
select c ->> 'label' as canal
from tenants t, jsonb_array_elements(t.call_form_config -> 'call_channels') c
where t.slug = 'eletromark-refrigeracoes';
