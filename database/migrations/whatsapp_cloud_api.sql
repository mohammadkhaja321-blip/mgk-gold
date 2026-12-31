-- =====================================================================
-- MGK GOLD COVERING — WhatsApp Cloud API (Admin Inbox, Messaging, Templates & Webhooks)
-- =====================================================================
-- Migration: database/migrations/whatsapp_cloud_api.sql
-- Status: READY FOR REVIEW (additive, idempotent — safe to re-run)
--
-- Security:
--   - All tables have Row Level Security (RLS) enabled with NO anon/customer policies.
--   - Access is strictly via server-side service_role in apps/admin-backend.
--   - Access tokens, app secrets, and verify tokens are NEVER stored in plaintext
--     in these tables; they are supplied exclusively via backend environment variables
--     (WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_VERIFY_TOKEN).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================
-- 1. WHATSAPP BUSINESS ACCOUNTS (Metadata Only — No Secrets)
-- ============================================
CREATE TABLE IF NOT EXISTS public.whatsapp_accounts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  phone_number_id TEXT NOT NULL UNIQUE,
  waba_id TEXT,
  display_phone_number TEXT,
  verified_name TEXT,
  business_name TEXT NOT NULL DEFAULT 'MGK Gold Covering',
  api_version TEXT NOT NULL DEFAULT 'v23.0',
  quality_rating TEXT,
  messaging_limit_tier TEXT,
  code_verification_status TEXT,
  is_active BOOLEAN NOT NULL DEFAULT true,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  last_webhook_at TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  last_error_code TEXT,
  last_error_message TEXT,
  last_error_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_whatsapp_accounts_single_primary
  ON public.whatsapp_accounts (is_primary)
  WHERE is_primary = true AND is_active = true;

-- ============================================
-- 2. CONVERSATIONS
-- ============================================
CREATE TABLE IF NOT EXISTS public.whatsapp_conversations (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  customer_phone TEXT NOT NULL,
  customer_name TEXT,
  user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  closed_by_agent BOOLEAN NOT NULL DEFAULT false,
  unread_count INTEGER NOT NULL DEFAULT 0 CHECK (unread_count >= 0),
  last_inbound_at TIMESTAMPTZ,
  last_outbound_at TIMESTAMPTZ,
  session_expires_at TIMESTAMPTZ,
  last_message_at TIMESTAMPTZ,
  last_message_preview TEXT,
  last_message_direction TEXT CHECK (last_message_direction IS NULL OR last_message_direction IN ('incoming', 'outgoing', 'echo')),
  needs_attention BOOLEAN NOT NULL DEFAULT false,
  opted_out BOOLEAN NOT NULL DEFAULT false,
  tags TEXT[] NOT NULL DEFAULT '{}'::text[],
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, customer_phone)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_account_last_msg
  ON public.whatsapp_conversations (account_id, last_message_at DESC NULLS LAST);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_phone
  ON public.whatsapp_conversations (customer_phone);

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_unread
  ON public.whatsapp_conversations (account_id, unread_count DESC)
  WHERE unread_count > 0;

CREATE INDEX IF NOT EXISTS idx_whatsapp_conversations_user
  ON public.whatsapp_conversations (user_id)
  WHERE user_id IS NOT NULL;

-- ============================================
-- 3. MESSAGES
-- ============================================
CREATE TABLE IF NOT EXISTS public.whatsapp_messages (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  conversation_id UUID NOT NULL REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  account_id UUID NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  wamid TEXT UNIQUE,
  direction TEXT NOT NULL CHECK (direction IN ('incoming', 'outgoing', 'echo')),
  msg_type TEXT NOT NULL DEFAULT 'text' CHECK (msg_type IN (
    'text', 'template', 'image', 'video', 'audio', 'document',
    'interactive', 'button', 'location', 'contacts', 'sticker', 'order', 'unknown'
  )),
  template_name TEXT,
  template_category TEXT,
  content JSONB NOT NULL DEFAULT '{}'::jsonb,
  body_text TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN (
    'pending', 'sent', 'delivered', 'read', 'failed', 'received'
  )),
  error_code TEXT,
  error_message TEXT,
  raw_payload JSONB,
  sent_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  read_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_conversation_created
  ON public.whatsapp_messages (conversation_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_wamid
  ON public.whatsapp_messages (wamid)
  WHERE wamid IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_whatsapp_messages_status
  ON public.whatsapp_messages (status, created_at DESC);

-- ============================================
-- 4. MESSAGE TEMPLATES
-- ============================================
CREATE TABLE IF NOT EXISTS public.whatsapp_templates (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  account_id UUID NOT NULL REFERENCES public.whatsapp_accounts(id) ON DELETE CASCADE,
  meta_template_id TEXT,
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en_US',
  category TEXT NOT NULL CHECK (category IN ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  local_status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (local_status IN ('DRAFT', 'SUBMITTED', 'ARCHIVED')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN (
    'DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'PAUSED', 'DISABLED', 'IN_APPEAL', 'PENDING_DELETION'
  )),
  components JSONB NOT NULL DEFAULT '[]'::jsonb,
  header_text TEXT,
  body_text TEXT,
  footer_text TEXT,
  variable_count INTEGER NOT NULL DEFAULT 0 CHECK (variable_count >= 0),
  rejection_reason TEXT,
  quality_score JSONB,
  is_archived BOOLEAN NOT NULL DEFAULT false,
  archived_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  approved_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_id, name, language)
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_templates_account_status
  ON public.whatsapp_templates (account_id, status)
  WHERE is_archived = false;

CREATE INDEX IF NOT EXISTS idx_whatsapp_templates_meta_id
  ON public.whatsapp_templates (meta_template_id)
  WHERE meta_template_id IS NOT NULL;

-- ============================================
-- 5. WEBHOOK EVENT LOGS (Audit + Deduplication)
-- ============================================
CREATE TABLE IF NOT EXISTS public.whatsapp_webhook_logs (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  event_type TEXT NOT NULL,
  phone_number_id TEXT,
  waba_id TEXT,
  wamid TEXT,
  dedupe_key TEXT UNIQUE,
  signature_valid BOOLEAN NOT NULL DEFAULT false,
  processing_status TEXT NOT NULL DEFAULT 'received' CHECK (
    processing_status IN ('received', 'processed', 'duplicate', 'ignored', 'failed')
  ),
  error_message TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_whatsapp_webhook_logs_received
  ON public.whatsapp_webhook_logs (received_at DESC);

CREATE INDEX IF NOT EXISTS idx_whatsapp_webhook_logs_status
  ON public.whatsapp_webhook_logs (processing_status, received_at DESC);

-- ============================================
-- 6. UPDATED_AT TRIGGERS (reuses public.update_updated_at() from schema.sql)
-- ============================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'whatsapp_accounts',
    'whatsapp_conversations',
    'whatsapp_templates'
  ])
  LOOP
    EXECUTE format('
      DROP TRIGGER IF EXISTS update_%I_updated_at ON public.%I;
      CREATE TRIGGER update_%I_updated_at
        BEFORE UPDATE ON public.%I
        FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
    ', t, t, t, t);
  END LOOP;
END;
$$;

-- ============================================
-- 7. STRICT ROW LEVEL SECURITY (Internal Admin Tables Only)
-- ============================================
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN SELECT unnest(ARRAY[
    'whatsapp_accounts',
    'whatsapp_conversations',
    'whatsapp_messages',
    'whatsapp_templates',
    'whatsapp_webhook_logs'
  ])
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY;', t);
  END LOOP;
END;
$$;
