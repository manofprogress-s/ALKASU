"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { useRpc } from "@/lib/use-action";
import { formatTRY, parseAmount } from "@/lib/format";
import { useToast } from "@/components/ui/toast";

/** Y-12: müşterinin bugünkü borcunu verilen tutara getirir. Kayıt silinmez; fark "Bakiye düzeltmesi" satırı olarak ekstreye düşer. */
export function BalanceCorrect({ customerId, current }: { customerId: string; current: number }) {
  const { call, busy } = useRpc();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");

  if (!open) {
    return <button type="button" onClick={() => { setAmount(String(current).replace(".", ",")); setOpen(true); }} className="text-sm text-brand">Güncel bakiyeyi düzelt</button>;
  }
  async function save() {
    const v = parseAmount(amount.replace(/^-/, ""));
    if (v === null) return toast("Tutarı kontrol edin", "danger");
    const value = amount.trim().startsWith("-") ? -v : v;
    const ok = await call("set_current_balance", { p_customer: customerId, p_amount: value, p_note: note.trim() || null }, { success: `Güncel bakiye ${formatTRY(value)} oldu` });
    if (ok !== null && ok !== undefined) { setOpen(false); setNote(""); }
  }
  return (
    <Card className="space-y-2">
      <h2 className="font-semibold">Güncel bakiyeyi düzelt</h2>
      <p className="text-sm text-muted">Şu an <b className="num text-text">{formatTRY(current)}</b></p>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Doğru güncel bakiye (borç +, alacak −)">
          <Input inputMode="decimal" className="num" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Not (isteğe bağlı)">
          <Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="Örn. müşteriyle mutabık kalındı" />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button loading={busy} onClick={() => void save()}>Kaydet</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Vazgeç</Button>
      </div>
      <p className="text-xs text-muted">Cari kayıtları silinmez: fark ekstreye “Bakiye düzeltmesi” satırı olarak eklenir; eski ve yeni bakiye işlem geçmişinde saklanır.</p>
    </Card>
  );
}
