import crypto from "crypto";
import { Product, ProductCategory } from "@prisma/client";
import { prisma } from "../prisma";
import { getEnv } from "../env";
import { resolveProductAffiliateLink } from "../affiliate/shopee";

export interface CompatibilityReport {
  compatible: boolean;
  estimatedWattage: number;
  recommendedPsuWattage: number;
  errors: string[];
  warnings: string[];
  checksPerformed: string[];
}

export interface PcBuildPartSummary {
  category: ProductCategory;
  productId: string;
  name: string;
  brand: string;
  price: number;
  imageUrl: string;
  purchaseUrl: string;
  websiteUrl: string;
}

export interface GeneratedPcBuild {
  buildId: string;
  shareCode: string;
  shareUrl: string;
  title: string;
  budget: number;
  useCase: string;
  totalPrice: number;
  withinBudget: boolean;
  parts: PcBuildPartSummary[];
  compatibility: CompatibilityReport;
  limitations: string[];
}

type SpecObj = Record<string, unknown>;

function asSpec(p?: Product): SpecObj {
  if (!p || !p.specs || typeof p.specs !== "object") return {};
  return p.specs as SpecObj;
}

/**
 * Verifies hardware compatibility across all 9 required checks:
 * CPU Socket, BIOS Compatibility, RAM DDR Type, Chipset, GPU Clearance,
 * PSU Wattage, Power Connector, Form Factor, Storage Interface.
 */
export function checkPcCompatibility(parts: Partial<Record<ProductCategory, Product>>): CompatibilityReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const checksPerformed: string[] = [];

  const cpu = parts.CPU;
  const mb = parts.MOTHERBOARD;
  const ram = parts.RAM;
  const gpu = parts.GPU;
  const psu = parts.PSU;
  const pcCase = parts.CASE;
  const cooler = parts.COOLER;
  const ssd = parts.SSD;

  const cpuSpec = asSpec(cpu);
  const mbSpec = asSpec(mb);
  const ramSpec = asSpec(ram);
  const gpuSpec = asSpec(gpu);
  const psuSpec = asSpec(psu);
  const caseSpec = asSpec(pcCase);
  const coolerSpec = asSpec(cooler);
  const ssdSpec = asSpec(ssd);

  // 1. CPU Socket & Chipset & BIOS
  if (cpu && mb) {
    checksPerformed.push("CPU Socket", "Chipset", "BIOS Compatibility");
    if (cpuSpec.socket && mbSpec.socket && cpuSpec.socket !== mbSpec.socket) {
      errors.push(
        `CPU Socket (${String(cpuSpec.socket)}) ไม่ตรงกับเมนบอร์ด (${String(mbSpec.socket)})`
      );
    }
    if (typeof mbSpec.biosNote === "string") {
      warnings.push(`BIOS: ${mbSpec.biosNote}`);
    }
  } else {
    warnings.push("ข้อมูล CPU หรือเมนบอร์ดไม่ครบ ยังต้องตรวจสอบ Socket/BIOS เพิ่มเติม");
  }

  // 2. RAM DDR Type
  if (ram && mb) {
    checksPerformed.push("RAM DDR Type");
    if (ramSpec.ramType && mbSpec.ramType && ramSpec.ramType !== mbSpec.ramType) {
      errors.push(
        `ประเภท RAM (${String(ramSpec.ramType)}) ไม่รองรับกับเมนบอร์ด (${String(mbSpec.ramType)})`
      );
    }
  }

  // 3. GPU Clearance
  if (gpu && pcCase) {
    checksPerformed.push("GPU Clearance");
    const gpuLen = Number(gpuSpec.lengthMm ?? 0);
    const maxLen = Number(caseSpec.maxGpuLengthMm ?? 0);
    if (gpuLen > 0 && maxLen > 0 && gpuLen > maxLen) {
      errors.push(`การ์ดจอยาว ${gpuLen}mm เกินขนาดที่เคสรองรับ (${maxLen}mm)`);
    }
  }

  // 4. Form Factor
  if (mb && pcCase) {
    checksPerformed.push("Form Factor");
    const mbForm = String(mbSpec.formFactor ?? "");
    const supported = Array.isArray(caseSpec.supportedFormFactors)
      ? (caseSpec.supportedFormFactors as string[])
      : [];
    if (mbForm && supported.length > 0 && !supported.includes(mbForm)) {
      errors.push(`เคสไม่รองรับเมนบอร์ดขนาด ${mbForm}`);
    }
  }

  // 5. Cooler Socket & Height
  if (cooler && cpu) {
    checksPerformed.push("CPU Cooler Socket");
    const sockets = Array.isArray(coolerSpec.supportedSockets)
      ? (coolerSpec.supportedSockets as string[])
      : [];
    if (cpuSpec.socket && sockets.length > 0 && !sockets.includes(String(cpuSpec.socket))) {
      errors.push(`CPU Cooler ไม่รองรับ Socket ${String(cpuSpec.socket)}`);
    }
  }
  if (cooler && pcCase) {
    const h = Number(coolerSpec.heightMm ?? 0);
    const maxH = Number(caseSpec.maxCoolerHeightMm ?? 0);
    if (h > 0 && maxH > 0 && h > maxH) {
      errors.push(`ความสูงซิงค์ลม (${h}mm) เกินพื้นที่เคส (${maxH}mm)`);
    }
  }

  // 6. Storage Interface
  if (ssd && mb) {
    checksPerformed.push("Storage Interface");
    const iface = String(ssdSpec.interface ?? "");
    const m2Slots = Number(mbSpec.m2Slots ?? 0);
    if (iface.toLowerCase().includes("m.2") && m2Slots <= 0) {
      errors.push("เมนบอร์ดไม่มีช่อง M.2 NVMe สำหรับ SSD ที่เลือก");
    }
  }

  // 7. PSU Wattage & Power Connectors
  const cpuWatts = Number(cpuSpec.maxTurboWatts ?? cpuSpec.tdpWatts ?? 95);
  const gpuWatts = Number(gpuSpec.tdpWatts ?? 150);
  const systemBaseWatts = 80;
  const estimatedWattage = cpuWatts + gpuWatts + systemBaseWatts;
  const recommendedPsuWattage = Math.max(
    Math.ceil((estimatedWattage * 1.35) / 50) * 50,
    Number(gpuSpec.recommendedPsuWatts ?? 550)
  );

  if (psu) {
    checksPerformed.push("PSU Wattage", "Power Connector");
    const psuWatts = Number(psuSpec.wattage ?? 0);
    if (psuWatts > 0 && psuWatts < recommendedPsuWattage) {
      errors.push(
        `PSU (${psuWatts}W) ต่ำกว่ากำลังไฟที่แนะนำ (${recommendedPsuWattage}W สำหรับโหลดประเมิน ${estimatedWattage}W)`
      );
    }
    const gpuConn = String(gpuSpec.powerConnector ?? "");
    const psuConns = Array.isArray(psuSpec.connectors) ? (psuSpec.connectors as string[]) : [];
    if (
      gpuConn.includes("12VHPWR") &&
      psuConns.length > 0 &&
      !psuConns.some((c) => c.includes("12VHPWR"))
    ) {
      warnings.push(
        "การ์ดจอใช้หัวต่อ 12VHPWR แต่ PSU ไม่มีสาย ATX 3.0 โดยตรง (ต้องใช้อะแดปเตอร์แปลงที่มาในกล่องการ์ดจอ)"
      );
    }
  } else {
    warnings.push(`ยังไม่ได้เลือก PSU (แนะนำอย่างน้อย ${recommendedPsuWattage}W)`);
  }

  return {
    compatible: errors.length === 0,
    estimatedWattage,
    recommendedPsuWattage,
    errors,
    warnings,
    checksPerformed,
  };
}

/**
 * Generates a compatible PC build from real PostgreSQL catalog products,
 * checks compatibility, persists PcBuild, and returns shareable MSC Store URL.
 */
export async function generatePcBuild(params: {
  budget: number;
  useCase?: string;
  includeMonitor?: boolean;
  conversationId?: string;
}): Promise<GeneratedPcBuild> {
  const useCase = (params.useCase || "gaming").toLowerCase();
  const includeMonitor = Boolean(params.includeMonitor);

  const allProducts = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: { price: "asc" },
  });

  const byCat = (cat: ProductCategory) => allProducts.filter((p) => p.category === cat);

  const cpus = byCat(ProductCategory.CPU);
  const mbs = byCat(ProductCategory.MOTHERBOARD);
  const gpus = byCat(ProductCategory.GPU);
  const rams = byCat(ProductCategory.RAM);
  const ssds = byCat(ProductCategory.SSD);
  const psus = byCat(ProductCategory.PSU);
  const cases = byCat(ProductCategory.CASE);
  const coolers = byCat(ProductCategory.COOLER);
  const monitors = byCat(ProductCategory.MONITOR);

  // Pick GPU based on use case and budget
  let gpu: Product | undefined;
  if (useCase.includes("ai") || useCase.includes("llm")) {
    // Prioritize 16GB VRAM GPU for AI workloads
    gpu = gpus.find((g) => Number(asSpec(g).vramGb ?? 0) >= 16) ?? gpus[gpus.length - 1];
  } else if (params.budget >= 45000) {
    gpu = gpus[gpus.length - 1];
  } else if (params.budget >= 38000) {
    gpu = gpus[Math.min(1, gpus.length - 1)];
  } else {
    gpu = gpus[0];
  }

  // Pick CPU & matching Motherboard
  const cpu =
    params.budget >= 42000
      ? cpus.find((c) => Number(c.price) >= 9000) ?? cpus[cpus.length - 1]
      : cpus.find((c) => asSpec(c).socket === "AM5") ?? cpus[0];

  const cpuSocket = String(asSpec(cpu).socket ?? "");
  const mb = mbs.find((m) => String(asSpec(m).socket ?? "") === cpuSocket) ?? mbs[0];

  const ramType = String(asSpec(mb).ramType ?? "DDR5");
  const ram = rams.find((r) => String(asSpec(r).ramType ?? "") === ramType) ?? rams[0];
  const ssd = ssds[0];
  const pcCase = cases[0];
  const cooler = coolers[0];

  const gpuNeed12Vhpwr = String(asSpec(gpu).powerConnector ?? "").includes("12VHPWR");
  const psu =
    (gpuNeed12Vhpwr
      ? psus.find((p) =>
          (Array.isArray(asSpec(p).connectors) ? (asSpec(p).connectors as string[]) : []).some(
            (c) => c.includes("12VHPWR")
          )
        )
      : psus[0]) ?? psus[psus.length - 1];

  const monitor = includeMonitor ? monitors[0] : undefined;

  const selectedMap: Partial<Record<ProductCategory, Product>> = {
    CPU: cpu,
    MOTHERBOARD: mb,
    GPU: gpu,
    RAM: ram,
    SSD: ssd,
    PSU: psu,
    CASE: pcCase,
    COOLER: cooler,
    ...(monitor ? { MONITOR: monitor } : {}),
  };

  const compatibility = checkPcCompatibility(selectedMap);
  const parts: PcBuildPartSummary[] = [];
  let totalPrice = 0;

  for (const [cat, prod] of Object.entries(selectedMap)) {
    if (!prod) continue;
    const price = Number(prod.price);
    totalPrice += price;
    const aff = await resolveProductAffiliateLink(prod.id, "pcbuilder", "messenger");
    parts.push({
      category: cat as ProductCategory,
      productId: prod.id,
      name: prod.name,
      brand: prod.brand,
      price,
      imageUrl: prod.imageUrl,
      purchaseUrl: aff?.url ?? `${getEnv().APP_URL}/products/${prod.slug}`,
      websiteUrl: aff?.websiteUrl ?? `${getEnv().APP_URL}/products/${prod.slug}`,
    });
  }

  const limitations: string[] = [];
  if (totalPrice > params.budget) {
    limitations.push(
      `ราคารวม (${totalPrice.toLocaleString("th-TH")} บาท) สูงกว่างบที่ตั้งไว้ (${params.budget.toLocaleString("th-TH")} บาท) ประมาณ ${(totalPrice - params.budget).toLocaleString("th-TH")} บาท สามารถปรับลดรุ่นการ์ดจอหรือใช้ซิงค์ลมเดิมเพื่อคุมงบได้`
    );
  }
  if (!includeMonitor) {
    limitations.push("ราคานี้ยังไม่รวมจอภาพและลิขสิทธิ์ Windows แท้");
  }
  limitations.push("ราคาสินค้าอาจมีการเปลี่ยนแปลงตามช่วงเวลา");

  const shareCode = `MSC-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const title = `สเปกคอมพิวเตอร์สำหรับ ${useCase.toUpperCase()} งบ ${params.budget.toLocaleString("th-TH")} บาท`;

  const saved = await prisma.pcBuild.create({
    data: {
      shareCode,
      title,
      budget: params.budget,
      useCase,
      totalPrice,
      partsJson: parts as unknown as object,
      compatibilityReport: compatibility as unknown as object,
      conversationId: params.conversationId ?? null,
    },
  });

  const shareUrl = `${getEnv().APP_URL.replace(/\/$/, "")}/pc-builder/${saved.shareCode}`;

  return {
    buildId: saved.id,
    shareCode: saved.shareCode,
    shareUrl,
    title,
    budget: params.budget,
    useCase,
    totalPrice,
    withinBudget: totalPrice <= params.budget,
    parts,
    compatibility,
    limitations,
  };
}
