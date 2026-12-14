import { NextRequest, NextResponse } from "next/server";
import { getFireData } from "@/lib/firms";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const mode = req.nextUrl.searchParams.get("mode") === "archive" ? "archive" : "live";
    const data = await getFireData(mode);
    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "s-maxage=300, stale-while-revalidate=600",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    return NextResponse.json(
      { error: "Failed to load fire data", detail: message },
      { status: 500 }
    );
  }
}
