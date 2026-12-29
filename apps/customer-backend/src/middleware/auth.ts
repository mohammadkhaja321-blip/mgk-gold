import { Request, Response, NextFunction } from "express";
import { createUserClient, createServiceClient } from "../lib/supabase";

export interface AuthUser {
  id: string;
  email?: string;
  role?: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      accessToken?: string;
    }
  }
}

export async function optionalAuth(
  req: Request,
  _res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return next();

  const token = header.slice(7);
  try {
    const supabase = createUserClient(token);
    const { data, error } = await supabase.auth.getUser();
    if (!error && data.user) {
      req.accessToken = token;
      req.user = { id: data.user.id, email: data.user.email };
    }
  } catch {
    // ignore — treat as anonymous
  }
  next();
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    return res.status(401).json({ error: "Authentication required" });
  }

  const token = header.slice(7);
  try {
    const supabase = createUserClient(token);
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    const service = createServiceClient();
    const { data: profile } = await service
      .from("profiles")
      .select("role")
      .eq("id", data.user.id)
      .maybeSingle();

    req.accessToken = token;
    req.user = {
      id: data.user.id,
      email: data.user.email,
      role: profile?.role || "customer",
    };
    next();
  } catch (err) {
    console.error("Auth error:", err);
    return res.status(401).json({ error: "Authentication failed" });
  }
}
