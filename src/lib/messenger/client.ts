import { z } from "zod";
import { getEnv } from "../env";
import { decryptSecret } from "../crypto";
import { logger } from "../logger";

export interface QuickReplyItem {
  title: string;
  payload: string;
}

export interface ProductCardElement {
  title: string;
  subtitle: string;
  imageUrl?: string;
  defaultActionUrl?: string;
  buttons: Array<
    | { type: "web_url"; title: string; url: string }
    | { type: "postback"; title: string; payload: string }
  >;
}

export interface MessengerSendResult {
  success: boolean;
  messageId?: string;
  mode: "OFFICIAL_META_API" | "SIMULATOR_MOCK";
  error?: string;
}

export interface MessengerAdapter {
  sendText(psid: string, text: string, quickReplies?: QuickReplyItem[]): Promise<MessengerSendResult>;
  sendImage(psid: string, imageUrl: string): Promise<MessengerSendResult>;
  sendProductCarousel(psid: string, elements: ProductCardElement[]): Promise<MessengerSendResult>;
  sendSenderAction(psid: string, action: "typing_on" | "typing_off" | "mark_seen"): Promise<MessengerSendResult>;
  sendPrivateReply(commentId: string, text: string): Promise<MessengerSendResult>;
  replyToComment(commentId: string, text: string): Promise<MessengerSendResult>;
  configureMessengerProfile(config: {
    getStartedPayload: string;
    greetingText: string;
    persistentMenu: Array<{ type: "postback" | "web_url"; title: string; payload?: string; url?: string }>;
  }): Promise<MessengerSendResult>;
  passThreadControl(psid: string, targetAppId: string, metadata?: string): Promise<MessengerSendResult>;
}

/**
 * Official Meta Graph API Messenger Platform Client (v21.0+)
 * Strictly uses official Meta Graph API endpoints. Never uses browser automation or unofficial APIs.
 */
export class OfficialMetaMessengerClient implements MessengerAdapter {
  private readonly pageId: string;
  private readonly accessToken: string;
  private readonly graphVersion: string;

  constructor(params: { pageId: string; accessToken: string; graphVersion?: string }) {
    this.pageId = params.pageId;
    this.accessToken = params.accessToken;
    this.graphVersion = params.graphVersion || getEnv().META_GRAPH_API_VERSION || "v21.0";
  }

  private get baseUrl(): string {
    return `https://graph.facebook.com/${this.graphVersion}`;
  }

  private async postGraph(path: string, body: Record<string, unknown>): Promise<MessengerSendResult> {
    const url = `${this.baseUrl}/${path}?access_token=${encodeURIComponent(this.accessToken)}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      const data = (await res.json()) as { message_id?: string; id?: string; error?: { message?: string } };
      if (!res.ok) {
        const errMsg = data.error?.message ?? `Meta Graph API HTTP ${res.status}`;
        logger.error("messenger-client", "Graph API error", { path, status: res.status, errMsg });
        return { success: false, mode: "OFFICIAL_META_API", error: errMsg };
      }

      return {
        success: true,
        messageId: data.message_id ?? data.id,
        mode: "OFFICIAL_META_API",
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error("messenger-client", "Graph API request failed", { path, error: msg });
      return { success: false, mode: "OFFICIAL_META_API", error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  async sendText(psid: string, text: string, quickReplies?: QuickReplyItem[]): Promise<MessengerSendResult> {
    const message: Record<string, unknown> = { text: text.slice(0, 2000) };
    if (quickReplies && quickReplies.length > 0) {
      message.quick_replies = quickReplies.slice(0, 13).map((qr) => ({
        content_type: "text",
        title: qr.title.slice(0, 20),
        payload: qr.payload.slice(0, 1000),
      }));
    }

    return this.postGraph(`${this.pageId}/messages`, {
      messaging_type: "RESPONSE",
      recipient: { id: psid },
      message,
    });
  }

  async sendImage(psid: string, imageUrl: string): Promise<MessengerSendResult> {
    return this.postGraph(`${this.pageId}/messages`, {
      messaging_type: "RESPONSE",
      recipient: { id: psid },
      message: {
        attachment: {
          type: "image",
          payload: { url: imageUrl, is_reusable: true },
        },
      },
    });
  }

  async sendProductCarousel(psid: string, elements: ProductCardElement[]): Promise<MessengerSendResult> {
    const formatted = elements.slice(0, 10).map((el) => ({
      title: el.title.slice(0, 80),
      subtitle: el.subtitle.slice(0, 80),
      ...(el.imageUrl ? { image_url: el.imageUrl } : {}),
      ...(el.defaultActionUrl
        ? {
            default_action: {
              type: "web_url",
              url: el.defaultActionUrl,
              webview_height_ratio: "tall",
            },
          }
        : {}),
      buttons: el.buttons.slice(0, 3).map((btn) =>
        btn.type === "web_url"
          ? { type: "web_url", title: btn.title.slice(0, 20), url: btn.url }
          : { type: "postback", title: btn.title.slice(0, 20), payload: btn.payload.slice(0, 1000) }
      ),
    }));

    return this.postGraph(`${this.pageId}/messages`, {
      messaging_type: "RESPONSE",
      recipient: { id: psid },
      message: {
        attachment: {
          type: "template",
          payload: {
            template_type: "generic",
            elements: formatted,
          },
        },
      },
    });
  }

  async sendSenderAction(
    psid: string,
    action: "typing_on" | "typing_off" | "mark_seen"
  ): Promise<MessengerSendResult> {
    return this.postGraph(`${this.pageId}/messages`, {
      recipient: { id: psid },
      sender_action: action,
    });
  }

  async sendPrivateReply(commentId: string, text: string): Promise<MessengerSendResult> {
    return this.postGraph(`${this.pageId}/messages`, {
      recipient: { comment_id: commentId },
      message: { text: text.slice(0, 2000) },
    });
  }

  async replyToComment(commentId: string, text: string): Promise<MessengerSendResult> {
    return this.postGraph(`${commentId}/comments`, {
      message: text.slice(0, 2000),
    });
  }

  async configureMessengerProfile(config: {
    getStartedPayload: string;
    greetingText: string;
    persistentMenu: Array<{ type: "postback" | "web_url"; title: string; payload?: string; url?: string }>;
  }): Promise<MessengerSendResult> {
    return this.postGraph(`${this.pageId}/messenger_profile`, {
      get_started: { payload: config.getStartedPayload },
      greeting: [{ locale: "default", text: config.greetingText }],
      persistent_menu: [
        {
          locale: "default",
          composer_input_disabled: false,
          call_to_actions: config.persistentMenu.slice(0, 3),
        },
      ],
    });
  }

  async passThreadControl(psid: string, targetAppId: string, metadata?: string): Promise<MessengerSendResult> {
    return this.postGraph(`${this.pageId}/pass_thread_control`, {
      recipient: { id: psid },
      target_app_id: targetAppId,
      ...(metadata ? { metadata } : {}),
    });
  }
}

/**
 * Clearly separated Simulator / Mock Adapter used ONLY when MESSENGER_ENABLED=false
 * or when testing in the Admin Messenger Simulator without live Meta credentials.
 */
export class MockMessengerAdapter implements MessengerAdapter {
  public readonly sentPayloads: Array<{ method: string; payload: unknown; timestamp: string }> = [];

  private record(method: string, payload: unknown): MessengerSendResult {
    const id = `sim_mid_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.sentPayloads.push({ method, payload, timestamp: new Date().toISOString() });
    logger.debug("mock-messenger", `Simulated ${method}`, { messageId: id });
    return { success: true, messageId: id, mode: "SIMULATOR_MOCK" };
  }

  async sendText(psid: string, text: string, quickReplies?: QuickReplyItem[]) {
    return this.record("sendText", { psid, text, quickReplies });
  }
  async sendImage(psid: string, imageUrl: string) {
    return this.record("sendImage", { psid, imageUrl });
  }
  async sendProductCarousel(psid: string, elements: ProductCardElement[]) {
    return this.record("sendProductCarousel", { psid, elements });
  }
  async sendSenderAction(psid: string, action: "typing_on" | "typing_off" | "mark_seen") {
    return this.record("sendSenderAction", { psid, action });
  }
  async sendPrivateReply(commentId: string, text: string) {
    return this.record("sendPrivateReply", { commentId, text });
  }
  async replyToComment(commentId: string, text: string) {
    return this.record("replyToComment", { commentId, text });
  }
  async configureMessengerProfile(config: {
    getStartedPayload: string;
    greetingText: string;
    persistentMenu: Array<{ type: "postback" | "web_url"; title: string; payload?: string; url?: string }>;
  }) {
    return this.record("configureMessengerProfile", config);
  }
  async passThreadControl(psid: string, targetAppId: string, metadata?: string) {
    return this.record("passThreadControl", { psid, targetAppId, metadata });
  }
}

export function createMessengerAdapter(page?: {
  pageId: string;
  encryptedAccessToken: string;
  graphApiVersion?: string;
  messengerEnabled?: boolean;
}): MessengerAdapter {
  const env = getEnv();
  const isEnabled = (page?.messengerEnabled ?? false) && env.MESSENGER_ENABLED;

  if (isEnabled && page?.encryptedAccessToken) {
    try {
      const token = decryptSecret(page.encryptedAccessToken);
      if (token) {
        return new OfficialMetaMessengerClient({
          pageId: page.pageId,
          accessToken: token,
          graphVersion: page.graphApiVersion || env.META_GRAPH_API_VERSION,
        });
      }
    } catch (err) {
      logger.error("messenger-client", "Failed to decrypt page access token", {
        pageId: page.pageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  if (env.MESSENGER_ENABLED && env.META_PAGE_ID && env.META_PAGE_ACCESS_TOKEN) {
    return new OfficialMetaMessengerClient({
      pageId: page?.pageId || env.META_PAGE_ID,
      accessToken: env.META_PAGE_ACCESS_TOKEN,
      graphVersion: env.META_GRAPH_API_VERSION,
    });
  }

  return new MockMessengerAdapter();
}

export const metaWebhookSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: z.string(),
      time: z.number().optional(),
      messaging: z.array(z.record(z.unknown())).optional(),
      changes: z.array(z.record(z.unknown())).optional(),
    })
  ),
});
