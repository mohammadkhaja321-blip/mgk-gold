-- Phone OTP storage for MGK (SMSLocal / development providers)
-- Run in Supabase SQL Editor.

CREATE TABLE IF NOT EXISTS public.phone_otps (
  phone text PRIMARY KEY,
  code_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0,
  send_count int NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now(),
  last_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_phone_otps_expires ON public.phone_otps (expires_at);

-- Helpful for phone login lookups
CREATE UNIQUE INDEX IF NOT EXISTS profiles_phone_unique
  ON public.profiles (phone)
  WHERE phone IS NOT NULL AND phone <> '';

ALTER TABLE public.phone_otps ENABLE ROW LEVEL SECURITY;

-- No public policies — service role only
DROP POLICY IF EXISTS "No public access to phone_otps" ON public.phone_otps;
