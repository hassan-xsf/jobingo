import { NextResponse } from "next/server";
import { authed, HttpError, preflight } from "@/lib/ext/auth";
import { getCvFile } from "@/lib/ext/api";

export const OPTIONS = preflight;

export const GET = authed(async (req, userId, ctx) => {
  const id = Number((await ctx.params).id);
  const cv = Number.isInteger(id) ? await getCvFile(userId, id) : null;
  if (!cv) throw new HttpError(404, "CV not found");
  const origin = req.headers.get("origin") ?? "";
  return new NextResponse(new Uint8Array(cv.content), {
    headers: {
      "content-type": cv.mime,
      "x-filename": encodeURIComponent(cv.filename),
      "access-control-expose-headers": "x-filename",
      ...(origin.startsWith("chrome-extension://") ? { "access-control-allow-origin": origin } : {}),
    },
  });
});
