import { prisma } from "../prisma";
import { logger } from "../logger";

export interface AuditEventInput {
  userId?: string | null;
  actorType?: "USER" | "SYSTEM" | "AI" | "WEBHOOK";
  action: string;
  resource: string;
  resourceId?: string | null;
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}

export async function recordAuditLog(input: AuditEventInput): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        userId: input.userId ?? null,
        actorType: input.actorType ?? "SYSTEM",
        action: input.action,
        resource: input.resource,
        resourceId: input.resourceId ?? null,
        detailsJson: (input.details ?? {}) as object,
        ipAddress: input.ipAddress ?? null,
      },
    });
  } catch (err) {
    logger.warn("audit", "Failed to write audit log", {
      action: input.action,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * PDPA Data Deletion Request: deletes or anonymizes all personal data for a customer
 * scoped strictly by (pageId, psid) or customerId.
 */
export async function deleteCustomerDataPdpa(
  customerId: string,
  requestedByUserId?: string
): Promise<{ deleted: boolean; customerId: string }> {
  const existing = await prisma.messengerCustomer.findUnique({
    where: { id: customerId },
    select: { id: true, pageId: true },
  });

  if (!existing) {
    return { deleted: false, customerId };
  }

  await prisma.$transaction(async (tx) => {
    await tx.customerPreference.deleteMany({ where: { customerId } });
    await tx.customerConsent.deleteMany({ where: { customerId } });
    await tx.productRecommendation.deleteMany({ where: { customerId } });
    await tx.conversation.deleteMany({ where: { customerId } });
    await tx.messengerCustomer.delete({ where: { id: customerId } });
  });

  await recordAuditLog({
    userId: requestedByUserId,
    actorType: requestedByUserId ? "USER" : "SYSTEM",
    action: "PDPA_CUSTOMER_DATA_DELETED",
    resource: "MessengerCustomer",
    resourceId: customerId,
    details: { pageId: existing.pageId },
  });

  return { deleted: true, customerId };
}

/**
 * Enforce Data Retention Policy: remove expired customer records.
 */
export async function enforceDataRetention(): Promise<number> {
  const now = new Date();
  const expired = await prisma.messengerCustomer.findMany({
    where: { retentionExpiresAt: { lt: now } },
    select: { id: true },
  });

  for (const cust of expired) {
    await deleteCustomerDataPdpa(cust.id);
  }

  return expired.length;
}
