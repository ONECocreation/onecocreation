import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";
import { put } from "@vercel/blob";
import { operatorFromCookieHeader } from "@/lib/operator-auth";
import { blobStoreEnabled } from "@/lib/registry";
import { LETTER_PICTURE_MAX_BYTES, LETTER_PICTURE_MAX_WIDTH, letterPictureType, safePictureName, type LetterPicture } from "@/lib/letter-pictures";

export const dynamic = "force-dynamic";

/**
 * LOVE'S PICTURES FOR LETTERS (2026-12-10): the Insert picture dialog's
 * shelf. POST uploads one picture, GET lists the ones she uploaded before
 * (newest first) so she can pick one again.
 *
 * The same storage as the store's product pictures (/api/admin/store/upload):
 * PUBLIC Vercel Blob in production (a letter's picture is public by nature:
 * it rides an email), a random suffix so nothing is overwritten; files under
 * public/letter-pictures/ in dev (gitignored, served by the dev server).
 * Images only (png, jpg, webp, gif), up to 4 MB (the route body cap). The
 * editor shrinks a big photo to 1200px wide in the browser before it is
 * sent; this route shrinks it again if one still arrives wider (sharp, best
 * effort: a picture it cannot read is kept as sent).
 *
 * The shelf list rides the KV vault (`letters:pictures`, the last 100);
 * without a vault the dev folder is listed instead. Operator only.
 */

const SHELF = "letters:pictures";

function restEnv(): { url: string; token: string } | null {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;
  return url && token ? { url, token } : null;
}

async function kv(cmd: unknown[]): Promise<unknown> {
  const rest = restEnv();
  if (!rest) return null;
  const res = await fetch(rest.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${rest.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`letter pictures: KV ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

const devDir = () => path.join(process.cwd(), "public", "letter-pictures");

async function shrink(buf: Buffer, type: string): Promise<{ buf: Buffer; width?: number; height?: number }> {
  if (type === "image/gif") return { buf }; // a moving picture is kept as sent
  try {
    const sharp = (await import("sharp")).default;
    const img = sharp(buf, { failOn: "none" }).rotate();
    const meta = await img.metadata();
    if ((meta.width ?? 0) <= LETTER_PICTURE_MAX_WIDTH) return { buf, width: meta.width, height: meta.height };
    const out = await img.resize({ width: LETTER_PICTURE_MAX_WIDTH, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
    return { buf: out.data, width: out.info.width, height: out.info.height };
  } catch {
    return { buf };
  }
}

export async function GET(request: Request) {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    if (restEnv()) {
      const raw = ((await kv(["LRANGE", SHELF, 0, 99])) as string[] | null) ?? [];
      const pictures: LetterPicture[] = [];
      for (const r of raw) {
        try {
          pictures.push(JSON.parse(r) as LetterPicture);
        } catch {
          /* a broken entry is skipped, never guessed */
        }
      }
      return NextResponse.json({ ok: true, pictures });
    }
    const files = await fs.readdir(devDir()).catch(() => [] as string[]);
    const pictures: LetterPicture[] = [];
    for (const f of files) {
      if (!letterPictureType(f)) continue;
      const st = await fs.stat(path.join(devDir(), f));
      pictures.push({ url: `/letter-pictures/${f}`, name: f.replace(/^[0-9a-f]{8}-/, ""), atMs: st.mtimeMs });
    }
    pictures.sort((a, b) => b.atMs - a.atMs);
    return NextResponse.json({ ok: true, pictures: pictures.slice(0, 100) });
  } catch {
    return NextResponse.json({ ok: false, reason: "Your pictures could not be read just now." }, { status: 503 });
  }
}

export async function POST(request: Request) {
  if (!operatorFromCookieHeader(request.headers.get("cookie"))) {
    return NextResponse.json({ ok: false, reason: "operator session required" }, { status: 401 });
  }
  let file: unknown;
  try {
    file = (await request.formData()).get("file");
  } catch {
    return NextResponse.json({ ok: false, reason: "That did not arrive. Try again." }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, reason: "Pick a picture to upload." }, { status: 400 });
  }
  const ext = letterPictureType(file.type);
  if (!ext) {
    return NextResponse.json({ ok: false, reason: "Pictures only: png, jpg, webp or gif." }, { status: 415 });
  }
  if (file.size === 0 || file.size > LETTER_PICTURE_MAX_BYTES) {
    return NextResponse.json({ ok: false, reason: "A picture up to 4 MB." }, { status: 413 });
  }
  const shrunk = await shrink(Buffer.from(await file.arrayBuffer()), file.type);
  const name = `${safePictureName(file.name)}${ext}`;
  let url: string;
  if (blobStoreEnabled()) {
    const blob = await put(`letters/pictures/${name}`, shrunk.buf, { access: "public", addRandomSuffix: true, contentType: file.type });
    url = blob.url;
  } else {
    const devName = `${crypto.randomUUID().slice(0, 8)}-${name}`;
    await fs.mkdir(devDir(), { recursive: true });
    await fs.writeFile(path.join(devDir(), devName), shrunk.buf);
    url = `/letter-pictures/${devName}`;
  }
  const entry: LetterPicture = { url, name: file.name.slice(0, 120), atMs: Date.now(), width: shrunk.width, height: shrunk.height };
  try {
    await kv(["LPUSH", SHELF, JSON.stringify(entry)]);
    await kv(["LTRIM", SHELF, 0, 99]);
  } catch {
    /* the picture is stored; only the shelf list missed it */
  }
  return NextResponse.json({ ok: true, ...entry });
}
