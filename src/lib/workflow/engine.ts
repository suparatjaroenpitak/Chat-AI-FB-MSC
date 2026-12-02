import { MatchType } from "@prisma/client";
import { prisma } from "../prisma";
import { runMultiAgentPipeline } from "../ai/agents/router";
import { resolveProductAffiliateLink } from "../affiliate/shopee";
import { ProductCardElement, QuickReplyItem } from "../messenger/client";

export interface AutoReplyMatchResult {
  matched: boolean;
  ruleId?: string;
  responseText?: string;
  quickReplies?: QuickReplyItem[];
  actionType?: string | null;
  actionPayload?: Record<string, unknown> | null;
}

export function isWithinBusinessHours(date = new Date()): boolean {
  // Thailand time (UTC+7): Mon–Sat 09:00–20:00
  const thTime = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const day = thTime.getUTCDay(); // 0 = Sun
  const hour = thTime.getUTCHours();
  return day >= 1 && day <= 6 && hour >= 9 && hour < 20;
}

export function matchPattern(text: string, pattern: string, type: MatchType): boolean {
  const t = text.trim();
  const p = pattern.trim();
  if (!p) return false;

  switch (type) {
    case "EXACT":
      return t.toLowerCase() === p.toLowerCase();
    case "CONTAINS":
    case "INTENT":
      return t.toLowerCase().includes(p.toLowerCase());
    case "REGEX":
      try {
        return new RegExp(p, "i").test(t);
      } catch {
        return false;
      }
  }
}

export async function evaluateAutoReplyRules(
  pageId: string,
  text: string,
  now = new Date()
): Promise<AutoReplyMatchResult> {
  const rules = await prisma.autoReplyRule.findMany({
    where: {
      isActive: true,
      OR: [{ pageId: null }, { pageId }],
    },
    orderBy: { priority: "desc" },
  });

  const inHours = isWithinBusinessHours(now);

  for (const rule of rules) {
    if (rule.businessHoursOnly && !inHours) continue;
    if (rule.outOfHoursOnly && inHours) continue;

    if (matchPattern(text, rule.pattern, rule.triggerType)) {
      return {
        matched: true,
        ruleId: rule.id,
        responseText: rule.responseText,
        quickReplies: Array.isArray(rule.quickRepliesJson)
          ? (rule.quickRepliesJson as unknown as QuickReplyItem[])
          : [],
        actionType: rule.actionType,
        actionPayload:
          rule.actionPayload && typeof rule.actionPayload === "object"
            ? (rule.actionPayload as Record<string, unknown>)
            : null,
      };
    }
  }

  return { matched: false };
}

export interface WorkflowRunOutput {
  executed: boolean;
  status: "COMPLETED" | "WAITING" | "LOOP_DETECTED" | "FAILED";
  messages: string[];
  images: string[];
  productCards: ProductCardElement[];
  handoffTriggered: boolean;
  stepsExecuted: number;
}

/**
 * Visual Flow Execution Engine
 * Supports all 13 node types:
 * start, receive_message, send_message, send_image, send_product, ask_question,
 * condition, ai_agent, search_database, generate_affiliate_link, wait_for_user,
 * transfer_to_human, end.
 * Enforces maxSteps and detects infinite loops.
 */
export async function executeWorkflow(params: {
  workflowId: string;
  pageId: string;
  customerId: string;
  conversationId: string;
  userText: string;
}): Promise<WorkflowRunOutput> {
  const workflow = await prisma.chatbotWorkflow.findUnique({
    where: { id: params.workflowId },
    include: { nodes: true, edges: true },
  });

  if (!workflow || workflow.status !== "PUBLISHED") {
    return {
      executed: false,
      status: "FAILED",
      messages: [],
      images: [],
      productCards: [],
      handoffTriggered: false,
      stepsExecuted: 0,
    };
  }

  const nodeMap = new Map(workflow.nodes.map((n) => [n.nodeKey, n]));
  const startNode = workflow.nodes.find((n) => n.type === "start");
  if (!startNode) {
    return {
      executed: false,
      status: "FAILED",
      messages: [],
      images: [],
      productCards: [],
      handoffTriggered: false,
      stepsExecuted: 0,
    };
  }

  const execution = await prisma.workflowExecution.create({
    data: {
      workflowId: workflow.id,
      conversationId: params.conversationId,
      currentNodeKey: startNode.nodeKey,
      status: "RUNNING",
      contextJson: { userText: params.userText },
    },
  });

  const messages: string[] = [];
  const images: string[] = [];
  const productCards: ProductCardElement[] = [];
  let handoffTriggered = false;
  let currentKey: string | undefined = startNode.nodeKey;
  let steps = 0;
  const visitCounts = new Map<string, number>();
  const maxSteps = Math.min(Math.max(workflow.maxSteps, 1), 50);

  let finalStatus: "COMPLETED" | "WAITING" | "LOOP_DETECTED" | "FAILED" = "COMPLETED";

  while (currentKey && steps < maxSteps) {
    steps += 1;
    const visits = (visitCounts.get(currentKey) ?? 0) + 1;
    visitCounts.set(currentKey, visits);

    // Infinite loop protection
    if (visits > 3) {
      finalStatus = "LOOP_DETECTED";
      break;
    }

    const node = nodeMap.get(currentKey);
    if (!node) break;

    const cfg = (node.configJson ?? {}) as Record<string, unknown>;
    let branchHandle: string | undefined;

    switch (node.type) {
      case "start":
      case "receive_message":
        break;
      case "send_message":
      case "ask_question":
        if (typeof cfg.text === "string" && cfg.text.trim()) {
          messages.push(cfg.text.trim());
        }
        if (node.type === "ask_question") {
          finalStatus = "WAITING";
          currentKey = undefined;
          continue;
        }
        break;
      case "send_image":
        if (typeof cfg.imageUrl === "string") {
          images.push(cfg.imageUrl);
        }
        break;
      case "send_product":
      case "search_database":
      case "generate_affiliate_link": {
        const productId = typeof cfg.productId === "string" ? cfg.productId : undefined;
        const product = productId
          ? await prisma.product.findUnique({ where: { id: productId } })
          : await prisma.product.findFirst({ where: { isActive: true } });
        if (product) {
          const aff = await resolveProductAffiliateLink(product.id, "messenger", "messenger");
          productCards.push({
            title: product.name.slice(0, 80),
            subtitle: `฿${Number(product.price).toLocaleString("th-TH")} | ${product.brand}`,
            imageUrl: product.imageUrl,
            defaultActionUrl: aff?.websiteUrl,
            buttons: [
              { type: "web_url", title: "ซื้อผ่าน Lazada", url: aff?.url ?? "" },
              { type: "web_url", title: "ดูรายละเอียด", url: aff?.websiteUrl ?? "" },
            ],
          });
        }
        break;
      }
      case "condition": {
        const value = String(cfg.value ?? "").toLowerCase();
        const op = String(cfg.operator ?? "contains");
        const target = params.userText.toLowerCase();
        const passed = op === "equals" ? target === value : target.includes(value);
        branchHandle = passed ? "true" : "false";
        break;
      }
      case "ai_agent": {
        const res = await runMultiAgentPipeline({
          pageId: params.pageId,
          customerId: params.customerId,
          conversationId: params.conversationId,
          text: params.userText,
        });
        messages.push(res.replyText);
        productCards.push(...res.productCards);
        if (res.handoffTriggered) handoffTriggered = true;
        break;
      }
      case "wait_for_user":
        finalStatus = "WAITING";
        currentKey = undefined;
        continue;
      case "transfer_to_human":
        handoffTriggered = true;
        await prisma.conversation.update({
          where: { id: params.conversationId },
          data: { status: "HUMAN_REQUESTED" },
        });
        messages.push("ส่งต่อให้เจ้าหน้าที่ดูแลต่อเรียบร้อยครับ");
        break;
      case "end":
        currentKey = undefined;
        continue;
    }

    const outgoing = workflow.edges.filter((e) => e.sourceNode === node.nodeKey);
    const nextEdge = branchHandle
      ? outgoing.find((e) => e.sourceHandle === branchHandle || e.condition === branchHandle)
      : outgoing[0];

    currentKey = nextEdge?.targetNode;
  }

  if (steps >= maxSteps && currentKey) {
    finalStatus = "LOOP_DETECTED";
  }

  await prisma.workflowExecution.update({
    where: { id: execution.id },
    data: {
      stepCount: steps,
      status: finalStatus,
      currentNodeKey: currentKey ?? null,
      completedAt: finalStatus === "WAITING" ? null : new Date(),
    },
  });

  return {
    executed: true,
    status: finalStatus,
    messages,
    images,
    productCards,
    handoffTriggered,
    stepsExecuted: steps,
  };
}
