"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { useRpc } from "@/lib/use-action";

/** Fiyat onay isteği düğmeleri (Y-11): kurucu onaylar/reddeder, isteyen bekleyen isteğini geri çeker. */
export function PriceRequestActions({ id, mode }: { id: string; mode: "decide" | "cancel" }) {
  const { call, busy } = useRpc();
  const [note, setNote] = useState("");
  if (mode === "cancel") {
    return <Button size="sm" variant="ghost" loading={busy} onClick={() => call("cancel_price_request", { p_id: id }, { success: "İstek geri çekildi" })}>Geri çek</Button>;
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-44"><Input placeholder="Not (isteğe bağlı)" value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <Button size="sm" variant="ok" loading={busy} onClick={() => call("decide_price_request", { p_id: id, p_approve: true, p_note: note || null }, { success: "Onaylandı; yeni fiyat yürürlükte" })}>Onayla</Button>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => call("decide_price_request", { p_id: id, p_approve: false, p_note: note || null }, { success: "Reddedildi; mevcut fiyat korundu" })}>Reddet</Button>
    </div>
  );
}
