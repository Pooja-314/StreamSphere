import type { Request } from "express";
import { prisma, json, type Db } from "./db";

export function audit(req: Request | null, action: string, entityType: string, entityId?: string | null, metadata?: unknown, db: Db = prisma) {
  return db.auditLog.create({
    data: { actorId: req?.user?.id ?? null, action, entityType, entityId: entityId ?? null, metadata: json.str(metadata), requestId: req?.id ? String(req.id) : null },
  });
}
