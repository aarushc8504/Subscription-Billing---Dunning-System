import { useEffect, useState } from "react";
import { dateLabel, formFields, request } from "./api";

function AccountForm({ account, onSave, busy, onClose }) {
  return <form className="inset fields" key={account?.id || "new"} onSubmit={event => {
    event.preventDefault();
    onSave(account, formFields(event));
  }}>
    <h3>{account ? "Edit account" : "Add account"}</h3>
    <div className="form-grid">
      <label>Name<input name="name" defaultValue={account?.name} minLength={2} maxLength={80} required /></label>
      <label>Email<input name="email" type="email" defaultValue={account?.email} required maxLength={254} /></label>
      <label>Phone<input name="phone" defaultValue={account?.phone} maxLength={30} /></label>
      {!account && <>
        <label>Password<input name="password" type="password" minLength={8} autoComplete="new-password" required /></label>
        <label>Confirm password<input name="confirmPassword" type="password" minLength={8} autoComplete="new-password" required /></label>
      </>}
    </div>
    <div className="actions">
      <button className="primary" disabled={busy}>{account ? "Save account" : "Create account"}</button>
      <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
    </div>
  </form>;
}

function Settings({ settings, onSave, busy }) {
  return <form className="panel fields" onSubmit={event => {
    event.preventDefault();
    const { retryDays, ...templates } = formFields(event);
    onSave({ retryDays: retryDays.split(",").map(value => Number(value.trim())), templates });
  }}>
    <h2>Retry policy and email templates</h2>
    <label>Retry days after first failure<input name="retryDays" defaultValue={settings.retryDays.join(", ")} required /></label>
    <p className="muted">Enter up to ten increasing day numbers separated by commas. Each day represents one attempt.</p>
    <p className="muted">Template fields include {"{{name}}, {{subscription}}, {{date}}, {{amount}}, and {{advice}}"}.</p>
    {["renewal", "failure"].map(type => <fieldset key={type} className="fields inset">
      <legend>{type === "renewal" ? "Renewal reminder" : "Failed-payment alert"}</legend>
      <label>Subject<input name={type + "Subject"} maxLength={120} defaultValue={settings.templates[type + "Subject"]} required /></label>
      <label>Message<textarea name={type + "Text"} rows={5} maxLength={2000} defaultValue={settings.templates[type + "Text"]} required /></label>
    </fieldset>)}
    <button className="primary" disabled={busy}>Save settings</button>
  </form>;
}

export default function Admin({ currentUser, onUpdate }) {
  const [rows, setRows] = useState(null);
  const [query, setQuery] = useState({ q: "", role: "" });
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [detail, setDetail] = useState(null);
  const [editor, setEditor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [settings, setSettings] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    request("/admin/users?" + new URLSearchParams({ ...query, page }), { signal: controller.signal })
      .then(setRows).catch(err => { if (err.name !== "AbortError") setError(err.message); });
    return () => controller.abort();
  }, [query, page, revision]);

  async function action(work) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await work();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function saveAccount(account, data) {
    action(async () => {
      const result = await request("/admin/users" + (account ? "/" + account.id : ""),
        { method: account ? "PATCH" : "POST", data });
      if (result.user.id === currentUser.id) onUpdate(result.user);
      if (detail?.user.id === result.user.id) setDetail({ ...detail, user: result.user });
      setEditor(null);
      setRevision(value => value + 1);
      setStatus(account ? "Account updated." : result.welcomeEmail === "accepted"
        ? "Account created. The welcome email was accepted for delivery."
        : "Account created. The welcome email could not be sent.");
    });
  }

  function deleteAccount(event) {
    event.preventDefault();
    const data = formFields(event);
    action(async () => {
      await request("/admin/users/" + deleting.id, { method: "DELETE", data });
      if (detail?.user.id === deleting.id) setDetail(null);
      setDeleting(null);
      if (rows?.users.length === 1 && page > 1) setPage(value => value - 1);
      setRevision(value => value + 1);
      setStatus("Account deleted.");
    });
  }

  return <>
    <header className="page-heading"><div><p className="eyebrow">Ledger administration</p><h1>Admin</h1></div>
      <div className="actions"><button onClick={() => {
        if (showSettings) { setShowSettings(false); return; }
        action(async () => { setSettings(await request("/admin/settings")); setShowSettings(true); });
      }}>{showSettings ? "Hide settings" : "Billing settings"}</button>
        <button className="primary" onClick={() => setEditor({})}>Add user</button></div>
    </header>
    {error && <p role="alert" className="error">{error}</p>}
    {status && <p role="status" className="notice">{status}</p>}
    {showSettings && settings && <Settings settings={settings} busy={busy} onSave={data => action(async () => {
      setSettings(await request("/admin/settings", { method: "PUT", data }));
      setStatus("Billing settings saved.");
    })} />}
    <section className="panel">
      <h2>Registered users</h2>
      <form className="filter-form" onSubmit={event => {
        event.preventDefault();
        setPage(1);
        setQuery(formFields(event));
      }}>
        <label>Search<input name="q" type="search" maxLength={100} placeholder="Name or email" /></label>
        <label>Role<select name="role"><option value="">All roles</option><option value="user">User</option><option value="admin">Administrator</option></select></label>
        <button>Apply filters</button>
      </form>
      {editor && <AccountForm key={editor.account?.id || "add"} account={editor.account} onSave={saveAccount} busy={busy} onClose={() => setEditor(null)} />}
      {deleting && <form className="fields inset" onSubmit={deleteAccount}>
        <h3>Delete {deleting.name}</h3>
        <p>The account loses access immediately. Billing records are retained.</p>
        <label>Enter {deleting.email} to confirm<input type="email" name="confirmEmail" autoComplete="off" required /></label>
        <div className="actions"><button disabled={busy} className="danger">Delete account</button>
          <button disabled={busy} type="button" onClick={() => setDeleting(null)}>Cancel</button></div>
      </form>}
      {!rows ? <p role="status">Loading users…</p> : rows.users.length === 0 ? <p className="muted">No users match the current filters.</p> :
        <div className="table-scroll"><table>
          <thead><tr><th>Account</th><th>Role</th><th>Registered</th><th>Actions</th></tr></thead>
          <tbody>{rows.users.map(account => <tr key={account.id}>
            <td><strong>{account.name}</strong><small>{account.email}</small></td>
            <td>{account.role === "admin" ? "Administrator" : "User"}</td><td>{dateLabel(account.createdAt)}</td>
            <td className="cluster"><button disabled={busy} onClick={() => action(async () =>
              setDetail(await request("/admin/users/" + account.id)))}>Details<span className="sr-only"> for {account.name}</span></button>
              <button disabled={busy} onClick={() => setEditor({ account })}>Edit<span className="sr-only"> {account.name}</span></button>
              {account.id !== currentUser.id && <button disabled={busy} className="danger" onClick={() => setDeleting(account)}>
                Delete<span className="sr-only"> {account.name}</span></button>}</td>
          </tr>)}</tbody>
        </table></div>}
      {rows && <div className="actions"><button disabled={page <= 1} onClick={() => setPage(value => value - 1)}>Previous</button>
        <span className="muted">{rows.total} accounts · Page {page}</span>
        <button disabled={page * rows.pageSize >= rows.total} onClick={() => setPage(value => value + 1)}>Next</button></div>}
      {detail && <section className="inset">
        <h3>{detail.user.name}</h3>
        <dl><dt>Email</dt><dd>{detail.user.email}</dd><dt>Phone</dt><dd>{detail.user.phone || "—"}</dd>
          <dt>Subscriptions</dt><dd>{detail.counts.subscriptions}</dd><dt>Invoices</dt><dd>{detail.counts.invoices}</dd>
          <dt>Payment attempts</dt><dd>{detail.counts.paymentAttempts}</dd></dl>
        <button onClick={() => setDetail(null)}>Close details</button>
      </section>}
    </section>
  </>;
}
