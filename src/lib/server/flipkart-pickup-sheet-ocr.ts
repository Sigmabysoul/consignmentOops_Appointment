import { execFileSync } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { mergePickupSheetReadings, parsePickupSheetText, type PickupSheetReading, type PickupSheetRow } from "@/lib/flipkart-pickup-sheet";

/**
 * OCR for the Flipkart/Ekart daily pickup sheet photo (server only).
 *
 * These photos are small and soft, and one Tesseract pass misreads digits (9 → 3 above all),
 * so the image is read several times with different upscaling/sharpening and the passes are
 * voted per digit (lib/flipkart-pickup-sheet.ts). Digits the passes disagree on are reported so
 * the operator checks them against the photo before saving.
 */
const VARIANTS: string[][] = [
  ["-resize", "250%", "-colorspace", "Gray", "-contrast-stretch", "0"],
  ["-colorspace", "Gray", "-filter", "Lanczos", "-resize", "400%", "-contrast-stretch", "0"],
  ["-colorspace", "Gray", "-filter", "Lanczos", "-resize", "300%", "-unsharp", "0x1", "-contrast-stretch", "0"],
  ["-colorspace", "Gray", "-resize", "600%", "-blur", "0x1.5", "-contrast-stretch", "0"],
];
const PSMS = ["4", "6"];

function magick(args: string[]) {
  try {
    execFileSync("magick", args, { stdio: "ignore", timeout: 20000 });
  } catch {
    execFileSync("convert", args, { stdio: "ignore", timeout: 20000 });
  }
}

function tesseract(imagePath: string, psm: string): string {
  try {
    return (
      execFileSync("tesseract", [imagePath, "stdout", "-l", "eng", "--psm", psm], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 25000,
        maxBuffer: 15 * 1024 * 1024,
      }) || ""
    );
  } catch {
    return "";
  }
}

/** Every LR/CID reading from every OCR pass over one image. */
export function readPickupSheetImage(imageBuffer: Buffer): PickupSheetReading[] {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fk_pickup_"));
  try {
    const input = path.join(dir, "in");
    fs.writeFileSync(input, imageBuffer);
    const readings: PickupSheetReading[] = [];
    VARIANTS.forEach((variant, i) => {
      const out = path.join(dir, `v${i}.png`);
      try {
        magick([input, ...variant, out]);
      } catch {
        if (i > 0) return; // no ImageMagick: one pass on the raw image
        fs.copyFileSync(input, out);
      }
      for (const psm of PSMS) readings.push(...parsePickupSheetText(tesseract(out, psm)));
    });
    return readings;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Rows of one or more pickup sheet photos (the same row in two photos merges into one). */
export function parsePickupSheetImages(images: Buffer[]): PickupSheetRow[] {
  return mergePickupSheetReadings(images.flatMap((img) => readPickupSheetImage(img)));
}
