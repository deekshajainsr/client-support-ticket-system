import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { api, getToken, setToken } from "./api.js";
import { SignIn } from "./SignIn.jsx";
import { NewTicket } from "./NewTicket.jsx";
import { TicketDetail } from "./TicketDetail.jsx";
import { TicketList } from "./TicketList.jsx";
import "./style.css";

function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(Boolean(getToken()));
  const [view, setView] = useState({ name: "list" });

  const signOut = useCallback(() => {
    setToken(null);
    setUser(null);
    setView({ name: "list" });
  }, []);

  useEffect(() => {
    if (getToken()) api("/me").then(setUser).catch(signOut).finally(() => setLoading(false));
  }, [signOut]);

  if (loading) return <p className="empty">Loading…</p>;
  if (!user) return <SignIn onSignIn={(session) => { setToken(session.token); setUser(session.user); }} />;

  const showList = () => setView({ name: "list" });
  const showTicket = (id) => setView({ name: "ticket", id });
  return (
    <>
      <header>
        <strong>Support tickets</strong>
        <span className="who">{user.name} ({user.role})</span>
        <button className="plain" onClick={signOut}>Sign out</button>
      </header>
      <main>
        {view.name === "list" && (
          <TicketList user={user} onOpen={showTicket} onNew={() => setView({ name: "new" })} />
        )}
        {view.name === "new" && <NewTicket onDone={showTicket} onCancel={showList} />}
        {view.name === "ticket" && <TicketDetail id={view.id} user={user} onBack={showList} />}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
