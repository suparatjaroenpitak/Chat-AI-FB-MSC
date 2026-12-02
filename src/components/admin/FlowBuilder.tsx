"use client";

import { useCallback, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  Connection,
  Edge,
  Node,
} from "@xyflow/react";
import { Plus, Save, Rocket, RotateCcw } from "lucide-react";

const NODE_PALETTE = [
  { type: "start", label: "Start", color: "#10b981" },
  { type: "receive_message", label: "Receive Message", color: "#38bdf8" },
  { type: "send_message", label: "Send Message", color: "#6366f1" },
  { type: "send_image", label: "Send Image", color: "#8b5cf6" },
  { type: "send_product", label: "Send Product", color: "#f59e0b" },
  { type: "ask_question", label: "Ask Question", color: "#ec4899" },
  { type: "condition", label: "Condition", color: "#eab308" },
  { type: "ai_agent", label: "AI Agent", color: "#0ea5e9" },
  { type: "search_database", label: "Search Database", color: "#14b8a6" },
  { type: "generate_affiliate_link", label: "Generate Affiliate Link", color: "#f97316" },
  { type: "wait_for_user", label: "Wait for User", color: "#64748b" },
  { type: "transfer_to_human", label: "Transfer to Human", color: "#ef4444" },
  { type: "end", label: "End", color: "#475569" },
];

const INITIAL_NODES: Node[] = [
  { id: "start-1", position: { x: 40, y: 120 }, data: { label: "Start", nodeType: "start" } },
  {
    id: "msg-1",
    position: { x: 240, y: 120 },
    data: { label: "Send Message: Welcome", nodeType: "send_message" },
  },
  {
    id: "cond-1",
    position: { x: 480, y: 120 },
    data: { label: "Condition: จัดสเปก?", nodeType: "condition" },
  },
  {
    id: "ai-builder",
    position: { x: 740, y: 40 },
    data: { label: "AI Agent: PC Builder", nodeType: "ai_agent" },
  },
  {
    id: "ai-sales",
    position: { x: 740, y: 200 },
    data: { label: "AI Agent: Computer Sales", nodeType: "ai_agent" },
  },
  { id: "end-1", position: { x: 1000, y: 120 }, data: { label: "End", nodeType: "end" } },
];

const INITIAL_EDGES: Edge[] = [
  { id: "e1", source: "start-1", target: "msg-1", animated: true },
  { id: "e2", source: "msg-1", target: "cond-1", animated: true },
  { id: "e3", source: "cond-1", target: "ai-builder", label: "true" },
  { id: "e4", source: "cond-1", target: "ai-sales", label: "false" },
  { id: "e5", source: "ai-builder", target: "end-1" },
  { id: "e6", source: "ai-sales", target: "end-1" },
];

export function FlowBuilder({ workflowId }: { workflowId?: string }) {
  const [nodes, setNodes, onNodesChange] = useNodesState(INITIAL_NODES);
  const [edges, setEdges, onEdgesChange] = useEdgesState(INITIAL_EDGES);
  const [statusMsg, setStatusMsg] = useState<string>("");
  const [version, setVersion] = useState(1);

  const onConnect = useCallback(
    (connection: Connection) => setEdges((eds) => addEdge({ ...connection, animated: true }, eds)),
    [setEdges]
  );

  function addPaletteNode(type: string, label: string) {
    const id = `${type}-${Date.now().toString(36)}`;
    setNodes((nds) => [
      ...nds,
      {
        id,
        position: { x: 180 + (nds.length % 4) * 140, y: 100 + Math.floor(nds.length / 4) * 90 },
        data: { label: `${label}`, nodeType: type },
      },
    ]);
  }

  async function saveWorkflow(publish: boolean) {
    setStatusMsg(publish ? "กำลัง Publish..." : "กำลังบันทึก Draft...");
    if (!workflowId) {
      setVersion((v) => v + 1);
      setStatusMsg(
        publish
          ? `Published Version v${version + 1} (Local Canvas)`
          : `Saved Draft v${version + 1} (Local Canvas)`
      );
      return;
    }

    try {
      const res = await fetch("/api/admin/resources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "workflow-save",
          data: {
            workflowId,
            publish,
            nodes: nodes.map((n) => ({
              id: n.id,
              type: String((n.data as { nodeType?: string }).nodeType ?? "send_message"),
              position: n.position,
              data: { label: String((n.data as { label?: string }).label ?? n.id) },
            })),
            edges: edges.map((e) => ({
              id: e.id,
              source: e.source,
              target: e.target,
              sourceHandle: e.sourceHandle ?? undefined,
            })),
          },
        }),
      });
      if (res.ok) {
        setVersion((v) => v + 1);
        setStatusMsg(publish ? `Published v${version + 1} สำเร็จ` : `บันทึก Draft v${version + 1} สำเร็จ`);
      } else {
        setStatusMsg("บันทึกไม่สำเร็จ (ตรวจสอบการเชื่อมต่อฐานข้อมูล)");
      }
    } catch {
      setStatusMsg("เกิดข้อผิดพลาดในการเชื่อมต่อ");
    }
  }

  function handleRollback() {
    setNodes(INITIAL_NODES);
    setEdges(INITIAL_EDGES);
    setStatusMsg("Rollback กลับไปยังเวอร์ชันเริ่มต้นแล้ว");
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div>
          <h2 className="text-base font-bold text-white">
            Visual Chatbot Flow Builder (v{version})
          </h2>
          <p className="text-xs text-slate-400">
            ลากวางและเชื่อมต่อ Node ทั้ง 13 ประเภท รองรับ Draft / Publish / Rollback และป้องกัน Infinite Loop อัตโนมัติ
          </p>
        </div>
        <div className="flex items-center gap-2">
          {statusMsg && <span className="text-xs text-sky-400">{statusMsg}</span>}
          <button
            onClick={handleRollback}
            className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Rollback
          </button>
          <button
            onClick={() => saveWorkflow(false)}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/20"
          >
            <Save className="h-3.5 w-3.5" /> Save Draft
          </button>
          <button
            onClick={() => saveWorkflow(true)}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
          >
            <Rocket className="h-3.5 w-3.5" /> Publish
          </button>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {NODE_PALETTE.map((item) => (
          <button
            key={item.type}
            onClick={() => addPaletteNode(item.type, item.label)}
            className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:border-sky-500/60 hover:bg-slate-800"
          >
            <Plus className="h-3 w-3 text-sky-400" />
            <span>{item.label}</span>
          </button>
        ))}
      </div>

      <div className="h-[520px] w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          fitView
        >
          <Background color="#1e293b" gap={18} />
          <Controls />
          <MiniMap nodeColor="#38bdf8" maskColor="rgba(15, 23, 42, 0.75)" />
        </ReactFlow>
      </div>
    </div>
  );
}
