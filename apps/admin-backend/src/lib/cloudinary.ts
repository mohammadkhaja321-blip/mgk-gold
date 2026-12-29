import { v2 as cloudinary } from "cloudinary";
import type { SupabaseClient } from "@supabase/supabase-js";
import { config } from "../config";

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_BATCH_FILES = 10;

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);

export type UploadedCloudinaryImage = {
  secure_url: string;
  public_id: string;
  width: number;
  height: number;
  format: string;
  bytes: number;
};

export type CloudinaryCleanupResult = {
  deleted: string[];
  skipped: string[];
  failed: Array<{ public_id: string; error: string }>;
};

let configuredSignature = "";

export class CloudinaryError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 500
  ) {
    super(message);
    this.name = "CloudinaryError";
  }
}

export function isCloudinaryConfigured(): boolean {
  return Boolean(
    config.cloudinaryCloudName &&
      config.cloudinaryApiKey &&
      config.cloudinaryApiSecret
  );
}

export function ensureCloudinaryConfigured() {
  if (!isCloudinaryConfigured()) {
    throw new CloudinaryError(
      "Cloudinary is not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET in apps/admin-backend/.env",
      503
    );
  }
  const nextSig = `${config.cloudinaryCloudName}:${config.cloudinaryApiKey}`;
  if (configuredSignature !== nextSig) {
    cloudinary.config({
      cloud_name: config.cloudinaryCloudName,
      api_key: config.cloudinaryApiKey,
      api_secret: config.cloudinaryApiSecret,
      secure: true,
    });
    configuredSignature = nextSig;
  }
}

/** Verify actual binary magic bytes match JPG, PNG, or WEBP. */
export function detectImageFormatFromMagicBytes(
  buffer: Buffer
): "jpeg" | "png" | "webp" | null {
  if (buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return "jpeg";
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return "png";
  }

  // WEBP: "RIFF"...."WEBP"
  const riff = buffer.subarray(0, 4).toString("ascii");
  const webp = buffer.subarray(8, 12).toString("ascii");
  if (riff === "RIFF" && webp === "WEBP") {
    return "webp";
  }

  return null;
}

export function validateImageBuffer(file: {
  mimetype: string;
  size: number;
  buffer: Buffer;
}) {
  if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype.toLowerCase())) {
    throw new CloudinaryError(
      "Invalid file format. Only JPG, JPEG, PNG, and WEBP images are allowed.",
      400
    );
  }
  if (file.size <= 0 || file.buffer.length === 0) {
    throw new CloudinaryError("Uploaded image file is empty.", 400);
  }
  if (file.size > MAX_IMAGE_BYTES || file.buffer.length > MAX_IMAGE_BYTES) {
    throw new CloudinaryError("Image exceeds the 5 MB size limit.", 413);
  }
  const detected = detectImageFormatFromMagicBytes(file.buffer);
  if (!detected) {
    throw new CloudinaryError(
      "Invalid image content. Only genuine JPG, JPEG, PNG, and WEBP files are allowed.",
      400
    );
  }
  return detected;
}

export function formatCloudinaryError(err: unknown): {
  status: number;
  message: string;
} {
  if (err instanceof CloudinaryError) {
    return { status: err.statusCode, message: err.message };
  }
  const e = err as { http_code?: number; message?: string; code?: string };
  if (e?.http_code === 401 || /invalid signature|must supply api_key|unknown api key/i.test(e?.message || "")) {
    return {
      status: 502,
      message: "Cloudinary authentication failed. Verify server Cloudinary credentials.",
    };
  }
  if (e?.http_code === 400) {
    return { status: 400, message: e.message || "Invalid Cloudinary upload request." };
  }
  if (e?.code === "ETIMEDOUT" || e?.code === "ECONNRESET" || e?.code === "ENOTFOUND") {
    return {
      status: 502,
      message: "Could not reach Cloudinary. Please check network connectivity and try again.",
    };
  }
  return {
    status: 502,
    message: e?.message || "Cloudinary operation failed. Please try again.",
  };
}

/** Upload a validated image buffer using the signed `ecommerce_products` preset. */
export async function uploadProductImage(
  buffer: Buffer
): Promise<UploadedCloudinaryImage> {
  ensureCloudinaryConfigured();

  return new Promise<UploadedCloudinaryImage>((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        upload_preset: config.cloudinaryUploadPreset,
        resource_type: "image",
        overwrite: false,
      },
      (err, uploaded) => {
        if (err || !uploaded?.secure_url || !uploaded?.public_id) {
          reject(err || new CloudinaryError("Cloudinary upload returned no URL.", 502));
          return;
        }
        resolve({
          secure_url: uploaded.secure_url,
          public_id: uploaded.public_id,
          width: uploaded.width || 0,
          height: uploaded.height || 0,
          format: uploaded.format || "",
          bytes: uploaded.bytes || buffer.length,
        });
      }
    );
    stream.end(buffer);
  });
}

/** Generate short-lived signed upload parameters for authorized admins. */
export function createSignedUploadParams() {
  ensureCloudinaryConfigured();
  const timestamp = Math.round(Date.now() / 1000);
  const paramsToSign: Record<string, string | number> = {
    timestamp,
    upload_preset: config.cloudinaryUploadPreset,
  };
  const signature = cloudinary.utils.api_sign_request(
    paramsToSign,
    config.cloudinaryApiSecret
  );
  return {
    timestamp,
    signature,
    cloudName: config.cloudinaryCloudName,
    apiKey: config.cloudinaryApiKey,
    uploadPreset: config.cloudinaryUploadPreset,
    assetFolder: config.cloudinaryAssetFolder,
    maxFileSize: MAX_IMAGE_BYTES,
    allowedFormats: ["jpg", "jpeg", "png", "webp"],
  };
}

/** Extract Cloudinary public_id from a res.cloudinary.com secure URL (for legacy rows). */
export function extractPublicIdFromUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.hostname !== "res.cloudinary.com") return null;
    const match = parsed.pathname.match(/\/image\/upload\/(.+)$/);
    if (!match) return null;
    let rest = match[1];
    // Strip optional transformation segments and version segment (v1234567890/)
    const parts = rest.split("/");
    while (
      parts.length > 1 &&
      (parts[0].includes(",") ||
        /^(w|h|c|q|f|e|g|r|ar|dpr|fl|t)_/i.test(parts[0]) ||
        /^v\d+$/.test(parts[0]))
    ) {
      parts.shift();
    }
    rest = parts.join("/");
    // Strip file extension
    const withoutExt = rest.replace(/\.[a-z0-9]+$/i, "");
    return withoutExt || null;
  } catch {
    return null;
  }
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    error.code === "PGRST204" ||
    /column .* does not exist|could not find the .* column/i.test(error.message || "")
  );
}

/** Check whether a Cloudinary public_id is still referenced anywhere in the database. */
export async function isPublicIdReferenced(
  supabase: SupabaseClient,
  publicId: string
): Promise<boolean> {
  const escaped = publicId.replace(/[%_,]/g, "");

  // 1. Check product_images.public_id (if migration applied)
  const imgByPublicId = await supabase
    .from("product_images")
    .select("id")
    .eq("public_id", publicId)
    .limit(1);
  if (!imgByPublicId.error && (imgByPublicId.data?.length || 0) > 0) {
    return true;
  }
  if (imgByPublicId.error && !isMissingColumnError(imgByPublicId.error)) {
    // Fail safe: if we can't verify references, do NOT delete.
    throw new CloudinaryError(`Could not verify image references: ${imgByPublicId.error.message}`, 500);
  }

  // 2. Check product_images.image_url containing this public_id
  const imgByUrl = await supabase
    .from("product_images")
    .select("id")
    .ilike("image_url", `%${escaped}%`)
    .limit(1);
  if (imgByUrl.error) {
    throw new CloudinaryError(`Could not verify image references: ${imgByUrl.error.message}`, 500);
  }
  if ((imgByUrl.data?.length || 0) > 0) return true;

  // 3. Check products.cloudinary_public_id (if migration applied)
  const prodByPublicId = await supabase
    .from("products")
    .select("id")
    .eq("cloudinary_public_id", publicId)
    .limit(1);
  if (!prodByPublicId.error && (prodByPublicId.data?.length || 0) > 0) {
    return true;
  }
  if (prodByPublicId.error && !isMissingColumnError(prodByPublicId.error)) {
    throw new CloudinaryError(`Could not verify product references: ${prodByPublicId.error.message}`, 500);
  }

  // 4. Check products.cloudinary_image
  const prodByUrl = await supabase
    .from("products")
    .select("id")
    .ilike("cloudinary_image", `%${escaped}%`)
    .limit(1);
  if (prodByUrl.error) {
    throw new CloudinaryError(`Could not verify product references: ${prodByUrl.error.message}`, 500);
  }
  if ((prodByUrl.data?.length || 0) > 0) return true;

  // 5. Check categories.image_url
  const catByUrl = await supabase
    .from("categories")
    .select("id")
    .ilike("image_url", `%${escaped}%`)
    .limit(1);
  if (!catByUrl.error && (catByUrl.data?.length || 0) > 0) return true;

  // 6. Check collections.image_url
  const colByUrl = await supabase
    .from("collections")
    .select("id")
    .ilike("image_url", `%${escaped}%`)
    .limit(1);
  if (!colByUrl.error && (colByUrl.data?.length || 0) > 0) return true;

  return false;
}

export async function deleteCloudinaryImage(publicId: string): Promise<"deleted" | "not_found"> {
  ensureCloudinaryConfigured();
  const result = (await cloudinary.uploader.destroy(publicId, {
    resource_type: "image",
    invalidate: true,
  })) as { result?: string };
  if (result?.result === "ok") return "deleted";
  if (result?.result === "not found") return "not_found";
  throw new CloudinaryError(`Unexpected Cloudinary destroy result: ${result?.result || "unknown"}`, 502);
}

/** Safely clean up Cloudinary assets only after confirming they are unreferenced in DB. */
export async function cleanupUnreferencedPublicIds(
  supabase: SupabaseClient,
  candidateIds: Array<string | null | undefined>
): Promise<CloudinaryCleanupResult> {
  const uniqueIds = [...new Set(candidateIds.filter((id): id is string => Boolean(id && id.trim())))];
  const result: CloudinaryCleanupResult = { deleted: [], skipped: [], failed: [] };

  for (const publicId of uniqueIds) {
    try {
      const referenced = await isPublicIdReferenced(supabase, publicId);
      if (referenced) {
        result.skipped.push(publicId);
        continue;
      }
      await deleteCloudinaryImage(publicId);
      result.deleted.push(publicId);
    } catch (err) {
      const { message } = formatCloudinaryError(err);
      console.error("[cloudinary] Cleanup failed for public_id:", publicId, message);
      result.failed.push({ public_id: publicId, error: message });
    }
  }

  return result;
}
