import { useState } from "react";
import { api } from "./api.js";

export function SignIn({ onSignIn }) {
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    try {
      const body = Object.fromEntries(new FormData(event.currentTarget));
      onSignIn(await api(registering ? "/auth/register" : "/auth/login", { method: "POST", body }));
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <form className="card narrow" onSubmit={submit}>
      <h1>{registering ? "Create an account" : "Sign in"}</h1>
      {registering && <label>Name<input name="name" required maxLength={100} autoComplete="name" /></label>}
      <label>Email<input name="email" type="email" required autoComplete="email" /></label>
      <label>Password
        <input name="password" type="password" required minLength={registering ? 8 : undefined}
          autoComplete={registering ? "new-password" : "current-password"} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button>{registering ? "Create account" : "Sign in"}</button>
      <button type="button" className="plain" onClick={() => { setRegistering(!registering); setError(""); }}>
        {registering ? "I already have an account" : "Create an account"}
      </button>
    </form>
  );
}
