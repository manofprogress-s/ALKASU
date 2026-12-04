"use client";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Input } from "./field";
import { useAppContext } from "@/components/shell/context";
import { supabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/cn";

interface Hit { id: string; code: string; name: string; channel: string }
const CHANNEL: Record<string, string> = { kurumsal: "Kurumsal", bayi: "Bayi", ev: "Ev", perakende: "Perakende" };

/**
 * Liste ekranlarında müşteri / firma filtresi (S-20). Yazdıkça eşleşen müşteriler açılır (sunucuda
 * search_customers: Türkçe karakter ve büyük/küçük harf duyarsız). Birini seçmek yalnızca o müşteriyi
 * (`musteri`), Enter veya "Ara" yazılan adı içeren tüm müşterileri (`q`) süzer. Diğer filtreler korunur,
 * sayfa başa döner.
 */
export function CustomerFilter({ selected, placeholder = "Müşteri veya firma adı ara" }: {
  selected: { id: string; name: string } | null;
  placeholder?: string;
}) {
  const ctx = useAppContext();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const [v, setV] = useState(urlQ);
  const [seen, setSeen] = useState(urlQ);
  if (urlQ !== seen) { setSeen(urlQ); setV(urlQ); }   // "Filtreleri temizle" sonrası kutu boşalır
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [active, setActive] = useState(-1);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seq = useRef(0);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setHits(null); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  function go(patch: Record<string, string | null>) {
    const p = new URLSearchParams(params.toString());
    for (const [k, val] of Object.entries(patch)) { if (val) p.set(k, val); else p.delete(k); }
    p.delete("sayfa");
    const s = p.toString();
    setHits(null);
    router.push(`${path}${s ? `?${s}` : ""}`);
  }

  function type(val: string) {
    setV(val);
    setActive(-1);
    if (timer.current) clearTimeout(timer.current);
    const q = val.trim();
    if (q.length < 2) { setHits(null); setBusy(false); return; }
    setBusy(true);
    timer.current = setTimeout(async () => {
      const n = ++seq.current;
      const { data, error } = await supabaseBrowser().rpc("search_customers", { p_business: ctx.businessId, p_q: q, p_limit: 8 });
      if (n !== seq.current) return;
      setBusy(false);
      setHits(error ? [] : ((data ?? []) as Hit[]));
    }, 250);
  }

  const pick = (h: Hit) => { setV(""); go({ musteri: h.id, q: null }); };
  const applyText = () => { const q = v.trim(); go({ q: q || null, musteri: null }); };

  if (selected) {
    return (
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-brand px-3 py-1.5 text-sm text-white">
          <span className="truncate">Müşteri: {selected.name}</span>
          <button type="button" onClick={() => go({ musteri: null })} aria-label="Müşteri filtresini kaldır" className="-mr-1 rounded-full p-0.5 hover:bg-white/20">
            <X className="h-4 w-4" />
          </button>
        </span>
      </div>
    );
  }

  return (
    <div ref={box} className="no-print relative mb-3">
      <form onSubmit={(e) => { e.preventDefault(); if (active >= 0 && hits?.[active]) pick(hits[active]); else applyText(); }} role="search">
        <Search className="pointer-events-none absolute top-3 left-3 h-5 w-5 text-muted" />
        <Input
          value={v}
          onChange={(e) => type(e.target.value)}
          onKeyDown={(e) => {
            if (!hits?.length) return;
            if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => Math.min(i + 1, hits.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => Math.max(i - 1, -1)); }
            else if (e.key === "Escape") setHits(null);
          }}
          placeholder={placeholder}
          className="pr-20 pl-10"
          aria-label={placeholder}
          aria-autocomplete="list"
          aria-expanded={!!hits}
          enterKeyHint="search"
        />
        {v ? (
          <button type="button" onClick={() => { setV(""); setHits(null); if (params.get("q")) go({ q: null }); }}
            aria-label="Aramayı temizle" className="absolute top-2.5 right-14 rounded-full p-1 text-muted hover:bg-surface-2">
            <X className="h-4 w-4" />
          </button>
        ) : null}
        <button type="submit" className="absolute top-1.5 right-1.5 h-8 rounded-lg bg-surface-2 px-3 text-sm font-medium">Ara</button>
      </form>
      {hits ? (
        <ul role="listbox" className="absolute inset-x-0 top-12 z-20 max-h-80 overflow-y-auto rounded-xl border border-border bg-surface shadow-lg">
          {hits.length === 0 ? (
            <li className="px-3 py-2 text-sm text-muted">{busy ? "Aranıyor…" : "Eşleşen müşteri yok"}</li>
          ) : (
            <>
              {hits.map((h, i) => (
                <li key={h.id} role="option" aria-selected={i === active}>
                  <button type="button" onClick={() => pick(h)}
                    className={cn("flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-surface-2", i === active && "bg-surface-2")}>
                    <span className="min-w-0 truncate">{h.name}</span>
                    <span className="shrink-0 text-xs text-muted">{CHANNEL[h.channel] ?? h.channel}{h.code ? ` · ${h.code}` : ""}</span>
                  </button>
                </li>
              ))}
              <li>
                <button type="button" onClick={applyText} className="w-full border-t border-border px-3 py-2 text-left text-sm text-brand hover:bg-surface-2">
                  &quot;{v.trim()}&quot; içeren tüm müşteriler
                </button>
              </li>
            </>
          )}
        </ul>
      ) : null}
    </div>
  );
}
