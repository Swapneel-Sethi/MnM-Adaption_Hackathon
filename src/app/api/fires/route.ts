import { NextRequest, NextResponse } from "next/server";
import { getFireData } from "@/lib/firms";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    const modeParam = req.nextUrl.searchParams.get("mode");
    const mode = modeParam === "archive" ? "archive" : modeParam === "live7d" ? "live7d" : "live";
    const baseUrl = `${req.nextUrl.protocol}//${req.nextUrl.host}`;
    const data = await getFireData(mode, baseUrl);
    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "s-maxage=60, stale-while-revalidate=300",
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
