import type { NextRequest } from "next/server";

import { loadOwnedApplicationFile } from "@/lib/application-files/server";
import { streamApplicationFile } from "@/lib/application-files/stream";

export const runtime = "nodejs";
// See view/route.ts — same reasoning for maxDuration.
export const maxDuration = 300;

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  const { file } = await loadOwnedApplicationFile(params.id);
  if (!file) return new Response("Not found.", { status: 404 });
  return streamApplicationFile(file, request.headers.get("range"), "attachment");
}
