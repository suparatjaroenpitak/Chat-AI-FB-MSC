import crypto from "crypto";

export interface ParsedWebhookItem {
  idempotencyKey: string;
  pageId: string;
  eventType: string;
  isEcho: boolean;
  payload: Record<string, unknown>;
}

export function extractWebhookItems(body: {
  object: string;
  entry: Array<{
    id: string;
    time?: number;
    messaging?: Array<Record<string, unknown>>;
    changes?: Array<Record<string, unknown>>;
  }>;
}): ParsedWebhookItem[] {
  const items: ParsedWebhookItem[] = [];

  for (const entry of body.entry) {
    const pageId = entry.id;

    // 1. Messenger events
    if (Array.isArray(entry.messaging)) {
      for (const ev of entry.messaging) {
        const msg = ev.message as Record<string, unknown> | undefined;
        const postback = ev.postback as Record<string, unknown> | undefined;
        const delivery = ev.delivery as Record<string, unknown> | undefined;
        const read = ev.read as Record<string, unknown> | undefined;
        const referral = ev.referral as Record<string, unknown> | undefined;
        const sender = ev.sender as { id?: string } | undefined;
        const ts = String(ev.timestamp ?? entry.time ?? Date.now());

        const isEcho = Boolean(msg?.is_echo) || sender?.id === pageId;
        let eventType = "unknown";
        let uniqueSeed = `${pageId}:${sender?.id ?? "unknown"}:${ts}`;

        if (msg) {
          eventType = isEcho ? "message_echoes" : "messages";
          uniqueSeed = typeof msg.mid === "string" ? `mid:${msg.mid}` : `${uniqueSeed}:msg`;
        } else if (postback) {
          eventType = "messaging_postbacks";
          uniqueSeed = `${uniqueSeed}:pb:${String(postback.payload ?? "")}`;
        } else if (delivery) {
          eventType = "message_deliveries";
          uniqueSeed = `${uniqueSeed}:del:${String(delivery.watermark ?? "")}`;
        } else if (read) {
          eventType = "message_reads";
          uniqueSeed = `${uniqueSeed}:read:${String(read.watermark ?? "")}`;
        } else if (referral) {
          eventType = "messaging_referrals";
          uniqueSeed = `${uniqueSeed}:ref:${String(referral.ref ?? "")}`;
        }

        const idempotencyKey = crypto.createHash("sha256").update(uniqueSeed).digest("hex");
        items.push({ idempotencyKey, pageId, eventType, isEcho, payload: ev });
      }
    }

    // 2. Feed / Comment events
    if (Array.isArray(entry.changes)) {
      for (const ch of entry.changes) {
        if (ch.field === "feed") {
          const val = ch.value as Record<string, unknown> | undefined;
          if (val?.item === "comment" && val?.verb === "add") {
            const commentId = String(val.comment_id ?? `${pageId}:${Date.now()}`);
            const from = val.from as { id?: string } | undefined;
            const isSelfComment = from?.id === pageId;
            const idempotencyKey = crypto
              .createHash("sha256")
              .update(`comment:${commentId}`)
              .digest("hex");
            items.push({
              idempotencyKey,
              pageId,
              eventType: "feed_comment",
              isEcho: isSelfComment,
              payload: val,
            });
          }
        }
      }
    }
  }

  return items;
}
