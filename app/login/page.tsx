"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Wordmark } from "../icons";
import { safeNext } from "@/lib/safe-next";

export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [next, setNext] = useState("/");
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  // Invite links open the sign-up form with the invited email filled in.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    if (q.get("signup")) setMode("up");
    setNext(safeNext(q.get("next")));
    const e = q.get("email");
    if (e) setEmail(e);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    const supabase = createClient();
    if (mode === "in") {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      setBusy(false);
      if (error) return setMsg({ kind: "error", text: "Email or password didn't match." });
      router.replace(next);
      router.refresh();
    } else {
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: { data: { full_name: name }, emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
      });
      setBusy(false);
      if (error) return setMsg({ kind: "error", text: error.message });
      if (data.session) {
        router.replace(next);
        router.refresh();
      } else {
        setMsg({ kind: "info", text: "Check your email for a link to finish signing up." });
      }
    }
  }

  return (
    <main className="shell narrow" style={{ paddingTop: "max(40px, 10vh)" }}>
      <div style={{ display: "flex", justifyContent: "center", marginBottom: 8 }}>
        <Wordmark height={40} />
      </div>
      <form className="card card-pad stack" onSubmit={submit} style={{ gap: 14 }}>
        <div className="stack" style={{ gap: 4, textAlign: "center", marginBottom: 6, paddingTop: 10 }}>
          <h1>{mode === "in" ? "Sign in" : "Create an account"}</h1>
          <p className="muted small">Rec sheets and restock photos to approved vendor orders.</p>
        </div>
        {mode === "up" && (
          <label className="field">Your name<input value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required /></label>
        )}
        <label className="field">Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" required /></label>
        <label className="field">
          Password
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === "in" ? "current-password" : "new-password"} minLength={8} required />
        </label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? "One moment…" : mode === "in" ? "Sign in" : "Create account"}</button>
        {msg && <p className={msg.kind === "error" ? "error" : "small"} role={msg.kind === "error" ? "alert" : "status"}>{msg.text}</p>}
      </form>
      <button className="btn" onClick={() => { setMode(mode === "in" ? "up" : "in"); setMsg(null); }}>
        {mode === "in" ? "New here? Create an account" : "Have an account? Sign in"}
      </button>
    </main>
  );
}
