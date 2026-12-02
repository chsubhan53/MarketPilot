import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {
  getFacebookSellerHubStats,
  saveDraftListing,
  saveDashboardDraftBatch
} from "./dist/listing.js";
import { createFacebookWorkerPage, closeContext } from "./dist/browser.js";

function validateInput(input) {
  if (!input || typeof input !== "object") throw new Error("Listing input missing.");
  for (const key of ["title", "price", "description", "category", "condition"]) {
    if (input[key] === undefined || String(input[key]).trim() === "") {
      throw new Error(`${key} is required.`);
    }
  }
  if (!Array.isArray(input.photos) || input.photos.length < 1 || input.photos.length > 10) {
    throw new Error("1 se 10 product photos required hain.");
  }
  let totalBytes = 0;
  for (const photo of input.photos) {
    const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(photo?.data || "");
    if (!match) throw new Error(`Invalid image data: ${photo?.name || "photo"}`);
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length > 5 * 1024 * 1024) throw new Error("Har photo maximum 5 MB honi chahiye.");
    totalBytes += bytes.length;
  }
  if (totalBytes > 50 * 1024 * 1024) throw new Error("Total photo size 50 MB se zyada hai.");
}

async function saveOneDraft(input) {
  validateInput(input);

  const baseDir = path.join(os.tmpdir(), "MarketPilot", "tmp-marketplace-drafts");
  fs.mkdirSync(baseDir, { recursive: true });
  const tempDir = fs.mkdtempSync(path.join(baseDir, "single-"));
  let page;

  try {
    const files = input.photos.map((photo, index) => {
      const match = /^data:(image\/(?:jpeg|png|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(photo.data);
      const ext = {
        "image/jpeg": ".jpg",
        "image/png": ".png",
        "image/webp": ".webp",
        "image/gif": ".gif"
      }[match[1]];
      const file = path.join(tempDir, `${String(index + 1).padStart(2, "0")}${ext}`);
      fs.writeFileSync(file, Buffer.from(match[2], "base64"));
      return file;
    });

    page = await createFacebookWorkerPage();
    await saveDraftListing({
      title: input.title,
      price: input.price,
      description: input.description,
      category: input.category,
      condition: input.condition,
      photos: files
    }, page);

    return { saved: true, message: "Save Draft action completed. Facebook Drafts section mein verify karein." };
  } finally {
    if (page && !page.isClosed()) await page.close().catch(() => {});
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

async function main() {
  if (!process.env.FB_MCP_CDP_URL) {
    throw new Error("Profile-specific Chrome debugging URL missing. No fallback port is allowed.");
  }

  const raw = await new Promise((resolve, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", chunk => {
      data += chunk;
      if (data.length > 80 * 1024 * 1024) reject(new Error("Worker input too large."));
    });
    process.stdin.on("end", () => resolve(data));
    process.stdin.on("error", reject);
  });

  const request = JSON.parse(raw || "{}");
  switch (request.action) {
    case "stats":
      return await getFacebookSellerHubStats();

    case "saveDraft":
      return await saveOneDraft(request.input);

    case "saveDraftBatch":
      validateInput(request.input);
      return await saveDashboardDraftBatch(request.input, request.quantity);

    default:
      throw new Error("Unsupported Facebook worker action.");
  }
}

try {
  const result = await main();
  process.stdout.write(JSON.stringify({ ok: true, result }));
} catch (error) {
  process.stdout.write(JSON.stringify({
    ok: false,
    error: error instanceof Error ? error.message : String(error)
  }));
  process.exitCode = 1;
} finally {
  await closeContext().catch(() => {});
}

