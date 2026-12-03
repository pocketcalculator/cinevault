import { connection } from "next/server";
import { listCatalog } from "@/lib/catalog";
import { catalogCsv } from "@/lib/catalog-csv";
import { errorResponse } from "@/lib/errors";

export async function GET() {
  await connection();
  try {
    return new Response(catalogCsv(await listCatalog()), {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="cinevault-catalog.csv"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}
