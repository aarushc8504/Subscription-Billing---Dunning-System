import { useState } from "react";
import { dateLabel, formFields, request } from "./api";

export default function Profile({ user, onUpdate }) {
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event) {
    event.preventDefault();
    const data = formFields(event);
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await request("/profile", { method: "PATCH", data });
      onUpdate(result.user);
      setStatus("Profile saved.");
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h1>Profile</h1>
    <section className="panel profile-panel">
      <h2>Account details</h2>
      {user.createdAt && <p className="muted">Member since {dateLabel(user.createdAt)}</p>}
      <form onSubmit={save} className="fields">
        <label>Name<input name="name" defaultValue={user.name} required minLength={2} maxLength={80} /></label>
        <label>Email<input name="email" type="email" defaultValue={user.email} required maxLength={254} /></label>
        <label>Phone<input name="phone" type="tel" defaultValue={user.phone || ""} maxLength={30} /></label>
        <button className="primary" disabled={busy}>Save changes</button>
      </form>
      {status && <p role="status">{status}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  </>;
}
