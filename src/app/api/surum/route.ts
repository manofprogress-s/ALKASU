// B-26: yayındaki sürüm kimliği. Açık kalan uygulama bununla eski sürümde kaldığını anlar.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ v: process.env.NEXT_PUBLIC_BUILD_ID ?? "dev" }, { headers: { "Cache-Control": "no-store" } });
}
