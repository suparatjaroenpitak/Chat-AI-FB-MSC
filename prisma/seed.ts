import { PrismaClient, ProductCategory, UserRole, AIProviderType, MatchType, WorkflowStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
import { AGENT_PROMPTS, MSC_SALES_SYSTEM_PROMPT } from "../src/lib/ai/system-prompt";

const prisma = new PrismaClient();

async function main() {
  console.log("Seeding MSC AI Messenger Automation System...");

  // 1. Admin & Staff Users
  const adminPasswordHash = await bcrypt.hash("Admin@MSC2026!", 10);
  const agentPasswordHash = await bcrypt.hash("Agent@MSC2026!", 10);

  await prisma.user.upsert({
    where: { email: "admin@msccomputer.co.th" },
    update: {},
    create: {
      email: "admin@msccomputer.co.th",
      name: "MSC Admin",
      passwordHash: adminPasswordHash,
      role: UserRole.ADMIN,
    },
  });

  await prisma.user.upsert({
    where: { email: "support@msccomputer.co.th" },
    update: {},
    create: {
      email: "support@msccomputer.co.th",
      name: "ช่างเทคนิค MSC",
      passwordHash: agentPasswordHash,
      role: UserRole.AGENT,
    },
  });

  // 2. Demo Facebook Page (Simulator-ready, messengerEnabled=false until real Meta credentials are added)
  await prisma.facebookPage.upsert({
    where: { pageId: "SIMULATOR_PAGE_001" },
    update: {},
    create: {
      pageId: "SIMULATOR_PAGE_001",
      name: "MSC Computer Store (Simulator)",
      encryptedAccessToken: "",
      verifyToken: "msc_verify_token",
      graphApiVersion: "v21.0",
      isActive: true,
      messengerEnabled: false,
      commentAutoEnabled: false,
      welcomeMessage:
        "สวัสดีครับ ยินดีต้อนรับสู่ MSC Computer Store! ผมคือผู้ช่วย AI พร้อมช่วยแนะนำโน้ตบุ๊ก จัดสเปกคอม หรือสอบถามปัญหาคอมพิวเตอร์ครับ",
    },
  });

  // 3. AI Providers (Groq openai/gpt-oss-120b primary, Ollama Local fallback)
  const groqProvider = await prisma.aIProvider.upsert({
    where: { name: "Groq Cloud" },
    update: {
      model: "openai/gpt-oss-120b",
      isPrimary: true,
      isFallback: false,
      isActive: true,
    },
    create: {
      name: "Groq Cloud",
      type: AIProviderType.GROQ,
      model: "openai/gpt-oss-120b",
      baseUrl: "https://api.groq.com/openai/v1",
      supportsTools: true,
      supportsVision: false,
      temperature: 0.4,
      maxTokens: 1024,
      timeoutMs: 25000,
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
      isPrimary: true,
      isFallback: false,
      isActive: true,
    },
  });

  await prisma.aIProvider.upsert({
    where: { name: "Ollama Local" },
    update: {
      isPrimary: false,
      isFallback: true,
    },
    create: {
      name: "Ollama Local",
      type: AIProviderType.OLLAMA,
      model: "llama3.1:8b",
      baseUrl: "http://localhost:11434",
      supportsTools: true,
      supportsVision: false,
      temperature: 0.4,
      maxTokens: 1024,
      timeoutMs: 30000,
      isPrimary: false,
      isFallback: true,
      isActive: true,
    },
  });

  await prisma.aIProvider.upsert({
    where: { name: "OpenAI GPT-4o-mini" },
    update: {},
    create: {
      name: "OpenAI GPT-4o-mini",
      type: AIProviderType.OPENAI,
      model: "gpt-4o-mini",
      baseUrl: "https://api.openai.com/v1",
      supportsTools: true,
      supportsVision: true,
      temperature: 0.4,
      maxTokens: 1024,
      timeoutMs: 25000,
      inputCostPer1M: 0.15,
      outputCostPer1M: 0.6,
      isPrimary: false,
      isFallback: false,
      isActive: true,
    },
  });

  // 4. Master System Prompt
  await prisma.aIPrompt.upsert({
    where: { key: "msc_sales_master" },
    update: {},
    create: {
      key: "msc_sales_master",
      name: "MSC AI Sales Assistant Master Prompt",
      content: MSC_SALES_SYSTEM_PROMPT,
      version: 1,
      isActive: true,
    },
  });

  // 5. All 8 Multi-Agent Definitions
  for (const [key, cfg] of Object.entries(AGENT_PROMPTS)) {
    await prisma.chatbotAgent.upsert({
      where: { key },
      update: {},
      create: {
        key,
        name: cfg.name,
        description: cfg.description,
        systemPrompt: cfg.systemPrompt,
        allowedTools: cfg.allowedTools,
        providerId: groqProvider.id,
        temperature: 0.4,
        maxTokens: 1024,
        isEnabled: true,
      },
    });
  }

  // 6. MSC Computer Store Product Catalog (Realistic IT Hardware with Compatibility Specs)
  const products = [
    // Laptops
    {
      sku: "MSC-NB-ASUS-VB15",
      slug: "asus-vivobook-15-r5-7520u",
      name: "ASUS Vivobook 15 (Ryzen 5 7520U / RAM 16GB / SSD 512GB / 15.6\" FHD)",
      brand: "ASUS",
      category: ProductCategory.LAPTOP,
      price: 16990,
      originalPrice: 18990,
      imageUrl: "https://placehold.co/600x400/0f172a/38bdf8?text=ASUS+Vivobook+15",
      description: "โน้ตบุ๊กทำงาน เรียนออนไลน์ คุ้มค่างบไม่เกิน 20,000 บาท ได้ RAM 16GB พร้อมใช้",
      specs: { cpu: "AMD Ryzen 5 7520U", ram: "16GB LPDDR5", storage: "512GB NVMe SSD", screen: "15.6 FHD", gpu: "Radeon 610M", weightKg: 1.63, useCases: ["office", "student", "general"] },
      rating: 4.8,
      reviewCount: 142,
      shopeeItemId: "201001001",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-NB-LENOVO-IP3",
      slug: "lenovo-ideapad-slim-3-i5-13420h",
      name: "Lenovo IdeaPad Slim 3 (Core i5-13420H / RAM 16GB / SSD 512GB / 15.6\" FHD)",
      brand: "Lenovo",
      category: ProductCategory.LAPTOP,
      price: 19490,
      originalPrice: 21990,
      imageUrl: "https://placehold.co/600x400/0f172a/60a5fa?text=Lenovo+IdeaPad+Slim+3",
      description: "โน้ตบุ๊ก CPU รหัส H แรงเกินราคา ทำงานเอกสาร เขียนโค้ด แต่งภาพลื่นๆ งบไม่เกิน 20,000 บาท",
      specs: { cpu: "Intel Core i5-13420H", ram: "16GB LPDDR5", storage: "512GB NVMe SSD", screen: "15.6 FHD IPS", gpu: "Intel UHD", weightKg: 1.62, useCases: ["office", "coding", "student"] },
      rating: 4.9,
      reviewCount: 98,
      shopeeItemId: "201001002",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-NB-ACER-NITRO-V15",
      slug: "acer-nitro-v15-rtx4050",
      name: "Acer Nitro V 15 (Core i5-13420H / RTX 4050 6GB / RAM 16GB DDR5 / SSD 512GB / 144Hz)",
      brand: "Acer",
      category: ProductCategory.LAPTOP,
      price: 27990,
      originalPrice: 31990,
      imageUrl: "https://placehold.co/600x400/0f172a/f43f5e?text=Acer+Nitro+V+15",
      description: "โน้ตบุ๊กเกมมิ่งและการ์ดจอแยก RTX 4050 เหมาะสำหรับเล่นเกม Blender และ Unity",
      specs: { cpu: "Intel Core i5-13420H", ram: "16GB DDR5", storage: "512GB NVMe SSD", screen: "15.6 FHD 144Hz", gpu: "RTX 4050 6GB", weightKg: 2.1, useCases: ["gaming", "blender", "unity", "video"] },
      rating: 4.8,
      reviewCount: 215,
      shopeeItemId: "201001003",
      shopeeShopId: "88001122",
    },
    // CPUs
    {
      sku: "MSC-CPU-I5-13400F",
      slug: "intel-core-i5-13400f",
      name: "Intel Core i5-13400F (10C/16T, Socket LGA1700)",
      brand: "Intel",
      category: ProductCategory.CPU,
      price: 5890,
      imageUrl: "https://placehold.co/600x400/0f172a/3b82f6?text=Core+i5-13400F",
      description: "ซีพียูยอดนิยม 10 คอร์ 16 เธรด คุ้มค่าสำหรับเล่นเกมและทำงาน Unity/Blender เริ่มต้น",
      specs: { socket: "LGA1700", tdpWatts: 65, maxTurboWatts: 148, integratedGpu: false, supportedRam: ["DDR4", "DDR5"], tier: "mid" },
      rating: 4.9,
      reviewCount: 310,
      shopeeItemId: "202001001",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-CPU-R5-7500F",
      slug: "amd-ryzen-5-7500f",
      name: "AMD Ryzen 5 7500F (6C/12T, Socket AM5, DDR5)",
      brand: "AMD",
      category: ProductCategory.CPU,
      price: 5990,
      imageUrl: "https://placehold.co/600x400/0f172a/f97316?text=Ryzen+5+7500F",
      description: "ซีพียูแพลตฟอร์ม AM5 รองรับ DDR5 และอัปเกรดในอนาคตได้ยาวๆ",
      specs: { socket: "AM5", tdpWatts: 65, maxTurboWatts: 88, integratedGpu: false, supportedRam: ["DDR5"], tier: "mid" },
      rating: 4.9,
      reviewCount: 265,
      shopeeItemId: "202001002",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-CPU-R7-7700",
      slug: "amd-ryzen-7-7700",
      name: "AMD Ryzen 7 7700 (8C/16T, Socket AM5, DDR5)",
      brand: "AMD",
      category: ProductCategory.CPU,
      price: 9890,
      imageUrl: "https://placehold.co/600x400/0f172a/ea580c?text=Ryzen+7+7700",
      description: "ซีพียู 8 คอร์ 16 เธรด แรง เย็น ประหยัดไฟ เหมาะกับงาน 3D Blender, Unity และ AI",
      specs: { socket: "AM5", tdpWatts: 65, maxTurboWatts: 90, integratedGpu: true, supportedRam: ["DDR5"], tier: "high" },
      rating: 4.9,
      reviewCount: 120,
      shopeeItemId: "202001003",
      shopeeShopId: "88001122",
    },
    // Motherboards
    {
      sku: "MSC-MB-B760M-DDR5",
      slug: "msi-pro-b760m-a-wifi-ddr5",
      name: "MSI PRO B760M-A WIFI DDR5 (LGA1700, Micro-ATX)",
      brand: "MSI",
      category: ProductCategory.MOTHERBOARD,
      price: 4990,
      imageUrl: "https://placehold.co/600x400/0f172a/a855f7?text=MSI+PRO+B760M-A",
      description: "เมนบอร์ด LGA1700 รองรับ DDR5 มี Wi-Fi 6E และ M.2 NVMe 2 ช่อง",
      specs: { socket: "LGA1700", chipset: "B760", ramType: "DDR5", formFactor: "Micro-ATX", m2Slots: 2, biosReadyGen13: true },
      rating: 4.8,
      reviewCount: 84,
      shopeeItemId: "203001001",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-MB-B650M-AM5",
      slug: "gigabyte-b650m-gaming-x-ax",
      name: "GIGABYTE B650M GAMING X AX (AM5, DDR5, Micro-ATX)",
      brand: "GIGABYTE",
      category: ProductCategory.MOTHERBOARD,
      price: 5490,
      imageUrl: "https://placehold.co/600x400/0f172a/8b5cf6?text=GIGABYTE+B650M",
      description: "เมนบอร์ด AM5 ภาคจ่ายไฟดี รองรับ Ryzen 7000/9000 มี Wi-Fi 6E และ M.2 PCIe 4.0",
      specs: { socket: "AM5", chipset: "B650", ramType: "DDR5", formFactor: "Micro-ATX", m2Slots: 2, biosNote: "รองรับ Ryzen 7000 ทันที, Ryzen 9000 แนะนำอัปเดต BIOS" },
      rating: 4.8,
      reviewCount: 112,
      shopeeItemId: "203001002",
      shopeeShopId: "88001122",
    },
    // GPUs
    {
      sku: "MSC-GPU-RTX4060",
      slug: "galax-rtx-4060-1-click-oc-8gb",
      name: "GALAX GeForce RTX 4060 1-Click OC 2X 8GB GDDR6",
      brand: "GALAX",
      category: ProductCategory.GPU,
      price: 10490,
      imageUrl: "https://placehold.co/600x400/0f172a/22c55e?text=RTX+4060+8GB",
      description: "การ์ดจอ RTX ยอดนิยม ประหยัดไฟ รองรับ DLSS 3 เหมาะสำหรับเกม 1080p และงาน Blender เบื้องต้น",
      specs: { vramGb: 8, tdpWatts: 115, recommendedPsuWatts: 550, lengthMm: 251, powerConnector: "1x 8-pin", tier: "mid", useCases: ["gaming", "blender", "unity"] },
      rating: 4.9,
      reviewCount: 380,
      shopeeItemId: "204001001",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-GPU-RTX4060TI-16G",
      slug: "msi-rtx-4060-ti-ventus-2x-16gb",
      name: "MSI GeForce RTX 4060 Ti VENTUS 2X BLACK 16GB OC",
      brand: "MSI",
      category: ProductCategory.GPU,
      price: 16990,
      imageUrl: "https://placehold.co/600x400/0f172a/10b981?text=RTX+4060+Ti+16GB",
      description: "การ์ดจอ VRAM 16GB คุ้มที่สุดสำหรับงาน AI Local LLM, Stable Diffusion และ Blender ฉากใหญ่",
      specs: { vramGb: 16, tdpWatts: 165, recommendedPsuWatts: 650, lengthMm: 199, powerConnector: "1x 8-pin", tier: "high", useCases: ["ai", "blender", "unity", "gaming"] },
      rating: 4.9,
      reviewCount: 156,
      shopeeItemId: "204001002",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-GPU-RTX4070-SUPER",
      slug: "asus-dual-rtx-4070-super-12gb",
      name: "ASUS Dual GeForce RTX 4070 SUPER OC 12GB GDDR6X",
      brand: "ASUS",
      category: ProductCategory.GPU,
      price: 22990,
      imageUrl: "https://placehold.co/600x400/0f172a/14b8a6?text=RTX+4070+SUPER",
      description: "การ์ดจอระดับ 1440p แรงคุ้มค่า เล่นเกม 2K ลื่นไหล และเรนเดอร์ Blender/AI ได้รวดเร็ว",
      specs: { vramGb: 12, tdpWatts: 220, recommendedPsuWatts: 650, lengthMm: 267, powerConnector: "1x 12VHPWR", tier: "enthusiast", useCases: ["gaming", "blender", "unity", "ai"] },
      rating: 4.9,
      reviewCount: 194,
      shopeeItemId: "204001003",
      shopeeShopId: "88001122",
    },
    // RAM
    {
      sku: "MSC-RAM-DDR5-32G",
      slug: "kingston-fury-beast-32gb-ddr5-6000",
      name: "Kingston FURY Beast 32GB (16GBx2) DDR5 6000MT/s CL36",
      brand: "Kingston",
      category: ProductCategory.RAM,
      price: 3890,
      imageUrl: "https://placehold.co/600x400/0f172a/eab308?text=Kingston+DDR5+32GB",
      description: "แรม DDR5 Dual Channel 32GB บัส 6000 เหมาะสำหรับเล่นเกม เปิด Unity/Blender และทำงานหลายโปรแกรม",
      specs: { ramType: "DDR5", capacityGb: 32, modules: 2, speedMhz: 6000 },
      rating: 4.9,
      reviewCount: 274,
      shopeeItemId: "205001001",
      shopeeShopId: "88001122",
    },
    // SSD
    {
      sku: "MSC-SSD-WD-SN770-1TB",
      slug: "wd-black-sn770-1tb-nvme",
      name: "WD_BLACK SN770 1TB M.2 NVMe PCIe Gen4 (Read 5150 MB/s)",
      brand: "WD",
      category: ProductCategory.SSD,
      price: 2590,
      imageUrl: "https://placehold.co/600x400/0f172a/f59e0b?text=WD+BLACK+SN770+1TB",
      description: "SSD M.2 PCIe Gen4 ความเร็วสูง โหลดเกมและโปรเจกต์ Unity/Blender รวดเร็ว ประกัน 5 ปี",
      specs: { interface: "M.2 NVMe PCIe 4.0", capacityGb: 1000, readMb: 5150, writeMb: 4900 },
      rating: 4.9,
      reviewCount: 412,
      shopeeItemId: "206001001",
      shopeeShopId: "88001122",
    },
    // PSU
    {
      sku: "MSC-PSU-650W-BRONZE",
      slug: "cooler-master-mwe-650-bronze-v2",
      name: "Cooler Master MWE 650 Bronze V2 (650W 80+ Bronze)",
      brand: "Cooler Master",
      category: ProductCategory.PSU,
      price: 2190,
      imageUrl: "https://placehold.co/600x400/0f172a/64748b?text=MWE+650W+Bronze",
      description: "พาวเวอร์ซัพพลาย 650W 80+ Bronze จ่ายไฟนิ่ง รองรับการ์ดจอ RTX 4060 / 4060 Ti",
      specs: { wattage: 650, rating: "80+ Bronze", connectors: ["2x 8-pin PCIe", "1x 24-pin ATX", "1x 8-pin EPS"] },
      rating: 4.8,
      reviewCount: 188,
      shopeeItemId: "207001001",
      shopeeShopId: "88001122",
    },
    {
      sku: "MSC-PSU-750W-GOLD",
      slug: "msi-mag-a750gl-pcie5-750w-gold",
      name: "MSI MAG A750GL PCIE5 (750W 80+ Gold, ATX 3.0 / 12VHPWR)",
      brand: "MSI",
      category: ProductCategory.PSU,
      price: 3490,
      imageUrl: "https://placehold.co/600x400/0f172a/94a3b8?text=MSI+A750GL+750W",
      description: "พาวเวอร์ซัพพลาย 750W 80+ Gold มาตรฐาน ATX 3.0 มีสาย 12VHPWR แท้สำหรับ RTX 4070 SUPER",
      specs: { wattage: 750, rating: "80+ Gold", connectors: ["1x 12VHPWR", "2x 8-pin PCIe", "1x 24-pin ATX", "2x 8-pin EPS"] },
      rating: 4.9,
      reviewCount: 132,
      shopeeItemId: "207001002",
      shopeeShopId: "88001122",
    },
    // Case
    {
      sku: "MSC-CASE-MONTECH-AIR100",
      slug: "montech-air-100-argb-matx",
      name: "MONTECH AIR 100 ARGB (Micro-ATX, พัดลม ARGB 4 ตัว, หน้าตะแกรง)",
      brand: "MONTECH",
      category: ProductCategory.CASE,
      price: 1890,
      imageUrl: "https://placehold.co/600x400/0f172a/06b6d4?text=MONTECH+AIR+100",
      description: "เคส Airflow ดีเยี่ยม รองรับเมนบอร์ด Micro-ATX และการ์ดจอยาวสูงสุด 330mm",
      specs: { supportedFormFactors: ["Micro-ATX", "Mini-ITX"], maxGpuLengthMm: 330, maxCoolerHeightMm: 161 },
      rating: 4.9,
      reviewCount: 245,
      shopeeItemId: "208001001",
      shopeeShopId: "88001122",
    },
    // Cooler
    {
      sku: "MSC-COOLER-AK400",
      slug: "deepcool-ak400-air-cooler",
      name: "DeepCool AK400 CPU Air Cooler (LGA1700 / AM5)",
      brand: "DeepCool",
      category: ProductCategory.COOLER,
      price: 990,
      imageUrl: "https://placehold.co/600x400/0f172a/38bdf8?text=DeepCool+AK400",
      description: "ซิงค์ลมยอดนิยม เย็น เงียบ รองรับทั้ง Intel LGA1700 และ AMD AM5",
      specs: { supportedSockets: ["LGA1700", "AM5", "AM4"], heightMm: 155, maxTdpWatts: 220 },
      rating: 4.9,
      reviewCount: 310,
      shopeeItemId: "209001001",
      shopeeShopId: "88001122",
    },
    // Monitor
    {
      sku: "MSC-MON-LG-24GN60R",
      slug: "lg-ultragear-24gn60r-fhd-144hz",
      name: "LG UltraGear 24GN60R-B (23.8\" IPS FHD 144Hz 1ms)",
      brand: "LG",
      category: ProductCategory.MONITOR,
      price: 4490,
      imageUrl: "https://placehold.co/600x400/0f172a/ec4899?text=LG+UltraGear+24",
      description: "จอเกมมิ่ง IPS สีสวย 144Hz 1ms คุ้มค่าสำหรับเล่นเกมและทำงานกราฟิกเริ่มต้น",
      specs: { sizeInch: 23.8, resolution: "1920x1080", panel: "IPS", refreshHz: 144 },
      rating: 4.8,
      reviewCount: 198,
      shopeeItemId: "210001001",
      shopeeShopId: "88001122",
    },
  ];

  for (const p of products) {
    const saved = await prisma.product.upsert({
      where: { sku: p.sku },
      update: {},
      create: p,
    });
    await prisma.priceHistory.create({
      data: {
        productId: saved.id,
        price: saved.price,
        source: "MSC_CATALOG",
      },
    });
  }

  // 7. Promotions
  await prisma.promotion.upsert({
    where: { code: "MSCBUILD500" },
    update: {},
    create: {
      code: "MSCBUILD500",
      title: "ส่วนลดจัดสเปกคอมครบชุด 500 บาท",
      description: "รับส่วนลดค่าประกอบและส่วนลดสินค้า 500 บาท เมื่อสั่งจัดสเปกคอมพิวเตอร์ครบชุดตั้งแต่ 25,000 บาทขึ้นไป",
      discountPct: null,
      minSpend: 25000,
      validFrom: new Date("2026-01-01"),
      validUntil: new Date("2026-12-31"),
      isActive: true,
    },
  });

  // 8. Knowledge Base Documents
  const kbDocs = [
    {
      title: "นโยบายการรับประกันและบริการหลังการขาย MSC Computer Store",
      sourceType: "POLICY",
      content:
        "MSC Computer Store รับประกันสินค้าทุกชิ้นตามเงื่อนไขศูนย์บริการในประเทศไทย (CPU/RAM/SSD/PSU/GPU 3-5 ปี หรือ Lifetime ตามเงื่อนไขผู้ผลิต) บริการประกอบคอมพิวเตอร์และลงไดรเวอร์เบื้องต้นฟรีเมื่อสั่งครบชุด สามารถส่งเคลมผ่านหน้าร้านหรือส่งพัสดุได้ มีทีมช่างเทคนิคดูแลตลอดเวลาทำการ จันทร์-เสาร์ 09:00-20:00 น.",
    },
    {
      title: "คู่มือแก้ปัญหาคอมพิวเตอร์เปิดไม่ติด จอฟ้า และเครื่องร้อนเบื้องต้น",
      sourceType: "MANUAL",
      content:
        "1. คอมเปิดไม่ติด ไฟไม่เข้า: ตรวจสอบสวิตช์หลัง PSU, ปลั๊กไฟ, สาย 24-pin และ 8-pin CPU\n2. เปิดติดแต่ภาพไม่ขึ้น: ถอดยางลบขัดขาทองแดง RAM และใส่ใหม่ทีละแถว ตรวจสอบว่าเสียบสายจอที่การ์ดจอแยกไม่ใช่เมนบอร์ด\n3. จอฟ้า BSOD: อัปเดตไดรเวอร์การ์ดจอและ Windows ตรวจสอบความร้อน CPU ด้วย HWMonitor\n4. เครื่องร้อนผิดปกติ: ทำความสะอาดฝุ่น เปลี่ยนซิลิโคน CPU หากยังร้อนเกิน 95°C หรือมีกลิ่นไหม้ให้หยุดใช้งานและติดต่อเจ้าหน้าที่ช่างเทคนิคทันที",
    },
    {
      title: "คำแนะนำสเปกสำหรับ Blender, Unity และงาน AI (Local LLM)",
      sourceType: "FAQ",
      content:
        "งาน Blender 3D แนะนำการ์ดจอ NVIDIA RTX ที่มี CUDA/OptiX (เช่น RTX 4060 / 4060 Ti 16GB / 4070 SUPER) และ RAM อย่างน้อย 32GB\nงาน Unity Game Dev แนะนำ CPU 6-8 Core ขึ้นไป, RAM 32GB, SSD NVMe 1TB และ RTX 4060 ขึ้นไป\nงาน AI / Local LLM / Stable Diffusion สิ่งสำคัญที่สุดคือ VRAM ของการ์ดจอ แนะนำ RTX 4060 Ti 16GB ขึ้นไปเพื่อรันโมเดลขนาดใหญ่ได้ลื่นไหล",
    },
  ];

  for (const doc of kbDocs) {
    const existing = await prisma.knowledgeDocument.findFirst({ where: { title: doc.title } });
    if (!existing) {
      const created = await prisma.knowledgeDocument.create({
        data: {
          title: doc.title,
          sourceType: doc.sourceType,
          content: doc.content,
          indexedAt: new Date(),
        },
      });
      const keywords = doc.content
        .toLowerCase()
        .split(/[\s,.\-()/]+/)
        .filter((w) => w.length >= 2)
        .slice(0, 40);
      await prisma.knowledgeChunk.create({
        data: {
          documentId: created.id,
          chunkIndex: 0,
          content: doc.content,
          keywords,
          tokenCount: Math.ceil(doc.content.length / 4),
        },
      });
    }
  }

  // 9. Auto-Reply Rules
  const existingRule = await prisma.autoReplyRule.findFirst({ where: { name: "ทักทายต้อนรับลูกค้า" } });
  if (!existingRule) {
    await prisma.autoReplyRule.create({
      data: {
        name: "ทักทายต้อนรับลูกค้า",
        triggerType: MatchType.EXACT,
        pattern: "GET_STARTED",
        responseText:
          "สวัสดีครับ! ผมคือผู้ช่วย AI ของ MSC Computer Store ยินดีให้คำปรึกษาเรื่องโน้ตบุ๊ก การ์ดจอ และจัดสเปกคอมพิวเตอร์ครับ วันนี้สนใจดูสินค้ากลุ่มไหนหรือมีงบประมาณเท่าไหร่แจ้งได้เลยนะครับ",
        quickRepliesJson: [
          { title: "หาโน้ตบุ๊กงบ 20,000", payload: "มีโน้ตบุ๊กราคาไม่เกิน 20,000 บาทไหม" },
          { title: "จัดสเปกคอมงบ 30,000", payload: "อยากจัดคอมงบ 30,000 บาท" },
          { title: "คุยกับเจ้าหน้าที่", payload: "ขอคุยกับเจ้าหน้าที่" },
        ],
        actionType: "SEND_TEXT",
        priority: 100,
        isActive: true,
      },
    });
  }

  // 10. Sample Visual Flow (Published)
  const existingFlow = await prisma.chatbotWorkflow.findFirst({ where: { name: "MSC Sales & PC Builder Flow" } });
  if (!existingFlow) {
    await prisma.chatbotWorkflow.create({
      data: {
        name: "MSC Sales & PC Builder Flow",
        description: "โฟลว์ต้อนรับลูกค้า วิเคราะห์ความต้องการ และส่งต่อให้ AI Sales Agent หรือเจ้าหน้าที่",
        triggerKey: "start_sales_flow",
        status: WorkflowStatus.PUBLISHED,
        version: 1,
        maxSteps: 15,
        publishedAt: new Date(),
        nodes: {
          create: [
            { nodeKey: "start-1", type: "start", label: "Start", positionX: 60, positionY: 120, configJson: {} },
            { nodeKey: "msg-1", type: "send_message", label: "Welcome", positionX: 280, positionY: 120, configJson: { text: "สวัสดีครับ MSC AI Sales Assistant ยินดีให้บริการครับ" } },
            { nodeKey: "cond-1", type: "condition", label: "ต้องการจัดสเปก?", positionX: 520, positionY: 120, configJson: { field: "text", operator: "contains", value: "จัดสเปก" } },
            { nodeKey: "ai-builder", type: "ai_agent", label: "PC Builder Agent", positionX: 780, positionY: 40, configJson: { agentKey: "pc_builder" } },
            { nodeKey: "ai-sales", type: "ai_agent", label: "Computer Sales Agent", positionX: 780, positionY: 200, configJson: { agentKey: "computer_sales" } },
            { nodeKey: "end-1", type: "end", label: "End", positionX: 1040, positionY: 120, configJson: {} },
          ],
        },
        edges: {
          create: [
            { edgeKey: "e1", sourceNode: "start-1", targetNode: "msg-1" },
            { edgeKey: "e2", sourceNode: "msg-1", targetNode: "cond-1" },
            { edgeKey: "e3", sourceNode: "cond-1", targetNode: "ai-builder", sourceHandle: "true", condition: "true" },
            { edgeKey: "e4", sourceNode: "cond-1", targetNode: "ai-sales", sourceHandle: "false", condition: "false" },
            { edgeKey: "e5", sourceNode: "ai-builder", targetNode: "end-1" },
            { edgeKey: "e6", sourceNode: "ai-sales", targetNode: "end-1" },
          ],
        },
      },
    });
  }

  console.log("Seed completed successfully!");
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
