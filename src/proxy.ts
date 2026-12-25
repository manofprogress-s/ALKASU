import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy-session";

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

// api/surum bağlantı ölçümüdür: oturumdan ve Supabase'den bağımsız yanıt vermeli
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icons/|api/surum$|.*\\.(?:png|svg|jpg|jpeg|webp|ico)$).*)"],
};
