"use client";
import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Search, X } from "lucide-react";
import { Input } from "./field";

/** Adres çubuğundaki `q` parametresini yazdıkça günceller; arama değişince sayfa başa döner, × ile temizlenir. */
export function SearchBox({ placeholder, param = "q" }: { placeholder: string; param?: string }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const urlValue = params.get(param) ?? "";
  const [v, setV] = useState(urlValue);
  const [seen, setSeen] = useState(urlValue);
  // Adres dışarıdan değişirse (ör. "Filtreleri temizle") kutu da güncellenir
  if (urlValue !== seen) { setSeen(urlValue); if (urlValue !== v.trim()) setV(urlValue); }
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams(params.toString());
      if (v.trim()) p.set(param, v.trim());
      else p.delete(param);
      if ((p.get(param) ?? "") === (params.get(param) ?? "")) return;
      // Sayfalama parametreleri sıfırlanır: aksi halde 3. sayfada aranınca sonuç boş görünür
      p.delete("s");
      p.delete("sayfa");
      const s = p.toString();
      router.replace(`${path}${s ? `?${s}` : ""}`);
    }, 300);
    return () => clearTimeout(t);
  }, [v, param, path, params, router]);
  return (
    <div className="no-print relative mb-4">
      <Search className="pointer-events-none absolute top-3 left-3 h-5 w-5 text-muted" />
      <Input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} className="pr-10 pl-10" enterKeyHint="search" />
      {v ? (
        <button type="button" onClick={() => setV("")} aria-label="Aramayı temizle" className="absolute top-2.5 right-2.5 rounded-full p-1 text-muted hover:bg-surface-2">
          <X className="h-4 w-4" />
        </button>
      ) : null}
    </div>
  );
}
