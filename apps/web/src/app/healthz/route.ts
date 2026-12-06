// Health check for the host (Coolify). No API call, no database: it only proves the server is up.
export const dynamic = "force-dynamic";

export function GET() {
  return Response.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
}
