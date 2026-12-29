import type { NextRequest } from "next/server";

import { loadOwnedApplicationFile } from "@/lib/application-files/server";
import { streamApplicationFile } from "@/lib/application-files/stream";

export const runtime = "nodejs";
// Streaming a large PDF through this function can take a while on a slow
// connection — give it more than Vercel's default. The *effective* cap is
// still whatever the deployment's plan allows (Hobby: 60s max even with
// this set; Pro: up to 300s; Enterprise: up to 900s) — see CLAUDE.md.
export const maxDuration = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const { file } = await loadOwnedApplicationFile(params.id);
  if (!file) return new Response("Not found.", { status: 404 });
  return streamApplicationFile(file, request.headers.get("range"), "inline");
}
