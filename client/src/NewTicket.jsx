import { useState } from "react";
import { api } from "./api.js";

export function NewTicket({ onDone, onCancel }) {
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const body = Object.fromEntries(new FormData(event.currentTarget));
      onDone((await api("/tickets", { method: "POST", body })).id);
    } catch (e) {
      setError(e.message);
      setSaving(false);
    }
  }

  return (
    <form className="card" onSubmit={submit}>
      <h1>New ticket</h1>
      <label>Title<input name="title" required minLength={3} maxLength={200} /></label>
      <label>What happened?<textarea name="description" required rows={6} maxLength={5000} /></label>
      <label>Priority
        <select name="priority" defaultValue="medium">
          <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
        </select>
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button disabled={saving}>Create ticket</button>
        <button type="button" className="plain" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
