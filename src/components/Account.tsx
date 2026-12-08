import { signInGoogle, signOutGoogle, useCloud } from '../lib/cloud';

const G = () => <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="#fff" d="M21.6 12.2c0-.7-.1-1.3-.2-1.9H12v3.6h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.300 3-7.200Z" opacity=".95" /><path fill="#fff" d="M12 22c2.700 0 5-.9 6.600-2.400l-3.200-2.500c-.9.600-2 1-3.400 1-2.600 0-4.800-1.800-5.600-4.100H3.100v2.600A10 10 0 0 0 12 22Z" opacity=".8" /><path fill="#fff" d="M6.400 14c-.2-.6-.3-1.300-.3-2s.1-1.400.3-2V7.400H3.100a10 10 0 0 0 0 9.200L6.400 14Z" opacity=".65" /><path fill="#fff" d="M12 5.900c1.500 0 2.800.5 3.800 1.500l2.900-2.900A10 10 0 0 0 3.100 7.400L6.400 10c.8-2.300 3-4.100 5.600-4.100Z" opacity=".5" /></svg>;

/** Entrar com Google / conta conectada, com o estado da sincronização. */
export default function Account({ compact = false }: { compact?: boolean }) {
  const c = useCloud();
  if (!c.enabled) {
    return compact ? null : <div className="acct off"><b>Login com Google ainda não configurado.</b> Por enquanto, favoritos e lutas assistidas ficam só neste aparelho.</div>;
  }
  if (!c.ready) return compact ? null : <div className="acct">Verificando login…</div>;
  if (!c.user) {
    return (
      <div className={`acct ${compact ? 'compact' : ''}`}>
        {!compact && <span>Entre para guardar favoritos e lutas assistidas na sua conta e ver tudo em qualquer aparelho.</span>}
        <button type="button" className="btn btn-primary btn-sm" onClick={() => void signInGoogle()}><G /> Entrar com Google</button>
        {c.error && <span className="acct-err">{c.error}</span>}
      </div>
    );
  }
  const label = c.sync === 'saving' ? 'Salvando…' : c.sync === 'error' ? 'Erro ao sincronizar' : 'Sincronizado';
  return (
    <div className={`acct in ${compact ? 'compact' : ''}`}>
      {c.user.photo && <img src={c.user.photo} alt="" width={32} height={32} referrerPolicy="no-referrer" />}
      <span className="who"><b>{c.user.name}</b><small>{c.user.email}</small></span>
      <span className={`sync ${c.sync}`} title={c.error ?? ''}>● {label}</span>
      <button type="button" className="btn btn-outline btn-sm" onClick={() => void signOutGoogle()}>Sair</button>
    </div>
  );
}
