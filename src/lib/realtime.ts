import { EventEmitter } from "events";

export interface RealtimeEvent {
  type:
    | "MESSAGE_RECEIVED"
    | "MESSAGE_SENT"
    | "CONVERSATION_UPDATED"
    | "HANDOFF_REQUESTED"
    | "NOTIFICATION";
  pageId?: string;
  conversationId?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

const globalForRealtime = globalThis as unknown as {
  realtimeEmitter: EventEmitter | undefined;
};

export const realtimeBus: EventEmitter =
  globalForRealtime.realtimeEmitter ?? new EventEmitter();

realtimeBus.setMaxListeners(100);

if (process.env.NODE_ENV !== "production") {
  globalForRealtime.realtimeEmitter = realtimeBus;
}

export function publishRealtimeEvent(event: Omit<RealtimeEvent, "timestamp">): void {
  realtimeBus.emit("event", {
    ...event,
    timestamp: new Date().toISOString(),
  } satisfies RealtimeEvent);
}
