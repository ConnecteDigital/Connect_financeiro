-- Migration v55 — Eletromark: canais de parceria no chamado
--   🤝 Parceria Henrique, 🤝 Parceria Rodrigues, 🤝 Parceria Paulo
-- (entram depois dos 4 que já existem). Pode rodar de novo.

update tenants t
set call_form_config = jsonb_set(
  coalesce(t.call_form_config, '{}'::jsonb), '{call_channels}',
  coalesce(t.call_form_config -> 'call_channels', '[]'::jsonb) || coalesce((
    select jsonb_agg(n.ch order by n.ord)
    from (values
      (1, jsonb_build_object('value', 'parceria_henrique',  'label', '🤝 Parceria Henrique')),
      (2, jsonb_build_object('value', 'parceria_rodrigues', 'label', '🤝 Parceria Rodrigues')),
      (3, jsonb_build_object('value', 'parceria_paulo',     'label', '🤝 Parceria Paulo'))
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
