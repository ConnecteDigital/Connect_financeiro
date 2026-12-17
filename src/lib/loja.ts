// Modo "loja" (Rodrigues – Loja): conta só pra controlar estoque de
// equipamentos/peças, vendas e gastos. Ligado por call_form_config.loja_mode.
export function isLojaMode(tenant: { call_form_config?: any } | null | undefined): boolean {
  return tenant?.call_form_config?.loja_mode === true
}

export const LOJA_CATEGORIES = ['Compra de mercadoria', 'Peças', 'Aluguel', 'Energia', 'Água', 'Internet', 'Funcionários', 'Transporte', 'Marketing', 'Impostos', 'Manutenção', 'Taxa Maquininha', 'Repasse de revenda', 'Outros']

export const LOJA_ALLOWED_PREFIXES = ['/dashboard/pedidos', '/dashboard/orcamentos', '/dashboard/estoque', '/dashboard/compras', '/dashboard/financeiro', '/dashboard/configuracoes']

// Orçamento no modelo da Rodrigues (cabeçalho, campos de aparelho, PDF):
// a conta principal (rodrigues_custom) e a conta Loja
export function quoteRodriguesStyle(tenant: { call_form_config?: any } | null | undefined): boolean {
  return tenant?.call_form_config?.rodrigues_custom === true || isLojaMode(tenant)
}
