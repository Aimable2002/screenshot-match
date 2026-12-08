import { createFileRoute, Link, redirect, useNavigate } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
export const Route = createFileRoute("/reset-password")({
  head: () => ({ meta: [
    { title: "Set a new password — Kaliza" },
    { name: "description", content: "Choose a new password for your Kaliza account." },
    { property: "og:title", content: "Set a new password — Kaliza" },
    { property: "og:description", content: "Choose a new password for your Kaliza account." },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary_large_image" },
  ] }),
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/forgot-password" });
  },
  component: ResetPassword,
});
function ResetPassword() {
  const navigate = useNavigate();
  const [password,setPassword]=useState("");
  const [confirm,setConfirm]=useState("");
  const [error,setError]=useState("");
  const [busy,setBusy]=useState(false);
  async function submit(e:FormEvent) {
    e.preventDefault(); setError("");
    if(password.length<8) return setError("Use at least 8 characters.");
    if(password!==confirm) return setError("The passwords do not match.");
    setBusy(true);
    const {error}=await supabase.auth.updateUser({password});
    setBusy(false);
    if(error){setError("Your password could not be updated. Request a new recovery link.");return;}
    await supabase.auth.signOut();
    await navigate({to:"/login"});
  }
  return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6"><h1 className="font-serif text-3xl font-semibold">Choose a new password</h1><p className="mt-2 text-sm text-muted-foreground">Use at least 8 characters for your Kaliza account.</p><form onSubmit={submit} className="mt-6 space-y-4"><Input type="password" autoComplete="new-password" required minLength={8} placeholder="New password" value={password} onChange={e=>setPassword(e.target.value)}/><Input type="password" autoComplete="new-password" required minLength={8} placeholder="Confirm new password" value={confirm} onChange={e=>setConfirm(e.target.value)}/>{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<Button className="w-full" disabled={busy}>{busy?"Updating…":"Update password"}</Button></form><Link to="/login" className="mt-5 text-sm text-muted-foreground underline">Back to login</Link></main>;
}