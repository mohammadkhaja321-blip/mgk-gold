"use client";

import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminShell from "@/components/AdminShell";
import { api, getToken } from "@/lib/api";

type PaymentPromotion = {
  enabled: boolean;
  discount_type: "percentage" | "fixed";
  discount_value: number;
  display_text: string;
};

const EMPTY: PaymentPromotion = {
  enabled: false,
  discount_type: "percentage",
  discount_value: 0,
  display_text: "",
};

export default function PaymentSettingsPage() {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!getToken()) {
      router.replace("/login");
      return;
    }
    api<PaymentPromotion>("/api/payment-settings/razorpay")
      .then((settings) => setForm({ ...EMPTY, ...settings }))
      .catch((err) => setError(err.message));
  }, [router]);

  async function onSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    setError("");
    try {
      await api("/api/payment-settings/razorpay", {
        method: "PATCH",
        body: JSON.stringify({ ...form, discount_value: Number(form.discount_value) }),
      });
      setMessage("Razorpay offer saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AdminShell>
      <div className="mb-6">
        <h1 className="text-2xl font-bold" style={{ fontFamily: "var(--font-display)" }}>
          Payment offers
        </h1>
        <p className="text-sm opacity-60">Control the Razorpay discount shown at checkout.</p>
      </div>

      {error && <p className="badge badge-danger mb-4">{error}</p>}
      {message && <p className="badge badge-ok mb-4">{message}</p>}

      <form onSubmit={onSave} className="card max-w-2xl grid gap-4">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input
            type="checkbox"
            checked={form.enabled}
            onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
          />
          Enable Razorpay discount
        </label>

        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className="text-sm font-medium">Discount type</label>
            <select
              className="field mt-1"
              value={form.discount_type}
              onChange={(e) =>
                setForm({ ...form, discount_type: e.target.value as PaymentPromotion["discount_type"] })
              }
            >
              <option value="percentage">Percentage</option>
              <option value="fixed">Fixed amount (₹)</option>
            </select>
          </div>
          <div>
            <label className="text-sm font-medium">Discount value</label>
            <input
              className="field mt-1"
              type="number"
              min="0"
              step="0.01"
              max={form.discount_type === "percentage" ? "100" : undefined}
              required
              value={form.discount_value}
              onChange={(e) => setForm({ ...form, discount_value: Number(e.target.value) })}
            />
          </div>
        </div>

        <div>
          <label className="text-sm font-medium">Checkout popup text</label>
          <textarea
            className="field mt-1 min-h-[100px]"
            value={form.display_text}
            onChange={(e) => setForm({ ...form, display_text: e.target.value })}
            placeholder="Pay securely with Razorpay and get an instant discount."
          />
        </div>

        <button className="btn btn-primary w-fit" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save offer"}
        </button>
      </form>
    </AdminShell>
  );
}