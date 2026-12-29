"use client";

import { useRef, useState } from "react";
import { uploadImageWithProgress } from "@/lib/api";

type Props = {
  value: string;
  onChange: (url: string, publicId?: string) => void;
};

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

export default function ImageUpload({ value, onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!ALLOWED_TYPES.has(file.type.toLowerCase())) {
      setError("Only JPG, JPEG, PNG, and WEBP images are allowed.");
      return;
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      setError("Image exceeds the 5 MB size limit.");
      return;
    }
    setError("");
    setProgress(0);
    setUploading(true);
    try {
      const { secure_url, public_id } = await uploadImageWithProgress(file, setProgress);
      onChange(secure_url, public_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setUploading(false);
      setProgress(0);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-2">
      <label className="text-sm font-medium">Product image</label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-ghost"
          disabled={uploading}
          onClick={() => inputRef.current?.click()}
        >
          {uploading ? `Uploading ${progress}%…` : "Upload to Cloudinary"}
        </button>
        <input
          ref={inputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <input
          className="field flex-1 min-w-[200px]"
          placeholder="Or paste an image URL"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}
      {value ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt="Product preview"
          className="mt-2 h-28 w-28 rounded-lg object-cover border border-black/10"
        />
      ) : null}
    </div>
  );
}
