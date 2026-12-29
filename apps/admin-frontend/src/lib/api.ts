import { resolveAdminApiUrl } from "@/lib/urls";

const TOKEN_KEY = "mgk_admin_token";

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token: string) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
}

export function redirectToLogin() {
  if (typeof window === "undefined") return;
  clearToken();
  if (!window.location.pathname.startsWith("/login")) {
    const next = `${window.location.pathname}${window.location.search}`;
    const target =
      next && next !== "/" ? `/login?next=${encodeURIComponent(next)}` : "/login";
    window.location.replace(target);
  }
}

export async function api<T = unknown>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const token = getToken();
  const headers: HeadersInit = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (token) {
    (headers as Record<string, string>)["Authorization"] = `Bearer ${token}`;
  }

  const res = await fetch(`${resolveAdminApiUrl()}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const isLoginRequest = path.startsWith("/api/auth/login");
    const msg = data.error || data.message || `Request failed (${res.status})`;
    if (!isLoginRequest && (res.status === 401 || (res.status === 403 && /admin/i.test(String(msg))))) {
      redirectToLogin();
    }
    throw new Error(msg);
  }
  return data as T;
}

export type UploadedImageResult = {
  url: string;
  secure_url: string;
  public_id: string;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
};

export function uploadImageWithProgress(
  file: File,
  onProgress?: (percent: number) => void
): Promise<UploadedImageResult> {
  const token = getToken();
  if (!token) {
    redirectToLogin();
    return Promise.reject(new Error("Not authenticated"));
  }

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const formData = new FormData();
    formData.append("file", file);

    xhr.open("POST", `${resolveAdminApiUrl()}/api/upload`);
    xhr.setRequestHeader("Authorization", `Bearer ${token}`);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) {
        onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)));
      }
    };

    xhr.onload = () => {
      let data: Record<string, unknown> = {};
      try {
        data = JSON.parse(xhr.responseText || "{}");
      } catch {
        data = {};
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        const secureUrl = String(data.secure_url || data.url || "");
        const publicId = String(data.public_id || "");
        if (!secureUrl) {
          reject(new Error("Upload completed without returning an image URL."));
          return;
        }
        resolve({
          url: secureUrl,
          secure_url: secureUrl,
          public_id: publicId,
          width: typeof data.width === "number" ? data.width : undefined,
          height: typeof data.height === "number" ? data.height : undefined,
          format: typeof data.format === "string" ? data.format : undefined,
          bytes: typeof data.bytes === "number" ? data.bytes : undefined,
        });
        return;
      }
      if (xhr.status === 401) {
        redirectToLogin();
      }
      reject(
        new Error(
          typeof data.error === "string"
            ? data.error
            : typeof data.message === "string"
              ? data.message
              : `Upload failed (${xhr.status})`
        )
      );
    };

    xhr.onerror = () => {
      reject(new Error("Network error while uploading image. Please try again."));
    };

    xhr.send(formData);
  });
}

export async function uploadImage(file: File): Promise<UploadedImageResult> {
  return uploadImageWithProgress(file);
}

export async function deleteUploadedImage(
  publicId: string
): Promise<{ ok: boolean; status: string; message?: string }> {
  return api<{ ok: boolean; status: string; message?: string }>("/api/upload", {
    method: "DELETE",
    body: JSON.stringify({ public_id: publicId }),
  });
}

export function formatINR(n: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0);
}

export function formatINRPrecise(n: number) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0);
}
