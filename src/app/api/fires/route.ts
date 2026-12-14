import { NextRequest, NextResponse } from "next/server";
import { getFireData } from "@/lib/firms";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const modeParam = req.nextUrl.searchParams.get("mode");
  const mode = modeParam === "archive" ? "archive" : modeParam === "live7d" ? "live7d" : "live";
  const baseUrl = `${req.nextUrl.protocol}//${req.nextUrl.host}`;
  try {
    if (req.nextUrl.searchParams.get("debug") === "1") {
      const fs = await import("fs/promises");
      const path = await import("path");
      const cwd = process.cwd();
      const checks: Record<string, unknown> = { cwd, baseUrl, mode };
      for (const p of [
        path.join(cwd, "data", "viirs-snpp_2023_India_10000.csv"),
        path.join(cwd, "public", "data", "viirs-snpp_2023_India_10000.csv"),
      ]) {
        try {
          const st = await fs.stat(p);
          checks[p] = { ok: true, size: st.size };
        } catch (e) {
          checks[p] = { ok: false, err: e instanceof Error ? e.message : String(e) };
        }
      }
      return NextResponse.json({ ok: true, checks });
    }

    if (req.nextUrl.searchParams.get("debug") === "2") {
      const data = await getFireData(mode, baseUrl);
      return NextResponse.json({ ok: true, count: data.detections.length, source: data.meta.source, isFallback: data.meta.isFallback, cats: Array.from(new Set(data.detections.map(d => d.classification.key))) });
    }

    const data = await getFireData(mode, baseUrl);
    return NextResponse.json(data, {
      headers: {
        "Cache-Control": "s-maxage=60, stale-while-revalidate=300",
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error";
    const stack = err instanceof Error ? err.stack : undefined;
    return NextResponse.json(
      { error: "Failed to load fire data", detail: message, stack },
      { status: 500 }
    );
  }
}
