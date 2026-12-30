import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, token, type ChurchConfig, type ConfigView } from './api';
import type { AppInfo } from '../../server/src/types';
import { sanitizeConfig } from '../../server/src/configSchema';
import { CloseIcon } from './Icons';

type AppInfoHook = { info: AppInfo | null; reload: () => void };

type Gate = 'loading' | 'setup' | 'login' | 'ready';

export function Settings({ onClose, onSaved, appInfo }: { onClose: () => void; onSaved: () => void; appInfo: AppInfoHook }) {
  const [gate, setGate] = useState<Gate>('loading');
  const [error, setError] = useState('');
  // Slides in from the right, and back out the same way before it's removed.
  const [open, setOpen] = useState(false);
  const closing = useRef(false);
  useEffect(() => { const f = requestAnimationFrame(() => setOpen(true)); return () => cancelAnimationFrame(f); }, []);
  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setOpen(false);
    setTimeout(onClose, 220);
  }, [onClose]);

  useEffect(() => {
    api<{ passwordSet: boolean; authenticated: boolean }>('GET', '/api/admin/status')
      .then((s) => setGate(!s.passwordSet ? 'setup' : s.authenticated ? 'ready' : 'login'))
      .catch((e) => setError(String(e.message)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [close]);

  return (
    <div className={`overlay${open ? ' open' : ''}`} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="panel" role="dialog" aria-label="Settings">
        <header className="panel-head">
          <h2>Settings</h2>
          <button className="icon close" onClick={close} aria-label="Close"><CloseIcon /></button>
        </header>
        {error && <p className="error">{error}</p>}
        {gate === 'setup' && <PasswordForm mode="setup" onDone={() => setGate('ready')} />}
        {gate === 'login' && <PasswordForm mode="login" onDone={() => setGate('ready')} />}
        {gate === 'ready' && <Editor onSaved={onSaved} appInfo={appInfo} onSignedOut={() => { token.clear(); setGate('login'); }} />}
      </div>
    </div>
  );
}

function PasswordForm({ mode, onDone }: { mode: 'setup' | 'login'; onDone: () => void }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'setup' && pw !== pw2) return setError("Passwords don't match");
    setBusy(true); setError('');
    try {
      const { token: t } = await api<{ token: string }>('POST', `/api/admin/${mode}`, { password: pw });
      token.set(t);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="auth" onSubmit={submit}>
      {mode === 'setup' ? (
        <p>Create an admin password. Anyone on your network can view the dashboard, but only people with this password can change settings.</p>
      ) : (
        <p>Enter the admin password to change settings.</p>
      )}
      <label>Password<input type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === 'setup' ? 'new-password' : 'current-password'} /></label>
      {mode === 'setup' && <label>Confirm password<input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>}
      {error && <p className="error">{error}</p>}
      <button className="primary" disabled={busy || !pw}>{mode === 'setup' ? 'Create password' : 'Sign in'}</button>
    </form>
  );
}

const Section = ({ title, children, hint }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="section" aria-label={title}>
    <h3>{title}</h3>
    {hint && <p className="hint">{hint}</p>}
    <div className="group">{children}</div>
  </section>
);

function Editor({ onSaved, onSignedOut, appInfo }: { onSaved: () => void; onSignedOut: () => void; appInfo: AppInfoHook }) {
  const [view, setView] = useState<ConfigView | null>(null);
  const [cfg, setCfg] = useState<ChurchConfig | null>(null);
  const [pco, setPco] = useState({ appId: '', secret: '' });
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const handle = (err: unknown) => {
    if ((err as { status?: number }).status === 401) return onSignedOut();
    setError((err as Error).message);
  };
  const apply = (v: ConfigView) => { setView(v); setCfg(v.config); };
  /** Logo changes save immediately; keep the user's other unsaved edits. */
  const applyLogo = (v: ConfigView) => { setView(v); setCfg((c) => (c ? { ...c, church: { ...c.church, logo: v.config.church.logo } } : v.config)); };

  useEffect(() => { api<ConfigView>('GET', '/api/config').then(apply).catch(handle); }, []);
  if (!cfg || !view) return <p className="muted">{error || 'Loading…'}</p>;

  const set = <K extends keyof ChurchConfig>(k: K, v: Partial<ChurchConfig[K]>) => setCfg({ ...cfg, [k]: { ...(cfg[k] as object), ...v } });

  const save = async (extra?: { pco?: { appId: string; secret: string } | null }) => {
    setBusy(true); setError(''); setStatus('');
    try {
      apply(await api<ConfigView>('PUT', '/api/config', { config: cfg, ...extra }));
      setPco({ appId: '', secret: '' });
      setStatus('Saved');
      onSaved();
    } catch (err) { handle(err); } finally { setBusy(false); }
  };

  const uploadLogo = async (file: File) => {
    setBusy(true); setError('');
    try { applyLogo(await api<ConfigView>('POST', '/api/branding/logo', file, file.type)); onSaved(); }
    catch (err) { handle(err); } finally { setBusy(false); }
  };
  const removeLogo = async () => {
    try { applyLogo(await api<ConfigView>('DELETE', '/api/branding/logo')); onSaved(); } catch (err) { handle(err); }
  };

  const exportConfig = () => {
    const blob = new Blob([JSON.stringify(cfg, null, 2) + '\n'], { type: 'application/json' });
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: 'church.config.json' });
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importConfig = async (file: File) => {
    try {
      // Checked and completed like a save would: a file from an older version gets defaults for
      // anything newer, and anything invalid is dropped, so the form always works.
      const imported = sanitizeConfig(JSON.parse(await file.text()));
      setCfg({ ...imported, church: { ...imported.church, logo: cfg.church.logo } });
      setStatus('Imported — review, then Save');
    } catch { setError("That file isn't valid JSON"); }
  };

  const channels = cfg.mixer.channels;
  const mics = cfg.mics;

  return (
    <form className="editor" onSubmit={(e) => { e.preventDefault(); save(pco.appId && pco.secret ? { pco } : undefined); }}>
      <Section title="Church">
        <div className="row">
          <label>Name<input value={cfg.church.name} onChange={(e) => set('church', { name: e.target.value })} /></label>
          <label>Subtitle<input value={cfg.church.shortName} onChange={(e) => set('church', { shortName: e.target.value })} placeholder="Production" /></label>
          <label className="narrow">Accent<input type="color" value={cfg.church.accentColor} onChange={(e) => set('church', { accentColor: e.target.value })} /></label>
        </div>
        <div className="row logo-row">
          {view.logoUrl ? <img src={view.logoUrl} alt="Logo" /> : <span className="muted">No logo</span>}
          <button type="button" onClick={() => fileRef.current?.click()} disabled={busy}>Upload logo</button>
          {view.logoUrl && <button type="button" onClick={removeLogo}>Remove</button>}
          <input ref={fileRef} type="file" hidden accept="image/png,image/jpeg,image/svg+xml,image/webp" onChange={(e) => e.target.files?.[0] && uploadLogo(e.target.files[0])} />
        </div>
      </Section>

      <Section title="TV layout" hint="On TVs (the Display app, or the TV layout button), a card with more than fits shows one page at a time.">
        <label>Page change
          <select value={cfg.church.tvPageChange} onChange={(e) => set('church', { tvPageChange: e.target.value as 'roll' | 'glide' | 'fade' })}>
            <option value="roll">Slow roll, like credits (recommended)</option>
            <option value="glide">Glide a page at a time</option>
            <option value="fade">Fade a page at a time</option>
          </select>
        </label>
      </Section>

      <Section title="Planning Center" hint="Create a Personal Access Token at api.planningcenteronline.com/oauth/applications. It's stored on the server and never shown again.">
        <p className={view.secrets.pcoConfigured ? 'ok-text' : 'muted'}>
          {view.secrets.pcoSource === 'env' ? '✓ Connected (set by the server’s .env file)' : view.secrets.pcoConfigured ? '✓ Token saved' : 'Not connected'}
        </p>
        {view.secrets.pcoSource !== 'env' && (
          <div className="row">
            <label>Application ID<input value={pco.appId} onChange={(e) => setPco({ ...pco, appId: e.target.value })} autoComplete="off" placeholder={view.secrets.pcoConfigured ? 'Leave blank to keep' : ''} /></label>
            <label>Secret<input type="password" value={pco.secret} onChange={(e) => setPco({ ...pco, secret: e.target.value })} autoComplete="new-password" placeholder={view.secrets.pcoConfigured ? 'Leave blank to keep' : ''} /></label>
            {view.secrets.pcoSource === 'settings' && <button type="button" className="danger" onClick={() => save({ pco: null })}>Disconnect</button>}
          </div>
        )}
        <label>Service type ID for “Next service” <span className="muted">(optional — blank uses every service type; the plan menu always lists them all)</span>
          <input value={cfg.planningCenter.serviceTypeId} inputMode="numeric" onChange={(e) => set('planningCenter', { serviceTypeId: e.target.value })} />
        </label>
      </Section>

      <Section title="ProPresenter" hint="In ProPresenter: Settings → Network → Enable Network.">
        <div className="row">
          <label>IP address<input value={cfg.propresenter.host} onChange={(e) => set('propresenter', { host: e.target.value })} placeholder="192.168.1.50" /></label>
          <label className="narrow">Port<input type="number" value={cfg.propresenter.port} onChange={(e) => set('propresenter', { port: Number(e.target.value) })} /></label>
        </div>
      </Section>

      <Section title="Mixer">
        <div className="row">
          <label>Console
            <select value={cfg.mixer.type} onChange={(e) => set('mixer', { type: e.target.value as ChurchConfig['mixer']['type'] })}>
              <option value="none">None</option>
              <option value="sq">Allen &amp; Heath SQ-5 / SQ-6 / SQ-7</option>
              <option value="x32">Behringer X32 / Midas M32</option>
            </select>
          </label>
          {cfg.mixer.type !== 'none' && <>
            <label>IP address<input value={cfg.mixer.host} onChange={(e) => set('mixer', { host: e.target.value })} placeholder="192.168.1.60" /></label>
            <label className="narrow">Port<input type="number" value={cfg.mixer.port ?? ''} placeholder={cfg.mixer.type === 'sq' ? '51325' : '10023'} onChange={(e) => set('mixer', { port: e.target.value ? Number(e.target.value) : null })} /></label>
            {cfg.mixer.type === 'sq' && <label className="narrow">MIDI ch<input type="number" min={1} max={16} value={cfg.mixer.midiChannel} onChange={(e) => set('mixer', { midiChannel: Number(e.target.value) })} /></label>}
          </>}
        </div>
        {cfg.mixer.type !== 'none' && <>
          <p className="hint">{cfg.mixer.type === 'sq'
            ? 'SQ consoles don’t share channel names over the network, so name each channel you want to see.'
            : 'Leave a name blank to use the name from the console.'}</p>
          <table className="edit-table numbered" hidden={!channels.length}>
            <thead><tr><th>Input</th><th>Name</th><th /></tr></thead>
            <tbody>
              {channels.map((ch, i) => (
                <tr key={i}>
                  <td><input type="number" min={1} value={ch.channel} onChange={(e) => set('mixer', { channels: channels.map((c, j) => (j === i ? { ...c, channel: Number(e.target.value) } : c)) })} /></td>
                  <td><input value={ch.name} onChange={(e) => set('mixer', { channels: channels.map((c, j) => (j === i ? { ...c, name: e.target.value } : c)) })} /></td>
                  <td><button type="button" className="icon" aria-label="Remove" onClick={() => set('mixer', { channels: channels.filter((_, j) => j !== i) })}><CloseIcon /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button type="button" onClick={() => set('mixer', { channels: [...channels, { channel: (channels.at(-1)?.channel ?? 0) + 1, name: '' }] })}>+ Add channel</button>
        </>}
        {cfg.mixer.type === 'sq' && <>
          <label>Fader law <span className="muted">(must match the SQ: Utility → General → MIDI → NRPN Fader Law)</span>
            <select value={cfg.mixer.faderLaw} onChange={(e) => set('mixer', { faderLaw: e.target.value as 'linear' | 'audio' })}>
              <option value="linear">Linear Taper (SQ default)</option>
              <option value="audio">Audio Taper</option>
            </select>
          </label>
          <NumberedNames title="DCAs to show" unit="DCA" max={8} items={cfg.mixer.dcas} onChange={(dcas) => set('mixer', { dcas })}
            hint="A muted DCA always shows a warning, listed here or not." />
          <NumberedNames title="Monitor mixes to show" unit="Aux" max={12} items={cfg.mixer.auxes} onChange={(auxes) => set('mixer', { auxes })}
            hint="Each gets a tab in the Mixer card with every channel's send level, e.g. Aux 3 “Vocals IEM”." />
          <NumberedNames title="Mute group names" unit="Mute group" max={8} items={cfg.mixer.muteGroups} onChange={(muteGroups) => set('mixer', { muteGroups })}
            hint="Optional. Any mute group that's on shows a warning." />
        </>}
      </Section>

      <Section title="Wireless mics" hint="Add every mic. Fill in the receiver IP for networked Shure receivers (ULX-D, QLX-D, Axient); leave it blank for mics that aren't on the network.">
        <table className="edit-table" hidden={!mics.length}>
          <thead><tr><th>Name</th><th>Receiver IP</th><th>Ch</th><th /></tr></thead>
          <tbody>
            {mics.map((m, i) => {
              const upd = (v: Partial<typeof m>) => setCfg({ ...cfg, mics: mics.map((x, j) => (j === i ? { ...x, ...v } : x)) });
              return (
                <tr key={i}>
                  <td><input value={m.name} onChange={(e) => upd({ name: e.target.value })} /></td>
                  <td><input value={m.receiver} placeholder="not networked" onChange={(e) => upd({ receiver: e.target.value })} /></td>
                  <td><input type="number" min={1} max={8} value={m.channel ?? ''} disabled={!m.receiver} onChange={(e) => upd({ channel: e.target.value ? Number(e.target.value) : null })} /></td>
                  <td><button type="button" className="icon" aria-label="Remove" onClick={() => setCfg({ ...cfg, mics: mics.filter((_, j) => j !== i) })}><CloseIcon /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <button type="button" onClick={() => setCfg({ ...cfg, mics: [...mics, { name: '', receiver: '', channel: null }] })}>+ Add mic</button>
      </Section>

      <Updates appInfo={appInfo} onError={handle} />

      <Section title="Backup" hint="Export saves these settings (never passwords or tokens) so you can keep a copy or move to another computer.">
        <div className="row">
          <button type="button" onClick={exportConfig}>Export settings</button>
          <button type="button" onClick={() => importRef.current?.click()}>Import settings…</button>
          <input ref={importRef} type="file" hidden accept="application/json,.json" onChange={(e) => e.target.files?.[0] && importConfig(e.target.files[0])} />
        </div>
      </Section>

      <footer className="panel-foot">
        {error && <span className="error">{error}</span>}
        {status && <span className="ok-text">{status}</span>}
        <button type="button" onClick={() => { token.clear(); onSignedOut(); }}>Sign out</button>
        <button className="primary" disabled={busy}>Save</button>
      </footer>
    </form>
  );
}

function Updates({ appInfo, onError }: { appInfo: AppInfoHook; onError: (e: unknown) => void }) {
  const { info, reload } = appInfo;
  const [confirming, setConfirming] = useState(false);
  if (!info) return null;

  const send = async (body: { action: string; channel?: string }) => {
    try {
      await api('POST', '/api/app/update', body);
      setConfirming(false);
      setTimeout(reload, 300);
    } catch (err) { onError(err); }
  };

  if (!info.managed) {
    return (
      <Section title="Updates">
        <p className="hint">Version {info.version}. This copy runs from source: update it with <code>git pull</code> and rebuild. The Mac app updates itself from here.</p>
      </Section>
    );
  }

  const busy = info.state === 'checking' || info.state === 'downloading' || info.state === 'installing';
  const statusText = {
    checking: 'Checking for updates…',
    downloading: `Downloading ${info.available?.version ?? 'update'}…`,
    installing: 'Installing. The dashboard will be back in about a minute and reconnect on its own.',
    error: info.error ?? 'Something went wrong.',
    idle: info.available ? `Version ${info.available.version} is available.` : 'You have the newest version.',
  }[info.state];

  return (
    <Section title="Updates" hint="Updates install only when you choose. The dashboard goes offline for about a minute, so avoid updating during a service.">
      <p>
        Installed: <strong>{info.version}</strong>{info.build ? <span className="muted"> (build {info.build})</span> : null}
        {info.lastChecked && <span className="muted"> · checked {new Date(info.lastChecked).toLocaleString()}</span>}
      </p>
      <p className={info.state === 'error' ? 'error' : info.available ? 'ok-text' : 'muted'} role="status">{statusText}</p>
      <div className="row">
        <label>Update channel
          <select value={info.channel} disabled={busy} onChange={(e) => send({ action: 'channel', channel: e.target.value })}>
            <option value="stable">Stable (recommended)</option>
            <option value="testing">Testing (develop builds, for a workbench)</option>
          </select>
        </label>
        <button type="button" disabled={busy} onClick={() => send({ action: 'check' })}>Check now</button>
        {info.available && !busy && !confirming && (
          <button type="button" className="primary" onClick={() => setConfirming(true)}>Install {info.available.version}</button>
        )}
      </div>
      {confirming && info.available && (
        <div className="confirm" role="alertdialog" aria-label="Confirm update">
          <p>Install {info.available.version} now? The dashboard goes offline for about a minute.</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => send({ action: 'install' })}>Install and relaunch</button>
            <button type="button" onClick={() => setConfirming(false)}>Not now</button>
          </div>
        </div>
      )}
    </Section>
  );
}

/** Edits a list of numbered things (DCA 1-8, Aux 1-12) with a name for each. */
function NumberedNames({ title, unit, max, items, onChange, hint }: {
  title: string; unit: string; max: number; hint: string;
  items: { number: number; name: string }[];
  onChange: (items: { number: number; name: string }[]) => void;
}) {
  const free = Array.from({ length: max }, (_, i) => i + 1).find((n) => !items.some((x) => x.number === n));
  return (
    <div className="numbered-names">
      <h4>{title}</h4>
      <p className="hint">{hint}</p>
      {items.length > 0 && (
        <table className="edit-table numbered">
          <thead><tr><th>{unit}</th><th>Name</th><th /></tr></thead>
          <tbody>
            {items.map((it, i) => (
              <tr key={i}>
                <td><input type="number" min={1} max={max} value={it.number}
                  onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, number: Number(e.target.value) } : x)))} /></td>
                <td><input value={it.name} onChange={(e) => onChange(items.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></td>
                <td><button type="button" className="icon" aria-label="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}><CloseIcon /></button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {free && <button type="button" onClick={() => onChange([...items, { number: free, name: '' }])}>+ Add {unit}</button>}
    </div>
  );
}
