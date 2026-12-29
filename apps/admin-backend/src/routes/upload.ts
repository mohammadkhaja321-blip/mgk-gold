import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { requireAdmin } from "../middleware/auth";
import { createServiceClient } from "../lib/supabase";
import {
  ALLOWED_IMAGE_MIME_TYPES,
  MAX_BATCH_FILES,
  MAX_IMAGE_BYTES,
  createSignedUploadParams,
  deleteCloudinaryImage,
  formatCloudinaryError,
  isPublicIdReferenced,
  uploadProductImage,
  validateImageBuffer,
} from "../lib/cloudinary";

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_IMAGE_BYTES,
    files: MAX_BATCH_FILES,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.has(file.mimetype.toLowerCase())) {
      cb(new Error("Invalid file format. Only JPG, JPEG, PNG, and WEBP images are allowed."));
      return;
    }
    cb(null, true);
  },
});

function handleMulterError(err: unknown, _req: Request, res: Response, next: NextFunction) {
  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "Image exceeds the 5 MB size limit." });
    }
    if (err.code === "LIMIT_FILE_COUNT") {
      return res.status(400).json({ error: `You can upload up to ${MAX_BATCH_FILES} images at once.` });
    }
    return res.status(400).json({ error: err.message });
  }
  if (err instanceof Error) {
    return res.status(400).json({ error: err.message });
  }
  next(err);
}

/** POST /api/upload — single authenticated admin image upload */
router.post("/", requireAdmin, upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No image file provided (field name: file)" });
    }
    validateImageBuffer(req.file);
    const uploaded = await uploadProductImage(req.file.buffer);
    return res.status(201).json({
      url: uploaded.secure_url,
      secure_url: uploaded.secure_url,
      public_id: uploaded.public_id,
      width: uploaded.width,
      height: uploaded.height,
      format: uploaded.format,
      bytes: uploaded.bytes,
    });
  } catch (err) {
    const { status, message } = formatCloudinaryError(err);
    console.error("[upload] Single upload failed:", message);
    return res.status(status).json({ error: message });
  }
});

/** POST /api/upload/batch — multiple image upload with per-file partial-failure reporting */
router.post("/batch", requireAdmin, upload.array("files", MAX_BATCH_FILES), async (req, res) => {
  const files = (req.files as Express.Multer.File[] | undefined) || [];
  if (files.length === 0) {
    return res.status(400).json({ error: "No image files provided (field name: files)" });
  }

  const results = await Promise.all(
    files.map(async (file) => {
      try {
        validateImageBuffer(file);
        const uploaded = await uploadProductImage(file.buffer);
        return {
          ok: true as const,
          fileName: file.originalname,
          url: uploaded.secure_url,
          secure_url: uploaded.secure_url,
          public_id: uploaded.public_id,
          width: uploaded.width,
          height: uploaded.height,
          format: uploaded.format,
          bytes: uploaded.bytes,
        };
      } catch (err) {
        const { message } = formatCloudinaryError(err);
        return {
          ok: false as const,
          fileName: file.originalname,
          error: message,
        };
      }
    })
  );

  const succeeded = results.filter((r) => r.ok);
  const failed = results.filter((r) => !r.ok);
  const statusCode = succeeded.length === 0 ? 400 : failed.length > 0 ? 207 : 201;

  return res.status(statusCode).json({
    uploaded: succeeded,
    failed,
    total: files.length,
  });
});

/** POST /api/upload/signature — short-lived signed upload params for authorized admins */
router.post("/signature", requireAdmin, (_req, res) => {
  try {
    return res.json(createSignedUploadParams());
  } catch (err) {
    const { status, message } = formatCloudinaryError(err);
    console.error("[upload] Signature generation failed:", message);
    return res.status(status).json({ error: message });
  }
});

/** DELETE /api/upload — safely delete an unreferenced Cloudinary image by public_id */
router.delete("/", requireAdmin, async (req, res) => {
  try {
    const body = z
      .object({
        public_id: z.string().trim().min(1).max(300),
      })
      .parse(req.body);

    const supabase = createServiceClient();
    const referenced = await isPublicIdReferenced(supabase, body.public_id);
    if (referenced) {
      return res.json({
        ok: true,
        status: "skipped",
        message: "Asset is still referenced by another record and was not deleted.",
      });
    }

    const result = await deleteCloudinaryImage(body.public_id);
    return res.json({ ok: true, status: result, public_id: body.public_id });
  } catch (err) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({ error: "A valid public_id is required." });
    }
    const { status, message } = formatCloudinaryError(err);
    console.error("[upload] Delete failed:", message);
    return res.status(status).json({ error: message });
  }
});

router.use(handleMulterError);

export default router;
