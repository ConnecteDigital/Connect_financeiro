-- Desmarca os pinos confirmados com o mapa gratuito (OpenStreetMap), antes
-- da troca pro Google. Não apaga nada: o ponto fica guardado, só deixa de
-- valer como "local exato". Aí o app usa o ponto da casa achado pelo Google
-- (ou alguém marca de novo no mapa). Só na Rodrigues Refrigeração.

select count(*) as pinos_antes
from calls c join tenants t on t.id = c.tenant_id
where t.slug = 'rodrigues-refrigeracao' and c.call_geo_confirmed;

update calls c set call_geo_confirmed = false
from tenants t
where t.id = c.tenant_id and t.slug = 'rodrigues-refrigeracao' and c.call_geo_confirmed;

select 'pinos desmarcados' as resultado,
  (select count(*) from calls c join tenants t on t.id = c.tenant_id
    where t.slug = 'rodrigues-refrigeracao' and c.call_geo_confirmed) as pinos_confirmados_agora;
