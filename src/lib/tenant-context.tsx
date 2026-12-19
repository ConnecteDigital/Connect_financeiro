'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'

export interface BusinessHours {
  weekday_start?: string | null
  weekday_end?: string | null
  saturday_start?: string | null
  saturday_end?: string | null
}

export interface Tenant {
  id: string
  slug: string
  name: string
  logo_url: string | null
  primary_color: string
  call_origins: string[]
  enable_commissions: boolean
  cnpj: string | null
  phone: string | null
  address: string | null
  origin_branding: Record<string, { color?: string; logo_url?: string }> | null
  call_form_config: {
    simplified?: boolean; millenium_custom_os?: boolean; vertical?: string; rodrigues_custom?: boolean
    business_hours?: BusinessHours
    fuel_logs?: boolean                                  // técnico lança abastecimento (Eletromark)
    daily_tech_fee?: { amount: number; label?: string }  // taxa por dia trabalhado (Eletromark: Google Ads)
    call_fees?: { company_amount?: number; tecnico_amount?: number; label?: string }  // por chamado agendado (Eletromark: R$ 200 empresa / R$ 25 técnico) — lançado pelo banco (v42)
    owner_name?: string  // nome do dono nos avisos do técnico (ex.: "Marcos")
    commission_settlement?: 'dia' | 'semana'  // acerto da comissão (Eletromark: todo dia)
    queue_unlock_minutes_before?: number  // fila do técnico: o próximo chamado só libera X min antes do horário (Eletromark: 60)
    reason_sem_defeito?: boolean  // técnico tem o motivo "Não tinha defeito" ao encerrar (Eletromark)
    return_parts_share?: boolean  // retorno: peça sai da base da comissão (técnico paga a % dela) — banco (v48)
    holidays?: string[]  // feriados da empresa além dos nacionais ("dd/mm" todo ano ou "aaaa-mm-dd") — comissão de domingo/feriado (v48)
    tecnico_stock_readonly?: boolean  // técnico só vê o estoque, não cadastra/edita/apaga (Eletromark)
    visit_fee_payment_method?: boolean  // técnico informa como a taxa de visita foi paga (Rodrigues)
    vitrine?: boolean  // conta Loja: link público da vitrine (Rodrigues Loja)
    strict_finish?: boolean  // técnico só conclui com tudo preenchido + foto do termo (Eletromark)
    warranty_gallery?: boolean  // menu "Termos de garantia" do gestor (Eletromark)
    visit_fee_options?: number[]  // botões fixos do valor da visita (Eletromark: 50, 80, 100, 120, 150)
    call_channels?: { value: string; label: string }[]  // canais do chamado no lugar dos padrão (Eletromark)
    simple_status?: boolean  // agendamento só com "Agendado" e "Agendado / orçamento aprovado" (Eletromark)
    appliance_service_groups?: Record<string, string>  // aparelho → grupo de serviços (service_types.category)
    uber_reimburse?: boolean  // Uber da OS é pago pelo técnico e volta pra ele no acerto (Eletromark) — banco (v45)
    visit_fee_commission?: boolean  // técnico ganha comissão sobre a taxa de visita (Eletromark) — lançado pelo banco (v44)
    /** Rodrigues: técnico troca o próprio nome e e-mail em Ajustes */
    account_self_edit?: boolean
    /** Rodrigues: registro de compras de peças (nota e garantia do fornecedor) — migration_v60 */
    part_purchases?: boolean
    appliance_types?: string[]                           // aparelhos do chamado (padrão = lista completa)
    multi_appliance?: boolean                            // agendamento com mais de um aparelho no mesmo local (migration_v63)
    quote_on_refusal?: boolean                           // "Não aprovado": técnico digita o orçamento (sai na nota)
  } | null
}

interface TenantContextValue {
  tenant: Tenant | null
  loading: boolean
  updateTenant: (patch: Partial<Tenant>) => void
  profileRole: string | null
  isTecnico: boolean
  /** Nome de quem está logado (profiles.name) */
  profileName: string | null
}

export const TenantContext = createContext<TenantContextValue>({
  tenant: null,
  loading: true,
  updateTenant: () => {},
  profileRole: null,
  isTecnico: false,
  profileName: null,
})

export function TenantProvider({ children }: { children: React.ReactNode }) {
  const [tenant, setTenant] = useState<Tenant | null>(null)
  const [loading, setLoading] = useState(true)
  const [profileRole, setProfileRole] = useState<string | null>(null)
  const [profileName, setProfileName] = useState<string | null>(null)

  useEffect(() => {
    const supabase = createClient()
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (!user) { setLoading(false); return }
      supabase
        .from('profiles')
        .select('tenant_id, role, name')
        .eq('id', user.id)
        .single()
        .then(({ data: profile }) => {
          if (!profile?.tenant_id) { setLoading(false); return }
          setProfileRole(profile.role ?? null)
          setProfileName(profile.name ?? null)
          supabase
            .from('tenants')
            .select('id, slug, name, logo_url, primary_color, call_origins, enable_commissions, cnpj, phone, address, origin_branding, call_form_config')
            .eq('id', profile.tenant_id)
            .single()
            .then(({ data }) => {
              setTenant(data)
              setLoading(false)
            })
        })
    })
  }, [])

  function updateTenant(patch: Partial<Tenant>) {
    setTenant(prev => prev ? { ...prev, ...patch } : prev)
  }

  return (
    <TenantContext.Provider value={{ tenant, loading, updateTenant, profileRole, isTecnico: profileRole === 'tecnico', profileName }}>
      {children}
    </TenantContext.Provider>
  )
}

export function useTenant() {
  return useContext(TenantContext)
}
