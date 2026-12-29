import { Request, Response, NextFunction } from "express";
import { createUserClient, createServiceClient } from "../lib/supabase";

export interface AuthUser {
  id: string;
  email?: string;
  role: "admin" | "manager" | "customer";
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      accessToken?: string;
    }
  }
}

export async function requireAdmin(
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

    const role = (profile?.role || "customer") as AuthUser["role"];
    if (role !== "admin" && role !== "manager") {
      return res.status(403).json({ error: "Admin access required" });
    }

    req.accessToken = token;
    req.user = { id: data.user.id, email: data.user.email, role };
    next();
  } catch (err) {
    console.error("Admin auth error:", err);
    return res.status(401).json({ error: "Authentication failed" });
  }
}
