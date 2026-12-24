export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({
    ok: true,
    database: "not-configured"
  });
}