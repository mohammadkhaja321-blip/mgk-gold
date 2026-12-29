"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import {
  X,
  Plus,
  Film,
  ImageIcon,
  GripVertical,
  UploadCloud,
  Star,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { deleteUploadedImage, uploadImageWithProgress } from "@/lib/api";

export type MediaItem = {
  id?: string;
  url: string;
  public_id?: string | null;
  media_type: "image" | "video";
  sort_order: number;
  is_primary?: boolean;
  /** True only for assets uploaded during this unsaved editing session */
  _newlyUploaded?: boolean;
};

type UploadJob = {
  localId: string;
  file: File;
  previewUrl: string;
  progress: number;
  status: "uploading" | "error";
  error?: string;
  replaceIndex?: number;
};

type Props = {
  items: MediaItem[];
  onChange: (items: MediaItem[]) => void;
  onUploadingChange?: (uploading: boolean) => void;
  max?: number;
};

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_TYPES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp"]);

function detectMediaType(url: string): "image" | "video" {
  const lower = url.toLowerCase();
  if (
    lower.endsWith(".mp4") ||
    lower.endsWith(".webm") ||
    lower.endsWith(".mov") ||
    lower.endsWith(".ogg") ||
    lower.includes("video") ||
    lower.includes("youtube.com") ||
    lower.includes("youtu.be") ||
    lower.includes("vimeo.com")
  ) {
    return "video";
  }
  return "image";
}

function validateClientFile(file: File): string | null {
  const lowerName = file.name.toLowerCase();
  const validExt = /\.(jpe?g|png|webp)$/.test(lowerName);
  if (!ALLOWED_TYPES.has(file.type.toLowerCase()) && !validExt) {
    return `"${file.name}": Only JPG, JPEG, PNG, and WEBP images are allowed.`;
  }
  if (file.size <= 0) {
    return `"${file.name}": File is empty.`;
  }
  if (file.size > MAX_FILE_SIZE_BYTES) {
    return `"${file.name}": Exceeds the 5 MB limit (${(file.size / 1024 / 1024).toFixed(1)} MB).`;
  }
  return null;
}

function normalizeItems(list: MediaItem[]): MediaItem[] {
  const hasPrimaryImage = list.some((i) => i.is_primary && i.media_type === "image");
  const fallbackPrimaryIdx = list.findIndex((i) => i.media_type === "image");
  return list.map((item, idx) => ({
    ...item,
    sort_order: idx,
    is_primary: hasPrimaryImage
      ? Boolean(item.is_primary && item.media_type === "image")
      : idx === fallbackPrimaryIdx,
  }));
}

export default function MediaGalleryInput({
  items,
  onChange,
  onUploadingChange,
  max = 10,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const replaceInputRef = useRef<HTMLInputElement>(null);
  const replaceTargetRef = useRef<number | null>(null);
  const itemsRef = useRef<MediaItem[]>(items);
  const previewUrlsRef = useRef<Set<string>>(new Set());

  const [newUrl, setNewUrl] = useState("");
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [jobs, setJobs] = useState<UploadJob[]>([]);
  const [notice, setNotice] = useState<{ type: "success" | "error"; text: string } | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const activeUploadCount = jobs.filter((j) => j.status === "uploading").length;
  useEffect(() => {
    onUploadingChange?.(activeUploadCount > 0);
  }, [activeUploadCount, onUploadingChange]);

  useEffect(() => {
    const urls = previewUrlsRef.current;
    return () => {
      for (const url of urls) {
        URL.revokeObjectURL(url);
      }
      urls.clear();
    };
  }, []);

  function commitItems(next: MediaItem[]) {
    const normalized = normalizeItems(next);
    itemsRef.current = normalized;
    onChange(normalized);
  }

  function revokePreview(previewUrl: string) {
    if (previewUrlsRef.current.has(previewUrl)) {
      URL.revokeObjectURL(previewUrl);
      previewUrlsRef.current.delete(previewUrl);
    }
  }

  async function runUploadJob(job: UploadJob) {
    try {
      const uploaded = await uploadImageWithProgress(job.file, (percent) => {
        setJobs((prev) =>
          prev.map((j) =>
            j.localId === job.localId ? { ...j, progress: percent } : j
          )
        );
      });

      const current = [...itemsRef.current];
      if (
        typeof job.replaceIndex === "number" &&
        job.replaceIndex >= 0 &&
        job.replaceIndex < current.length
      ) {
        const prevItem = current[job.replaceIndex];
        // Clean up an unsaved newly uploaded image immediately; DB-persisted old assets are cleaned up AFTER product save!
        if (prevItem._newlyUploaded && prevItem.public_id) {
          void deleteUploadedImage(prevItem.public_id).catch(() => null);
        }
        current[job.replaceIndex] = {
          url: uploaded.secure_url,
          public_id: uploaded.public_id,
          media_type: "image",
          sort_order: job.replaceIndex,
          is_primary: prevItem.is_primary,
          _newlyUploaded: true,
        };
        commitItems(current);
        setNotice({ type: "success", text: `Replaced image with "${job.file.name}". Save product to persist.` });
      } else {
        const exists = current.some((i) => i.url === uploaded.secure_url);
        if (!exists) {
          commitItems([
            ...current,
            {
              url: uploaded.secure_url,
              public_id: uploaded.public_id,
              media_type: "image",
              sort_order: current.length,
              is_primary: current.filter((i) => i.media_type === "image").length === 0,
              _newlyUploaded: true,
            },
          ]);
        }
        setNotice({ type: "success", text: `Uploaded "${job.file.name}" to Cloudinary.` });
      }

      revokePreview(job.previewUrl);
      setJobs((prev) => prev.filter((j) => j.localId !== job.localId));
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Upload failed.";
      setJobs((prev) =>
        prev.map((j) =>
          j.localId === job.localId
            ? { ...j, status: "error", error: msg }
            : j
        )
      );
      setNotice({ type: "error", text: `Failed to upload "${job.file.name}": ${msg}` });
    }
  }

  function handleFiles(fileList: FileList | File[], replaceIndex?: number) {
    setNotice(null);
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const errors: string[] = [];
    const availableSlots =
      typeof replaceIndex === "number"
        ? 1
        : Math.max(0, max - itemsRef.current.length - jobs.filter((j) => j.status === "uploading").length);

    if (availableSlots <= 0) {
      setNotice({ type: "error", text: `Maximum of ${max} media items reached.` });
      return;
    }

    const accepted = files.slice(0, availableSlots);
    if (files.length > availableSlots) {
      errors.push(`Only ${availableSlots} more image(s) allowed (max ${max}).`);
    }

    const newJobs: UploadJob[] = [];
    for (const file of accepted) {
      const err = validateClientFile(file);
      if (err) {
        errors.push(err);
        continue;
      }
      const previewUrl = URL.createObjectURL(file);
      previewUrlsRef.current.add(previewUrl);
      newJobs.push({
        localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        previewUrl,
        progress: 0,
        status: "uploading",
        replaceIndex,
      });
    }

    if (errors.length > 0) {
      setNotice({ type: "error", text: errors.join(" ") });
    }
    if (newJobs.length === 0) return;

    setJobs((prev) => [...prev, ...newJobs]);
    for (const job of newJobs) {
      void runUploadJob(job);
    }
  }

  function retryJob(localId: string) {
    const job = jobs.find((j) => j.localId === localId);
    if (!job) return;
    const retried: UploadJob = { ...job, progress: 0, status: "uploading", error: undefined };
    setJobs((prev) => prev.map((j) => (j.localId === localId ? retried : j)));
    void runUploadJob(retried);
  }

  function dismissJob(localId: string) {
    const job = jobs.find((j) => j.localId === localId);
    if (job) revokePreview(job.previewUrl);
    setJobs((prev) => prev.filter((j) => j.localId !== localId));
  }

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files?.length) {
      handleFiles(e.dataTransfer.files);
    }
  }

  function addUrlItem() {
    const url = newUrl.trim();
    if (!url || itemsRef.current.length >= max) return;
    if (itemsRef.current.some((i) => i.url === url)) {
      setNotice({ type: "error", text: "This URL is already added." });
      return;
    }
    const mediaType = detectMediaType(url);
    commitItems([
      ...itemsRef.current,
      {
        url,
        media_type: mediaType,
        sort_order: itemsRef.current.length,
        is_primary:
          mediaType === "image" &&
          itemsRef.current.filter((i) => i.media_type === "image").length === 0,
      },
    ]);
    setNewUrl("");
    setNotice(null);
  }

  function removeItem(index: number) {
    const target = itemsRef.current[index];
    const updated = itemsRef.current.filter((_, i) => i !== index);
    commitItems(updated);

    // If this asset was uploaded in this unsaved session and isn't saved in DB yet, delete it safely now.
    if (target?._newlyUploaded && target.public_id) {
      void deleteUploadedImage(target.public_id).catch(() => null);
    }
  }

  function setPrimary(index: number) {
    const target = itemsRef.current[index];
    if (!target || target.media_type !== "image") return;
    const reordered = [...itemsRef.current];
    const [picked] = reordered.splice(index, 1);
    reordered.unshift({ ...picked, is_primary: true });
    commitItems(
      reordered.map((item, idx) => ({
        ...item,
        sort_order: idx,
        is_primary: idx === 0,
      }))
    );
  }

  function moveItem(from: number, to: number) {
    if (to < 0 || to >= itemsRef.current.length) return;
    const updated = [...itemsRef.current];
    const [moved] = updated.splice(from, 1);
    updated.splice(to, 0, moved);
    commitItems(updated);
  }

  function toggleType(index: number) {
    const updated = [...itemsRef.current];
    updated[index] = {
      ...updated[index],
      media_type: updated[index].media_type === "image" ? "video" : "image",
      is_primary:
        updated[index].media_type === "image" ? false : updated[index].is_primary,
    };
    commitItems(updated);
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <label className="text-sm font-medium">
          Product images &amp; media ({items.length}/{max})
        </label>
        <button
          type="button"
          className="text-xs underline opacity-60 hover:opacity-100 cursor-pointer"
          onClick={() => setShowUrlInput((v) => !v)}
        >
          {showUrlInput ? "Hide URL input" : "+ Add video or external URL"}
        </button>
      </div>

      {/* Drag & drop automatic Cloudinary upload zone */}
      {items.length < max && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
            isDragging
              ? "border-[var(--color-brass-500)] bg-[#fffaf0]"
              : "border-[#d9d3c6] bg-[#faf9f6]"
          }`}
        >
          <UploadCloud className="w-7 h-7 mx-auto mb-2 text-[var(--color-brass-600)]" />
          <p className="text-sm font-medium">
            Drag &amp; drop product images here, or{" "}
            <button
              type="button"
              className="text-[var(--color-brass-700)] underline font-semibold cursor-pointer"
              onClick={() => fileInputRef.current?.click()}
            >
              browse files
            </button>
          </p>
          <p className="text-xs opacity-55 mt-1">
            JPG, JPEG, PNG, or WEBP · Max 5 MB per image · Uploads automatically to Cloudinary (signed)
          </p>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              if (e.target.files) handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const targetIdx = replaceTargetRef.current;
              replaceTargetRef.current = null;
              if (e.target.files && targetIdx !== null) {
                handleFiles(e.target.files, targetIdx);
              }
              e.target.value = "";
            }}
          />
        </div>
      )}

      {/* Status notice */}
      {notice && (
        <div
          role="status"
          className={`flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium border ${
            notice.type === "success"
              ? "bg-[#ecfdf3] text-[var(--color-success)] border-[#abefc6]"
              : "bg-[#fef3f2] text-[var(--color-danger)] border-[#fecdca]"
          }`}
        >
          {notice.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 flex-shrink-0" />
          )}
          <span className="flex-1">{notice.text}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="opacity-60 hover:opacity-100 cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active / failed upload jobs */}
      {jobs.length > 0 && (
        <div className="space-y-2">
          {jobs.map((job) => (
            <div
              key={job.localId}
              className="flex items-center gap-3 rounded-lg border border-[#e4e0d6] bg-white p-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={job.previewUrl}
                alt=""
                className="w-12 h-12 rounded-md object-cover flex-shrink-0 border border-black/10"
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-medium truncate">{job.file.name}</p>
                  <span className="text-xs opacity-65 flex-shrink-0">
                    {job.status === "uploading" ? `${job.progress}%` : "Failed"}
                  </span>
                </div>
                {job.status === "uploading" ? (
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-black/10 overflow-hidden">
                    <div
                      className="h-full bg-[var(--color-brass-500)] transition-all duration-150"
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>
                ) : (
                  <p className="text-xs text-[var(--color-danger)] mt-0.5 truncate">
                    {job.error || "Upload failed"}
                  </p>
                )}
              </div>
              {job.status === "uploading" ? (
                <Loader2 className="w-4 h-4 animate-spin text-[var(--color-brass-600)] flex-shrink-0" />
              ) : (
                <div className="flex items-center gap-1 flex-shrink-0">
                  <button
                    type="button"
                    className="btn btn-ghost text-xs px-2 py-1"
                    onClick={() => retryJob(job.localId)}
                  >
                    <RefreshCw className="w-3 h-3" /> Retry
                  </button>
                  <button
                    type="button"
                    className="p-1 rounded hover:bg-red-50 text-red-500 cursor-pointer"
                    onClick={() => dismissJob(job.localId)}
                    title="Dismiss"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Uploaded / existing product media items */}
      {items.length > 0 && (
        <div className="space-y-2">
          {items.map((item, index) => (
            <div
              key={`${item.url}-${index}`}
              className={`flex items-center gap-2 rounded-lg border p-2 bg-white ${
                item.is_primary ? "border-[var(--color-brass-500)] bg-[#fffdf7]" : "border-black/10"
              }`}
            >
              <div className="flex flex-col gap-0.5">
                <button
                  type="button"
                  className="text-xs opacity-40 hover:opacity-100 disabled:opacity-20 cursor-pointer"
                  onClick={() => moveItem(index, index - 1)}
                  disabled={index === 0}
                  title="Move up"
                >
                  ▲
                </button>
                <GripVertical className="w-3 h-3 opacity-30" />
                <button
                  type="button"
                  className="text-xs opacity-40 hover:opacity-100 disabled:opacity-20 cursor-pointer"
                  onClick={() => moveItem(index, index + 1)}
                  disabled={index === items.length - 1}
                  title="Move down"
                >
                  ▼
                </button>
              </div>

              {/* Thumbnail preview */}
              <div className="w-14 h-14 rounded-md overflow-hidden bg-black/5 flex-shrink-0 flex items-center justify-center relative">
                {item.media_type === "video" ? (
                  <Film className="w-6 h-6 opacity-40" />
                ) : item.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={item.url}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <ImageIcon className="w-6 h-6 opacity-40" />
                )}
              </div>

              {/* Info */}
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {item.is_primary && item.media_type === "image" && (
                    <span className="badge badge-warn">Main</span>
                  )}
                  {item.public_id ? (
                    <span className="badge badge-ok">Cloudinary</span>
                  ) : null}
                </div>
                <p className="text-xs text-black/50 truncate mt-0.5">
                  {item.public_id || item.url}
                </p>
              </div>

              {/* Actions */}
              <div className="flex items-center gap-1 flex-wrap justify-end">
                {item.media_type === "image" && !item.is_primary && (
                  <button
                    type="button"
                    className="text-xs px-2 py-1 rounded border border-[#d9d3c6] hover:bg-[#fffaf0] flex items-center gap-1 cursor-pointer"
                    onClick={() => setPrimary(index)}
                    title="Set as main product image"
                  >
                    <Star className="w-3 h-3" /> Main
                  </button>
                )}
                {item.media_type === "image" && (
                  <button
                    type="button"
                    className="text-xs px-2 py-1 rounded border border-[#d9d3c6] hover:bg-black/5 cursor-pointer"
                    onClick={() => {
                      replaceTargetRef.current = index;
                      replaceInputRef.current?.click();
                    }}
                    title="Replace image"
                  >
                    Replace
                  </button>
                )}
                <button
                  type="button"
                  className={`text-xs px-2 py-1 rounded font-medium cursor-pointer ${
                    item.media_type === "video"
                      ? "bg-purple-100 text-purple-700"
                      : "bg-blue-100 text-blue-700"
                  }`}
                  onClick={() => toggleType(index)}
                  title="Toggle image/video"
                >
                  {item.media_type === "video" ? "Video" : "Image"}
                </button>
                <button
                  type="button"
                  className="p-1 rounded hover:bg-red-50 text-red-500 cursor-pointer"
                  onClick={() => removeItem(index)}
                  title="Remove"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Optional manual URL / video input */}
      {showUrlInput && items.length < max && (
        <div className="flex gap-2">
          <input
            className="field flex-1"
            placeholder="Paste image or video URL (e.g. .mp4, .webm)…"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addUrlItem();
              }
            }}
          />
          <button
            type="button"
            className="btn btn-ghost"
            onClick={addUrlItem}
            disabled={!newUrl.trim()}
          >
            <Plus className="w-4 h-4" />
            Add URL
          </button>
        </div>
      )}
    </div>
  );
}
