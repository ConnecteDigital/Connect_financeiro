'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { KeyRound, LogOut, UserRound, Pencil, Mail, Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useTenant } from '@/lib/tenant-context'

const fieldCls = 'w-full px-3 py-2.5 rounded-xl text-sm border border-zinc-200 bg-white text-zinc-900 focus:outline-none focus:ring-2 focus:ring-[var(--primary)]'

// Acesso da conta: quem está logado, trocar a senha e sair. Usado na
// tela "Minha conta" do técnico e nas Configurações do gestor (Rodrigues).
// `editable`: o gestor também troca o nome e o e-mail de login
// (funções set_my_name / change_my_email da migration_v53).
export default function AccountAccessCard({ editable = false }: { editable?: boolean }) {
  const { profileName } = useTenant()
  const [email, setEmail] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [name, setName] = useState<string | null>(null)
  const [editing, setEditing] = useState<'' | 'nome' | 'email'>('')
  const [newName, setNewName] = useState('')
  const [newEmail, setNewEmail] = useState('')
  const [newEmail2, setNewEmail2] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  function open(what: 'nome' | 'email') {
    setMsg(null)
    setEditing(editing === what ? '' : what)
    setNewName(name ?? profileName ?? '')
    setNewEmail(''); setNewEmail2(''); setPassword('')
  }

  const friendly = (e: any) => {
    const m = String(e?.message ?? '')
    if (/set_my_name|change_my_email|function|schema cache/i.test(m)) return 'Falta atualizar o sistema (migration_v53). Avise o suporte.'
    return m || 'Não foi possível salvar. Tente de novo.'
  }

  async function saveName() {
    if (!newName.trim()) { setMsg({ ok: false, text: 'Digite o nome.' }); return }
    setBusy(true); setMsg(null)
    const { error } = await createClient().rpc('set_my_name', { p_name: newName.trim() })
    setBusy(false)
    if (error) { console.error(error); setMsg({ ok: false, text: friendly(error) }); return }
    setName(newName.trim()); setEditing('')
    setMsg({ ok: true, text: 'Nome atualizado.' })
  }

  async function saveEmail() {
    const e1 = newEmail.trim().toLowerCase()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e1)) { setMsg({ ok: false, text: 'Digite um e-mail válido.' }); return }
    if (e1 !== newEmail2.trim().toLowerCase()) { setMsg({ ok: false, text: 'Os dois e-mails não são iguais.' }); return }
    if (!password) { setMsg({ ok: false, text: 'Digite a sua senha atual.' }); return }
    setBusy(true); setMsg(null)
    const sb = createClient()
    const { data, error } = await sb.rpc('change_my_email', { p_new_email: e1, p_password: password })
    if (error) { setBusy(false); console.error(error); setMsg({ ok: false, text: friendly(error) }); return }
    await sb.auth.refreshSession().catch(() => null)
    setBusy(false)
    setEmail(String(data ?? e1)); setEditing('')
    setMsg({ ok: true, text: `E-mail trocado. A partir de agora entre com ${data ?? e1} e a mesma senha.` })
  }

  useEffect(() => {
    createClient().auth.getUser().then(({ data }) => setEmail(data.user?.email ?? ''))
  }, [])

  async function logout() {
    if (!confirm('Sair da conta neste aparelho?')) return
    setLeaving(true)
    await createClient().auth.signOut()
    window.location.href = '/'
  }

  return (
    <div className="bg-white rounded-2xl border border-zinc-100 shadow-sm p-5 space-y-4">
      <div className="flex items-center gap-3">
        <div className="w-11 h-11 rounded-full flex items-center justify-center flex-shrink-0" style={{ background: 'rgba(var(--primary-rgb),0.1)' }}>
          <UserRound className="w-5 h-5" style={{ color: 'var(--primary)' }} />
        </div>
        <div className="min-w-0">
          <p className="text-base font-bold text-zinc-900 truncate">{name ?? profileName ?? 'Minha conta'}</p>
          {email && <p className="text-sm text-zinc-500 truncate">{email}</p>}
        </div>
      </div>
      {msg && (
        <p className={`text-sm rounded-xl px-3 py-2 ${msg.ok ? 'bg-emerald-50 text-emerald-700 border border-emerald-100' : 'bg-red-50 text-red-700 border border-red-100'}`}>{msg.text}</p>
      )}
      <div className="space-y-2">
        {editable && (
          <>
            <button type="button" onClick={() => open('nome')}
              className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-sm font-semibold text-zinc-700 bg-zinc-50 border border-zinc-100 active:scale-[0.99] transition">
              <Pencil className="w-5 h-5 text-zinc-500" />
              Trocar nome
            </button>
            {editing === 'nome' && (
              <div className="rounded-xl border border-zinc-100 p-3 space-y-2">
                <input value={newName} onChange={e => setNewName(e.target.value)} placeholder="Seu nome" aria-label="Novo nome" className={fieldCls} />
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditing('')} className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-600">Cancelar</button>
                  <button type="button" onClick={saveName} disabled={busy} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-2" style={{ background: 'var(--primary)' }}>
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />} Salvar
                  </button>
                </div>
              </div>
            )}
            <button type="button" onClick={() => open('email')}
              className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-sm font-semibold text-zinc-700 bg-zinc-50 border border-zinc-100 active:scale-[0.99] transition">
              <Mail className="w-5 h-5 text-zinc-500" />
              Trocar e-mail
            </button>
            {editing === 'email' && (
              <div className="rounded-xl border border-zinc-100 p-3 space-y-2">
                <p className="text-xs text-zinc-500">É o e-mail que você usa pra entrar no app. A senha continua a mesma.</p>
                <input type="email" inputMode="email" autoCapitalize="none" autoComplete="off" value={newEmail} onChange={e => setNewEmail(e.target.value)} placeholder="Novo e-mail" aria-label="Novo e-mail" className={fieldCls} />
                <input type="email" inputMode="email" autoCapitalize="none" autoComplete="off" value={newEmail2} onChange={e => setNewEmail2(e.target.value)} placeholder="Repita o novo e-mail" aria-label="Repita o novo e-mail" className={fieldCls} />
                <input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Sua senha atual" aria-label="Senha atual" className={fieldCls} />
                <div className="flex gap-2">
                  <button type="button" onClick={() => setEditing('')} className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-zinc-100 text-zinc-600">Cancelar</button>
                  <button type="button" onClick={saveEmail} disabled={busy} className="flex-1 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-60 flex items-center justify-center gap-2" style={{ background: 'var(--primary)' }}>
                    {busy && <Loader2 className="w-4 h-4 animate-spin" />} Trocar e-mail
                  </button>
                </div>
              </div>
            )}
          </>
        )}
        <Link href="/redefinir-senha"
          className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-sm font-semibold text-zinc-700 bg-zinc-50 border border-zinc-100 active:scale-[0.99] transition">
          <KeyRound className="w-5 h-5 text-zinc-500" />
          Trocar senha
        </Link>
        <button type="button" onClick={logout} disabled={leaving}
          className="flex items-center gap-3 w-full px-4 py-3 rounded-xl text-sm font-semibold text-red-600 bg-red-50 border border-red-100 active:scale-[0.99] transition disabled:opacity-60">
          <LogOut className="w-5 h-5" />
          {leaving ? 'Saindo...' : 'Sair da conta'}
        </button>
      </div>
    </div>
  )
}
