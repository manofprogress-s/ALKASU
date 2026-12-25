"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { CloudOff, RefreshCw } from "lucide-react";
import { isReachable, onNetworkChange } from "@/lib/offline/connection";
import { listQueue, onQueueChange } from "@/lib/offline/queue";

export function OfflineBadge() {
  const [online, setOnline] = useState(true);
  const [pending, setPending] = useState(0);
  const [problems, setProblems] = useState(0);
  useEffect(() => {
    const update = async () => {
      const q = await listQueue();
      setPending(q.filter((x) => x.status === "bekliyor").length);
      setProblems(q.filter((x) => x.status === "sorunlu").length);
    };
    void update();
    let alive = true;
    let seq = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      const mine = ++seq;
      clearTimeout(timer);
      const ok = await isReachable();
      if (!alive || mine !== seq) return;
      setOnline(ok);
      if (!ok) timer = setTimeout(check, 10_000); // bağlantı gelince uyarı kendiliğinden kalkar
    };
    if (!navigator.onLine) void check();
    const unsubNet = onNetworkChange(() => void check());
    const unsub = onQueueChange(() => void update());
    return () => {
      alive = false;
      clearTimeout(timer);
      unsubNet();
      unsub();
    };
  }, []);

  if (online && pending === 0 && problems === 0) return null;
  return (
    <Link href="/satislar/bekleyen" className="flex items-center gap-2">
      {!online ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-1 text-xs font-medium text-warn">
          <CloudOff className="h-3.5 w-3.5" /> Çevrimdışı
        </span>
      ) : null}
      {pending > 0 ? (
        <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2 py-1 text-xs font-medium text-brand">
          <RefreshCw className="h-3.5 w-3.5" /> {pending} gönderilmedi
        </span>
      ) : null}
      {problems > 0 ? (
        <span className="rounded-full bg-danger-soft px-2 py-1 text-xs font-medium text-danger">{problems} sorunlu</span>
      ) : null}
    </Link>
  );
}
