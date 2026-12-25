"use client";
// C-06: sunucu yanıt verdi ama sayfa hata üretti. İnternet kesintisi gibi gösterilmez.
import { useEffect } from "react";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => console.error(error), [error]);
  return (
    <main className="mx-auto max-w-sm p-6 text-center">
      <h1 className="mb-2 text-lg font-semibold">Sunucu hatası</h1>
      <p className="mb-4 text-sm text-muted">Sayfa yüklenirken hata oluştu. İnternet bağlantınızla ilgili değildir; tekrar deneyin, sürerse yöneticinize haber verin.</p>
      <Button onClick={() => window.location.reload()}>Tekrar dene</Button>
      {error.digest ? <p className="mt-4 text-xs text-muted">Kod: {error.digest}</p> : null}
    </main>
  );
}
