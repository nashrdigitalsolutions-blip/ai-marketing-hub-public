/**
 * Development seed. All social/ads/inbox data created here is flagged
 * `isMock = true` and is shown in the UI as SIMULATED.
 *
 *   npm run db:seed            → seeds once (skips if the demo org exists)
 *   npm run db:seed:fresh      → deletes ONLY the seeded demo orgs, then re-seeds
 */
import { randomBytes } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import { hashPassword } from "@aimh/shared/server";
// Pure scoring rules (no database access), shared with the lead agent.
import { scoreLead } from "../../crm/src/scoring";
import { STAGE_PROBABILITY } from "../../crm/src/pipeline";
import { followUpTitle, taskPriority } from "../../crm/src/followup";

const prisma = new PrismaClient();

const DEMO_SLUG = "demo-agency";
const RIVAL_SLUG = "rival-tenant";
/** Set DEMO_PASSWORD to choose it; otherwise a random one is generated and printed once. Never commit a real one. */
export const DEMO_PASSWORD = process.env.DEMO_PASSWORD || `Demo-${randomBytes(9).toString("base64url")}1a`;

// ── deterministic PRNG so every seed produces the same dataset ──
let state = 20261212;
function rand(): number {
  state = (state * 1664525 + 1013904223) % 4294967296;
  return state / 4294967296;
}
const int = (min: number, max: number) => Math.floor(rand() * (max - min + 1)) + min;
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rand() * arr.length)]!;
const DAY = 86_400_000;
const now = new Date();
const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
/** A moment `d` days ago at the given local hour, never in the future. */
const daysAgo = (d: number, hour = int(9, 21)) => {
  const t = startOfToday.getTime() - d * DAY + hour * 3_600_000 + int(0, 59) * 60_000;
  return new Date(Math.min(t, now.getTime() - int(5, 240) * 60_000));
};
const daysAhead = (d: number, hour = int(10, 20)) => new Date(startOfToday.getTime() + d * DAY + hour * 3_600_000);

interface BrandSeed {
  name: string;
  slug: string;
  industry: string;
  description: string;
  website: string;
  colors: [string, string, string];
  voice: string;
  audience: string;
  language: string;
  shipping: string;
  returns: string;
  email: string;
  phone: string;
  products: { name: string; sku: string; price: number; description: string; qty: number }[];
  faqs: { q: string; a: string }[];
  captions: string[];
  hashtags: string[];
}

const BRANDS: BrandSeed[] = [
  {
    name: "Noor Organics",
    slug: "noor-organics",
    industry: "Beauty & Skincare",
    description: "Small-batch organic skincare made with locally sourced botanicals.",
    website: "https://noor-organics.example.com",
    colors: ["#0F766E", "#134E4A", "#FBBF24"],
    voice: "Warm, calm and reassuring. Educational, never pushy. Short sentences, gentle emojis (🌿✨).",
    audience: "Women 20–40 in Pakistani metro cities interested in natural self-care.",
    language: "en",
    shipping: "Nationwide delivery in 3–5 working days. Free shipping on orders above PKR 3,000. Cash on delivery available.",
    returns: "Unopened products can be returned within 7 days of delivery. Opened products are non-returnable for hygiene reasons.",
    email: "care@noor-organics.example.com",
    phone: "+92 300 0000001",
    products: [
      { name: "Vitamin C Brightening Serum", sku: "NO-SER-VC30", price: 2450, description: "30ml serum with 10% vitamin C and hyaluronic acid.", qty: 64 },
      { name: "Rose Water Toner", sku: "NO-TON-RW100", price: 1250, description: "Steam-distilled rose water, alcohol free, 100ml.", qty: 120 },
      { name: "Aloe Night Repair Cream", sku: "NO-CRM-AL50", price: 1890, description: "Overnight cream with aloe vera and shea butter.", qty: 4 },
      { name: "Herbal Hair Oil", sku: "NO-OIL-HB120", price: 990, description: "Cold-pressed blend of amla, coconut and rosemary oils.", qty: 0 },
    ],
    faqs: [
      { q: "Are your products cruelty free?", a: "Yes. None of our products or ingredients are tested on animals." },
      { q: "Is cash on delivery available?", a: "Yes, cash on delivery is available nationwide." },
      { q: "Is the serum suitable for sensitive skin?", a: "It is formulated for most skin types; we recommend a patch test 24 hours before first use." },
    ],
    captions: [
      "Glow that starts with nature 🌿 Our Vitamin C serum is back in stock.",
      "Your 3-step evening ritual: cleanse, tone, repair ✨",
      "Rose water, nothing else. Pure hydration for every skin type.",
      "Behind the scenes: how we cold-press our herbal hair oil.",
      "Customer love 💛 “My skin has never felt this calm.”",
    ],
    hashtags: ["#NoorOrganics", "#OrganicSkincare", "#SkincarePakistan", "#CleanBeauty"],
  },
  {
    name: "Urban Threads",
    slug: "urban-threads",
    industry: "Fashion & Apparel",
    description: "Streetwear essentials designed in Lahore.",
    website: "https://urban-threads.example.com",
    colors: ["#4F46E5", "#111827", "#F43F5E"],
    voice: "Bold, confident and playful. Uses Roman Urdu slang naturally. Punchy hooks.",
    audience: "Gen Z and young millennials 16–30 who follow street culture.",
    language: "roman-ur",
    shipping: "Delivery in 2–4 working days in major cities, 5–7 days elsewhere. Flat PKR 250 shipping.",
    returns: "Size exchanges within 14 days if tags are attached. Sale items are final.",
    email: "hello@urban-threads.example.com",
    phone: "+92 300 0000002",
    products: [
      { name: "Oversized Heavyweight Tee", sku: "UT-TEE-OVS", price: 1999, description: "240gsm cotton, drop shoulder, unisex fit.", qty: 210 },
      { name: "Utility Cargo Pants", sku: "UT-PNT-CRG", price: 3499, description: "Relaxed fit cargo with six pockets.", qty: 38 },
      { name: "Washed Denim Jacket", sku: "UT-JKT-DNM", price: 5999, description: "Vintage wash, boxy fit.", qty: 12 },
      { name: "Logo Dad Cap", sku: "UT-CAP-LGO", price: 899, description: "Adjustable cotton cap with embroidered logo.", qty: 95 },
    ],
    faqs: [
      { q: "How do sizes run?", a: "Our tees are oversized. Size down for a regular fit — see the size chart on each product page." },
      { q: "Do you ship outside Pakistan?", a: "Not yet. We currently ship within Pakistan only." },
    ],
    captions: [
      "New drop alert 🔥 Cargo season is officially on.",
      "Oversized tee, zero effort, full vibe.",
      "Denim jacket restock — sirf 12 pieces left!",
      "Weekend fit check: tee + cargo + cap 🧢",
      "Studio diaries: sampling our next collection.",
    ],
    hashtags: ["#UrbanThreads", "#StreetwearPK", "#LahoreFashion", "#OOTD"],
  },
  {
    name: "Chai & Co",
    slug: "chai-and-co",
    industry: "Food & Beverage",
    description: "Artisanal chai blends and a cosy café in Karachi.",
    website: "https://chai-and-co.example.com",
    colors: ["#B45309", "#422006", "#FDE68A"],
    voice: "Friendly, nostalgic and community-focused. Mixes English and Urdu.",
    audience: "Tea lovers 22–45, families and office teams in Karachi.",
    language: "ur",
    shipping: "Same-day delivery in Karachi for orders before 2pm. Nationwide courier in 3–5 days.",
    returns: "Food products cannot be returned. Damaged deliveries are replaced if reported within 24 hours with photos.",
    email: "salam@chai-and-co.example.com",
    phone: "+92 300 0000003",
    products: [
      { name: "Kashmiri Chai Mix", sku: "CC-MIX-KSH", price: 750, description: "Pink tea blend with pistachio and cardamom, 250g.", qty: 80 },
      { name: "Masala Chai Box", sku: "CC-BOX-MSL", price: 1100, description: "Whole-leaf black tea with hand-ground spices, 300g.", qty: 140 },
      { name: "Chai Lover Gift Hamper", sku: "CC-HMP-GFT", price: 3500, description: "Three blends, two mugs and biscuits.", qty: 18 },
    ],
    faqs: [
      { q: "What are your café hours?", a: "Our café is open daily from 8am to 11pm." },
      { q: "Do you take bulk office orders?", a: "Yes, please share the quantity and delivery date and our team will confirm availability." },
    ],
    captions: [
      "Barish + chai = perfect combo ☔☕",
      "Kashmiri chai, the way Nani made it.",
      "Office chai break sorted — bulk orders open.",
      "Gift hamper for the chai lover in your life 🎁",
      "Sunday mornings at the café.",
    ],
    hashtags: ["#ChaiAndCo", "#KarachiCafe", "#ChaiLovers", "#KashmiriChai"],
  },
];

const FIRST_NAMES = ["Ayesha", "Hamza", "Zainab", "Bilal", "Fatima", "Usman", "Hira", "Ali", "Mahnoor", "Saad", "Iqra", "Danish", "Sana", "Omar", "Maryam", "Fahad"];
const LAST_NAMES = ["Khan", "Ahmed", "Malik", "Qureshi", "Siddiqui", "Raza", "Butt", "Shah", "Iqbal", "Hussain"];

const INBOX_SCRIPTS: { channel: "INSTAGRAM_DM" | "MESSENGER" | "INSTAGRAM_COMMENT" | "FACEBOOK_COMMENT"; intent: string; sentiment: string; customer: string; reply?: string; confidence: number; status: "OPEN" | "PENDING" | "ESCALATED" | "RESOLVED"; mode: "AI" | "HUMAN" }[] = [
  { channel: "INSTAGRAM_DM", intent: "price_inquiry", sentiment: "neutral", customer: "Price kya hai is ki? Delivery Lahore mein kitne din?", reply: "Thanks for asking! The price is listed on our product page, and delivery to Lahore usually takes 2–4 working days.", confidence: 0.93, status: "RESOLVED", mode: "AI" },
  { channel: "MESSENGER", intent: "availability", sentiment: "positive", customer: "Is this available in stock? I want to order 2.", reply: "Let me confirm current stock for you — one moment please.", confidence: 0.71, status: "PENDING", mode: "AI" },
  { channel: "INSTAGRAM_DM", intent: "complaint", sentiment: "negative", customer: "My order arrived damaged and nobody is replying. Very disappointed.", confidence: 0.42, status: "ESCALATED", mode: "HUMAN" },
  { channel: "INSTAGRAM_COMMENT", intent: "buying_intent", sentiment: "positive", customer: "Need this! How do I order?", reply: "So glad you like it! You can order through the link in our bio 💛", confidence: 0.9, status: "RESOLVED", mode: "AI" },
  { channel: "FACEBOOK_COMMENT", intent: "spam", sentiment: "neutral", customer: "Earn $500/day from home, DM me!!!", confidence: 0.97, status: "RESOLVED", mode: "AI" },
  { channel: "MESSENGER", intent: "refund_request", sentiment: "negative", customer: "I want a refund for my last order.", confidence: 0.35, status: "ESCALATED", mode: "HUMAN" },
  { channel: "INSTAGRAM_DM", intent: "shipping_inquiry", sentiment: "neutral", customer: "Do you deliver to Quetta?", reply: "Yes, we deliver nationwide. Delivery outside major cities can take a few extra days.", confidence: 0.88, status: "OPEN", mode: "AI" },
  { channel: "MESSENGER", intent: "order_status", sentiment: "neutral", customer: "Where is my order #4821?", confidence: 0.55, status: "OPEN", mode: "HUMAN" },
];

const WORKFLOWS = [
  { key: "content-publishing", name: "Automated Content Creation & Scheduling", trigger: "SCHEDULE", schedule: "*/5 * * * *" },
  { key: "inbox-automation", name: "Instagram & Facebook Inbox Automation", trigger: "WEBHOOK", schedule: null },
  { key: "lead-generation", name: "AI Lead Qualification & CRM Updates", trigger: "EVENT", schedule: null },
  { key: "comment-automation", name: "Facebook & Instagram Comment Automation", trigger: "WEBHOOK", schedule: null },
  { key: "ads-analytics", name: "Meta Ads Analytics & Recommendations", trigger: "SCHEDULE", schedule: "0 */6 * * *" },
  { key: "daily-report", name: "Daily Marketing Report", trigger: "SCHEDULE", schedule: "0 8 * * *" },
  { key: "approval-notifications", name: "Approval Notifications", trigger: "EVENT", schedule: null },
  { key: "publishing-retry", name: "Failed Publishing Retry System", trigger: "SCHEDULE", schedule: "*/15 * * * *" },
  { key: "account-health", name: "Account Health Monitoring", trigger: "SCHEDULE", schedule: "0 * * * *" },
  { key: "lead-follow-up", name: "Lead Follow-up Task Creation", trigger: "SCHEDULE", schedule: "0 9 * * *" },
] as const;

async function clearSeededOrgs() {
  const orgs = await prisma.organization.findMany({ where: { slug: { in: [DEMO_SLUG, RIVAL_SLUG] } }, select: { id: true } });
  const ids = orgs.map((o) => o.id);
  if (!ids.length) return;
  // Users reference the org with cascade; delete explicitly for clarity.
  await prisma.user.deleteMany({ where: { organizationId: { in: ids } } });
  await prisma.organization.deleteMany({ where: { id: { in: ids } } });
  console.log(`Removed ${ids.length} previously seeded organization(s).`);
}

async function seedDemoOrg() {
  const passwordHash = await hashPassword(DEMO_PASSWORD);

  const org = await prisma.organization.create({
    data: { name: "Demo Agency", slug: DEMO_SLUG, timezone: "Asia/Karachi", currency: "PKR", adSpendDailyLimit: new Prisma.Decimal(30000) },
  });

  const userDefs = [
    { email: "owner@demo.local", name: "Sara Owner", role: "OWNER" },
    { email: "admin@demo.local", name: "Adeel Admin", role: "ADMIN" },
    { email: "manager@demo.local", name: "Mehwish Manager", role: "MANAGER" },
    { email: "agent@demo.local", name: "Arslan Agent", role: "AGENT" },
    { email: "viewer@demo.local", name: "Vania Viewer", role: "VIEWER" },
  ] as const;
  const users = await Promise.all(
    userDefs.map((u) =>
      prisma.user.create({ data: { ...u, organizationId: org.id, passwordHash, lastLoginAt: daysAgo(int(0, 3)) } }),
    ),
  );
  const [owner, , manager, agent] = users;

  for (const [bIdx, b] of BRANDS.entries()) {
    const brand = await prisma.brand.create({
      data: {
        organizationId: org.id,
        name: b.name,
        slug: b.slug,
        industry: b.industry,
        description: b.description,
        website: b.website,
        primaryColor: b.colors[0],
        secondaryColor: b.colors[1],
        accentColor: b.colors[2],
        voice: b.voice,
        targetAudience: b.audience,
        shippingPolicy: b.shipping,
        returnPolicy: b.returns,
        contactEmail: b.email,
        contactPhone: b.phone,
        defaultLanguage: b.language,
      },
    });

    // Social accounts (simulated)
    const tokenStates = [
      { status: "CONNECTED", tokenStatus: "VALID", exp: 50 },
      { status: "CONNECTED", tokenStatus: bIdx === 1 ? "EXPIRING" : "VALID", exp: bIdx === 1 ? 4 : 45 },
    ] as const;
    const accounts = await Promise.all(
      (["INSTAGRAM", "FACEBOOK"] as const).map((platform, i) => {
        const expired = bIdx === 2 && platform === "FACEBOOK";
        const ts = tokenStates[i]!;
        return prisma.socialAccount.create({
          data: {
            organizationId: org.id,
            brandId: brand.id,
            platform,
            externalId: `mock_${platform.toLowerCase()}_${b.slug}`,
            name: platform === "INSTAGRAM" ? `@${b.slug.replace(/-/g, "")}` : `${b.name}`,
            username: b.slug.replace(/-/g, ""),
            status: expired ? "EXPIRED" : ts.status,
            tokenStatus: expired ? "EXPIRED" : ts.tokenStatus,
            tokenExpiresAt: expired ? daysAgo(2) : daysAhead(ts.exp),
            scopes: platform === "INSTAGRAM"
              ? ["instagram_basic", "instagram_content_publish", "instagram_manage_messages", "instagram_manage_comments"]
              : ["pages_show_list", "pages_manage_posts", "pages_messaging", "pages_read_engagement"],
            followers: platform === "INSTAGRAM" ? int(8000, 42000) : int(3000, 18000),
            isMock: true,
            parentExternalId: platform === "INSTAGRAM" ? `mock_facebook_${b.slug}` : null,
            lastSyncedAt: expired ? daysAgo(2) : daysAgo(0),
            lastError: expired ? "Access token expired. Reconnect the account to resume publishing." : null,
          },
        });
      }),
    );

    // Products + inventory
    const products = [];
    for (const p of b.products) {
      const product = await prisma.product.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          name: p.name,
          sku: p.sku,
          description: p.description,
          price: new Prisma.Decimal(p.price),
          currency: "PKR",
          productUrl: `${b.website}/products/${p.sku.toLowerCase()}`,
          inventory: { create: { organizationId: org.id, location: "main", quantity: p.qty, lowStockThreshold: 5 } },
        },
      });
      products.push(product);
    }

    // Brand knowledge
    await prisma.brandKnowledge.createMany({
      data: [
        ...b.faqs.map((f) => ({ organizationId: org.id, brandId: brand.id, type: "FAQ" as const, title: f.q, content: f.a, tags: ["faq"] })),
        { organizationId: org.id, brandId: brand.id, type: "POLICY" as const, title: "Shipping policy", content: b.shipping, tags: ["shipping"] },
        { organizationId: org.id, brandId: brand.id, type: "POLICY" as const, title: "Return policy", content: b.returns, tags: ["returns"] },
        { organizationId: org.id, brandId: brand.id, type: "VOICE_GUIDE" as const, title: "Brand voice", content: b.voice, tags: ["voice"] },
      ],
    });

    // AI agent settings (one per agent per brand)
    const agentTypes = ["CONTENT", "SUPPORT", "SALES", "LEAD", "COMMENT", "ADS", "ANALYTICS"] as const;
    await prisma.aiAgentSetting.createMany({
      data: agentTypes.map((agentType) => ({
        organizationId: org.id,
        brandId: brand.id,
        agentType,
        provider: "OLLAMA" as const,
        model: "llama3.2:3b",
        temperature: agentType === "CONTENT" ? 0.8 : 0.3,
        autoExecute: agentType === "SUPPORT" || agentType === "COMMENT" || agentType === "LEAD",
        confidenceThreshold: 0.85,
        requireApproval: agentType !== "ANALYTICS",
      })),
    });

    // Published posts over the last 60 days (gives the dashboard a previous period to compare)
    for (let i = 0; i < 32; i++) {
      const publishedAt = daysAgo(int(0, 59));
      const post = await prisma.post.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          productId: rand() > 0.4 ? pick(products).id : null,
          createdById: pick([owner!.id, manager!.id, agent!.id]),
          title: `${b.name} — ${pick(["Product spotlight", "Tips", "Behind the scenes", "Customer story", "Launch"])}`,
          contentType: pick(["POST", "POST", "REEL", "CAROUSEL"] as const),
          caption: pick(b.captions),
          hashtags: b.hashtags,
          language: b.language,
          tone: "brand default",
          status: "PUBLISHED",
          scheduledAt: publishedAt,
          aiGenerated: rand() > 0.3,
          createdAt: new Date(publishedAt.getTime() - 2 * DAY),
        },
      });
      for (const acc of accounts) {
        if (acc.status === "EXPIRED" && publishedAt > daysAgo(2)) continue;
        const reach = int(800, 9000);
        await prisma.postPublication.create({
          data: {
            organizationId: org.id,
            postId: post.id,
            socialAccountId: acc.id,
            status: "PUBLISHED",
            scheduledAt: publishedAt,
            publishedAt,
            externalPostId: `mock_post_${post.id}_${acc.platform}`,
            idempotencyKey: `${post.id}:${acc.id}`,
            attempts: 1,
            isMock: true,
            reach,
            impressions: Math.round(reach * (1.3 + rand())),
            likes: Math.round(reach * (0.03 + rand() * 0.06)),
            comments: Math.round(reach * (0.002 + rand() * 0.01)),
            shares: Math.round(reach * rand() * 0.008),
            saves: Math.round(reach * rand() * 0.012),
          },
        });
      }
    }

    // Upcoming scheduled, failed, draft and pending-approval posts
    const upcoming: { status: "SCHEDULED" | "FAILED" | "DRAFT" | "PENDING_APPROVAL" | "APPROVED"; when: Date | null }[] = [
      ...Array.from({ length: 4 }, (_, i) => ({ status: "SCHEDULED" as const, when: daysAhead(i + int(0, 2)) })),
      { status: "FAILED", when: daysAgo(1) },
      { status: "DRAFT", when: null },
      { status: "PENDING_APPROVAL", when: daysAhead(3) },
      { status: "APPROVED", when: null },
    ];
    for (const u of upcoming) {
      const post = await prisma.post.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          productId: pick(products).id,
          createdById: pick([manager!.id, agent!.id]),
          title: `${b.name} — ${pick(["Weekend promo", "New arrival", "Tips & tricks", "Testimonial"])}`,
          contentType: pick(["POST", "REEL", "CAROUSEL"] as const),
          caption: pick(b.captions),
          hashtags: b.hashtags,
          language: b.language,
          status: u.status,
          scheduledAt: u.when,
          aiGenerated: true,
        },
      });
      if (u.status === "SCHEDULED" || u.status === "FAILED") {
        for (const acc of accounts) {
          await prisma.postPublication.create({
            data: {
              organizationId: org.id,
              postId: post.id,
              socialAccountId: acc.id,
              status: u.status === "FAILED" ? "FAILED" : "PENDING",
              scheduledAt: u.when,
              idempotencyKey: `${post.id}:${acc.id}`,
              attempts: u.status === "FAILED" ? 3 : 0,
              lastError: u.status === "FAILED" ? "(Simulated) Media container processing timed out." : null,
              isMock: true,
            },
          });
        }
      }
      if (u.status === "PENDING_APPROVAL") {
        await prisma.approval.create({
          data: {
            organizationId: org.id,
            brandId: brand.id,
            socialAccountId: accounts[0]!.id,
            type: "CONTENT_PUBLISH",
            riskLevel: "LOW",
            title: `Publish "${post.title}"`,
            summary: post.caption,
            aiReasoning: "Caption follows the brand voice guide and references only catalogue facts. Scheduled during the brand's highest-engagement window.",
            requestedByAgent: "Content Agent",
            createdAt: daysAgo(int(0, 2)),
            entityType: "post",
            entityId: post.id,
            payload: { postId: post.id, accounts: accounts.map((a) => a.id) },
          },
        });
      }
    }

    // Customers, conversations, messages
    const customers = [];
    for (let i = 0; i < 10; i++) {
      const name = `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`;
      const platform = pick(["INSTAGRAM", "FACEBOOK"] as const);
      customers.push(
        await prisma.customer.create({
          data: {
            organizationId: org.id,
            brandId: brand.id,
            platform,
            externalId: `mock_user_${b.slug}_${i}`,
            name,
            username: name.toLowerCase().replace(/\s+/g, "."),
            consentStatus: pick(["UNKNOWN", "GRANTED", "GRANTED"] as const),
            isMock: true,
          },
        }),
      );
    }

    for (const [i, script] of INBOX_SCRIPTS.entries()) {
      const customer = customers[i]!;
      const isComment = script.channel.endsWith("COMMENT");
      const account = accounts.find((a) => (script.channel.startsWith("INSTAGRAM") ? a.platform === "INSTAGRAM" : a.platform === "FACEBOOK"))!;
      const inboundAt = daysAgo(int(0, 3), int(8, 22));
      const convo = await prisma.conversation.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          socialAccountId: account.id,
          customerId: customer.id,
          assignedToId: script.mode === "HUMAN" ? agent!.id : null,
          channel: script.channel,
          externalThreadId: `mock_thread_${b.slug}_${i}`,
          mode: script.mode,
          status: script.status,
          priority: script.status === "ESCALATED" ? 2 : 0,
          subject: isComment ? "Comment on recent post" : null,
          lastInboundAt: inboundAt,
          lastMessageAt: script.reply ? new Date(inboundAt.getTime() + 90_000) : inboundAt,
          unreadCount: script.status === "RESOLVED" ? 0 : int(1, 3),
          lastIntent: script.intent,
          escalationReason:
            script.intent === "complaint" ? "Complaint detected" : script.intent === "refund_request" ? "Refund request" : script.mode === "HUMAN" ? "Order status needs a human (no order system connected)" : null,
          isMock: true,
        },
      });
      await prisma.message.create({
        data: {
          organizationId: org.id,
          conversationId: convo.id,
          direction: "INBOUND",
          senderType: "CUSTOMER",
          content: script.customer,
          externalMessageId: `mock_msg_${convo.id}_1`,
          intent: script.intent,
          sentiment: script.sentiment,
          status: "RECEIVED",
          processedAt: inboundAt,
          createdAt: inboundAt,
          // The Comment agent hid spam through the (simulated) moderation API.
          ...(isComment && script.intent === "spam" ? { isHidden: true, hiddenAt: new Date(inboundAt.getTime() + 60_000), hiddenBy: "AI" } : {}),
        },
      });
      if (script.reply) {
        const autoSent = script.confidence >= 0.85;
        const reply = await prisma.message.create({
          data: {
            organizationId: org.id,
            conversationId: convo.id,
            direction: "OUTBOUND",
            senderType: "AI",
            content: script.reply,
            aiConfidence: script.confidence,
            aiSimulated: true,
            intent: script.intent,
            aiReasoning: autoSent
              ? "(Simulated) Routine question answered from brand knowledge with high confidence."
              : "(Simulated) Confidence is below the auto-reply threshold, so a human must approve this reply.",
            status: autoSent ? "SENT" : "PENDING_APPROVAL",
            sentAt: autoSent ? new Date(inboundAt.getTime() + 90_000) : null,
            createdAt: new Date(inboundAt.getTime() + 90_000),
          },
        });
        if (!autoSent) {
          await prisma.approval.create({
            data: {
              organizationId: org.id,
              brandId: brand.id,
              socialAccountId: account.id,
              type: "AI_REPLY",
              riskLevel: "MEDIUM",
              title: `AI reply to ${customer.name}`,
              summary: script.reply,
              aiReasoning: `Confidence ${(script.confidence * 100).toFixed(0)}% is below the 85% auto-reply threshold; stock level must be confirmed by a human.`,
              requestedByAgent: "Support Agent",
              createdAt: new Date(inboundAt.getTime() + 95_000),
              entityType: "message",
              entityId: reply.id,
              payload: { conversationId: convo.id, messageId: reply.id, reply: script.reply, confidence: script.confidence },
            },
          });
        }
      }
    }

    // Leads + opportunities (scored with the same explainable model the lead agent uses)
    const convoRows = await prisma.conversation.findMany({ where: { brandId: brand.id }, select: { id: true, customerId: true, channel: true, socialAccountId: true } });
    // Spammers and complainers are not sales leads.
    const notLeads = new Set((await prisma.conversation.findMany({ where: { brandId: brand.id, lastIntent: { in: ["spam", "complaint", "refund_request"] } }, select: { customerId: true } })).map((c) => c.customerId));
    const leadCustomers = customers.filter((c) => !notLeads.has(c.id));
    const SOURCE_BY_CHANNEL = { INSTAGRAM_DM: "INSTAGRAM_DM", MESSENGER: "MESSENGER", FACEBOOK_COMMENT: "COMMENT", INSTAGRAM_COMMENT: "COMMENT" } as const;
    const statuses = ["NEW", "NEW", "CONTACTED", "CONTACTED", "QUALIFIED", "QUALIFIED", "PROPOSAL", "WON", "LOST"] as const;
    const INTENT_SETS: Record<string, number>[] = [
      { buying_intent: 1, price_inquiry: 1 },
      { price_inquiry: 1 },
      { availability: 1, price_inquiry: 1 },
      { product_question: 1 },
      { shipping_inquiry: 1, price_inquiry: 1 },
      { buying_intent: 2, availability: 1 },
    ];
    for (let i = 0; i < 26; i++) {
      const status = pick(statuses);
      const customer = rand() > 0.5 && leadCustomers.length ? pick(leadCustomers) : null;
      const product = pick(products);
      const createdAt = daysAgo(status === "WON" ? int(2, 10) : int(0, 59)); // recent wins make the demo pipeline realistic
      const closed = status === "WON" || status === "LOST";
      const lastInteractionAt = closed ? new Date(createdAt.getTime() + int(1, 72) * 3_600_000) : daysAgo(int(0, Math.min(20, 59)));
      const signals = {
        intents: pick(INTENT_SETS),
        messageCount: int(1, 7),
        urgency: pick(["now", "week", "month", null, null] as const),
        quantity: rand() > 0.6 ? int(2, 4) : null,
        askedDiscount: rand() > 0.85,
        negative: false,
      };
      const phone = rand() > 0.55 ? `0300${int(1000000, 9999999)}` : null;
      const budget = rand() > 0.7 ? `PKR ${int(2, 12) * 1000}` : null;
      const hasOpp = ["QUALIFIED", "PROPOSAL", "WON", "LOST"].includes(status);
      const scored = scoreLead({
        signals,
        hasPhone: !!phone,
        hasEmail: false,
        hasBudget: !!budget,
        hasProductInterest: true,
        inStock: true,
        lastInteractionAt,
        consent: "GRANTED",
        status,
        hasOpenOpportunity: hasOpp && !closed,
        now: new Date(),
      });
      const assignedToId = rand() > 0.3 ? pick([manager!.id, agent!.id]) : null;
      const timeframe = signals.urgency === "now" ? "Today / urgent" : signals.urgency === "week" ? "This week" : signals.urgency === "month" ? "This month / for an occasion" : null;
      // A lead linked to a conversation comes from that conversation's channel and account.
      const convo = customer ? convoRows.find((c) => c.customerId === customer.id) : undefined;
      const lead = await prisma.lead.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          socialAccountId: convo?.socialAccountId ?? pick(accounts).id,
          customerId: customer?.id ?? null,
          conversationId: convo?.id ?? null,
          assignedToId,
          name: customer?.name ?? `${pick(FIRST_NAMES)} ${pick(LAST_NAMES)}`,
          phone,
          budget,
          source: convo ? SOURCE_BY_CHANNEL[convo.channel] : pick(["INSTAGRAM_DM", "MESSENGER", "COMMENT", "AD", "WEBSITE", "MANUAL"] as const),
          productInterest: product.name,
          purchaseTimeframe: timeframe,
          score: scored.score,
          status,
          category: scored.category,
          scoreBreakdown: scored.breakdown as unknown as Prisma.InputJsonValue,
          signals: signals as unknown as Prisma.InputJsonValue,
          scoredAt: new Date(),
          consentStatus: pick(["GRANTED", "UNKNOWN"] as const),
          lastInteractionAt,
          nextFollowUpAt: closed ? null : daysAhead(int(-2, 5)),
          lostReason: status === "LOST" ? pick(["Chose another brand", "Price too high", "No response"]) : null,
          closedAt: closed ? new Date(lastInteractionAt.getTime() + int(1, 48) * 3_600_000) : null,
          isMock: true,
          createdAt,
        },
      });
      await prisma.leadActivity.create({
        data: { organizationId: org.id, leadId: lead.id, type: "CREATED", actorType: "AI", summary: "Lead created by the lead agent from a conversation (simulated)", createdAt },
      });
      if (status !== "NEW") {
        await prisma.leadActivity.create({
          data: {
            organizationId: org.id,
            leadId: lead.id,
            type: "STATUS_CHANGE",
            actorType: "USER",
            actorId: assignedToId ?? manager!.id,
            summary: `Status changed NEW → ${status}`,
            data: { from: "NEW", to: status },
            createdAt: new Date(createdAt.getTime() + 3_600_000),
          },
        });
      }
      if (signals.askedDiscount) {
        await prisma.leadActivity.create({
          data: { organizationId: org.id, leadId: lead.id, type: "AI_UPDATE", actorType: "AI", summary: "Customer asked for a discount. The AI does not offer discounts; a person decides.", createdAt: lastInteractionAt },
        });
      }
      if (!closed && lead.nextFollowUpAt && rand() > 0.35) {
        await prisma.task.create({
          data: {
            organizationId: org.id,
            brandId: brand.id,
            leadId: lead.id,
            assignedToId,
            title: followUpTitle(lead.name, scored.category, product.name),
            dueAt: lead.nextFollowUpAt,
            priority: taskPriority(scored.category),
            source: pick(["AI", "AUTOMATION", "MANUAL"]),
            createdAt,
          },
        });
      }
      if (hasOpp) {
        const qty = signals.quantity ?? int(1, 3);
        const stage = status === "QUALIFIED" ? "DISCOVERY" : status === "PROPOSAL" ? pick(["PROPOSAL", "NEGOTIATION"] as const) : status;
        await prisma.salesOpportunity.create({
          data: {
            organizationId: org.id,
            brandId: brand.id,
            leadId: lead.id,
            productId: product.id,
            ownerId: lead.assignedToId,
            title: `${qty} × ${product.name}`,
            value: new Prisma.Decimal(Number(product.price) * qty),
            stage: stage as "DISCOVERY" | "PROPOSAL" | "NEGOTIATION" | "WON" | "LOST",
            probability: STAGE_PROBABILITY[stage as "DISCOVERY"],
            checkoutUrl: product.productUrl,
            expectedCloseDate: closed ? null : daysAhead(int(2, 20)),
            closedAt: lead.closedAt,
            createdAt,
          },
        });
      }
    }
    const hot = await prisma.lead.findMany({ where: { brandId: brand.id, category: "HOT", status: { notIn: ["WON", "LOST"] } }, take: 2, orderBy: { score: "desc" } });
    for (const l of hot) {
      await prisma.notification.createMany({
        data: [owner!.id, manager!.id].map((userId) => ({
          organizationId: org.id,
          userId,
          type: "lead.hot",
          title: `Hot lead: ${l.name}`,
          body: `Interested in ${l.productInterest}. Score ${l.score}. (Simulated)`,
          href: `/leads?lead=${l.id}`,
          entityType: "lead",
          entityId: l.id,
          createdAt: daysAgo(0, int(8, 11)),
        })),
      });
    }
    // Approval Center: a pending sales offer (financial) and an important customer action.
    if (hot[0] && bIdx === 0) {
      await prisma.approval.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          type: "SALES_OFFER",
          riskLevel: "HIGH",
          title: `Offer ${hot[0].name} 10% off a 3-item order`,
          summary: `${hot[0].name} asked for a discount on 3 items (${hot[0].productInterest ?? "products"}). No discount exists in brand knowledge, so the Sales agent asked instead of offering one. (Simulated)`,
          aiReasoning: "Hot lead (high score, asked about bulk buying). Discounts are a financial commitment and not in the brand's policies: a person must decide. If approved, a team member tells the customer; nothing is sent automatically.",
          requestedByAgent: "Sales Agent",
          entityType: "lead",
          entityId: hot[0].id,
          expiresAt: daysAhead(2),
          createdAt: daysAgo(0, 3),
          payload: { leadId: hot[0].id, customer: hot[0].name, requestedDiscountPercent: 10, items: 3, simulated: true },
        },
      });
    }
    if (hot[0] && bIdx === 1) {
      await prisma.approval.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          type: "CUSTOMER_ACTION",
          riskLevel: "MEDIUM",
          title: `Replace a damaged item for ${hot[0].name}`,
          summary: `${hot[0].name} says one item arrived damaged and sent a photo. Proposed: send a replacement after checking the order. (Simulated)`,
          aiReasoning: "Complaints and replacements always go to a person. The customer is a hot lead, so a quick, careful answer matters.",
          requestedByAgent: "Support Agent",
          entityType: "lead",
          entityId: hot[0].id,
          createdAt: daysAgo(0, 5),
          payload: { leadId: hot[0].id, customer: hot[0].name, action: "Send replacement", simulated: true },
        },
      });
    }

    // A simulated ad account, campaigns + 60 days of ad metrics
    const adAccount = await prisma.adAccount.create({
      data: {
        organizationId: org.id,
        brandId: brand.id,
        externalId: `act_mock_${bIdx + 1}`,
        name: `${b.name} Ads (simulated)`,
        currency: "PKR",
        timezone: "Asia/Karachi",
        accountStatus: 1,
        status: "CONNECTED",
        tokenStatus: "VALID",
        isMock: true,
        lastSyncedAt: daysAgo(0),
      },
    });
    let leadGenCampaign: { id: string; budget: number } | null = null;
    const campaignDefs = [
      { name: `${b.name} — Awareness`, objective: "OUTCOME_AWARENESS", status: "ACTIVE", budget: int(1500, 3000) },
      { name: `${b.name} — Lead Gen`, objective: "OUTCOME_LEADS", status: bIdx === 2 ? "PAUSED" : "ACTIVE", budget: int(2500, 5000) },
    ] as const;
    for (const [cIdx, c] of campaignDefs.entries()) {
      const campaign = await prisma.campaign.create({
        data: {
          organizationId: org.id,
          brandId: brand.id,
          adAccountId: `act_mock_${bIdx + 1}`,
          adAccountRefId: adAccount.id,
          externalId: `mock_campaign_${b.slug}_${cIdx}`,
          name: c.name,
          objective: c.objective,
          status: c.status,
          dailyBudget: new Prisma.Decimal(c.budget),
          budgetLimit: new Prisma.Decimal(c.budget * 1.5),
          currency: "PKR",
          startDate: daysAgo(70),
          isMock: true,
          lastSyncedAt: daysAgo(0),
        },
      });
      if (c.objective === "OUTCOME_LEADS") leadGenCampaign = { id: campaign.id, budget: c.budget };
      const metricRows = [];
      for (let d = 59; d >= 0; d--) {
        if (c.status === "PAUSED" && d < 6) continue;
        const spend = c.budget * (0.75 + rand() * 0.25);
        const impressions = Math.round(spend * (5 + rand() * 4));
        const clicks = Math.round(impressions * (0.008 + rand() * 0.012));
        const leads = c.objective === "OUTCOME_LEADS" ? Math.round(clicks * (0.06 + rand() * 0.08)) : Math.round(clicks * 0.01);
        metricRows.push({
          organizationId: org.id,
          campaignId: campaign.id,
          date: new Date(Date.UTC(startOfToday.getFullYear(), startOfToday.getMonth(), startOfToday.getDate() - d)),
          spend: new Prisma.Decimal(spend.toFixed(2)),
          impressions,
          reach: Math.round(impressions * 0.72),
          clicks,
          leads,
          conversions: Math.round(leads * (0.15 + rand() * 0.2)),
          isMock: true,
        });
      }
      await prisma.adMetric.createMany({ data: metricRows });
    }

    // One high-risk budget approval per brand
    await prisma.approval.create({
      data: {
        organizationId: org.id,
        brandId: brand.id,
        type: "BUDGET_CHANGE",
        riskLevel: "HIGH",
        title: `Increase ${b.name} Lead Gen daily budget by 20%`,
        summary: "Cost per lead fell 18% week-over-week while lead volume rose. Recommend a 20% budget increase within the configured limit.",
        aiReasoning: "Based on 14 days of (simulated) metrics. Proposed budget remains below the campaign budget limit. Requires human approval: financial action.",
        requestedByAgent: "Ads Agent",
        createdAt: daysAgo(int(0, 1)),
        expiresAt: daysAhead(7),
        entityType: "campaign",
        entityId: leadGenCampaign!.id,
        payload: {
          action: "INCREASE_BUDGET",
          campaignId: leadGenCampaign!.id,
          currency: "PKR",
          currentDailyBudget: leadGenCampaign!.budget,
          proposedDailyBudget: Math.round(leadGenCampaign!.budget * 1.2),
          changePercent: 20,
          source: "agent",
        },
      },
    });
  }

  // A couple of decided approvals for history
  await prisma.approval.create({
    data: {
      organizationId: org.id,
      type: "SALES_OFFER",
      status: "REJECTED",
      riskLevel: "HIGH",
      title: "Offer 15% discount to a bulk lead",
      summary: "Customer asked for a discount on 20 units.",
      aiReasoning: "Discounts are not authorised in brand knowledge; escalated rather than offered.",
      requestedByAgent: "Sales Agent",
      decidedById: owner!.id,
      decidedAt: daysAgo(2),
      decisionNote: "No discounts this month.",
    },
  });

  // Automation workflows & logs
  for (const w of WORKFLOWS) {
    const wf = await prisma.automationWorkflow.create({
      data: {
        organizationId: org.id,
        key: w.key,
        name: w.name,
        trigger: w.trigger,
        schedule: w.schedule,
        isActive: true,
        lastRunAt: daysAgo(0, int(0, 12)),
        lastStatus: w.key === "publishing-retry" ? "FAILED" : "SUCCESS",
      },
    });
    await prisma.automationLog.createMany({
      data: Array.from({ length: 3 }, (_, i) => ({
        organizationId: org.id,
        workflowId: wf.id,
        event: `${w.key}.run`,
        status: (w.key === "publishing-retry" && i === 0 ? "FAILED" : "SUCCESS") as "FAILED" | "SUCCESS",
        message: w.key === "publishing-retry" && i === 0 ? "(Simulated) 1 publication still failing after 3 attempts." : "Completed",
        durationMs: int(120, 4200),
        createdAt: daysAgo(i, int(1, 20)),
      })),
    });
  }

  // Audit trail
  await prisma.auditLog.createMany({
    data: [
      { organizationId: org.id, userId: owner!.id, action: "organization.created", entityType: "organization", entityId: org.id, createdAt: daysAgo(30) },
      { organizationId: org.id, userId: owner!.id, action: "user.invited", entityType: "user", metadata: { role: "MANAGER" }, createdAt: daysAgo(29) },
      { organizationId: org.id, userId: manager!.id, action: "social_account.connected", entityType: "social_account", metadata: { simulated: true }, createdAt: daysAgo(28) },
      { organizationId: org.id, userId: owner!.id, action: "approval.rejected", entityType: "approval", createdAt: daysAgo(2) },
    ],
  });

  return org;
}

/** A second, unrelated tenant — used to prove tenant isolation in tests. */
async function seedRivalOrg() {
  const org = await prisma.organization.create({ data: { name: "Rival Tenant Ltd", slug: RIVAL_SLUG } });
  await prisma.user.create({
    data: { organizationId: org.id, email: "owner@rival.local", name: "Rival Owner", role: "OWNER", passwordHash: await hashPassword(DEMO_PASSWORD) },
  });
  const brand = await prisma.brand.create({ data: { organizationId: org.id, name: "Rival Brand", slug: "rival-brand" } });
  await prisma.socialAccount.create({
    data: { organizationId: org.id, brandId: brand.id, platform: "INSTAGRAM", externalId: "mock_instagram_rival", name: "@rivalbrand", isMock: true, tokenStatus: "VALID" },
  });
  await prisma.lead.create({ data: { organizationId: org.id, brandId: brand.id, name: "Rival Secret Lead", isMock: true } });
  return org;
}

async function main() {
  const fresh = process.argv.includes("--fresh");
  const existing = await prisma.organization.findUnique({ where: { slug: DEMO_SLUG } });
  if (existing && !fresh) {
    console.log("Demo data already present — skipping. Run `npm run db:seed:fresh` to recreate the demo organizations.");
    return;
  }
  if (fresh) await clearSeededOrgs();

  const started = Date.now();
  await seedDemoOrg();
  await seedRivalOrg();
  console.log(`\n✔ Seed complete in ${((Date.now() - started) / 1000).toFixed(1)}s (all social, inbox and ads data is SIMULATED).`);
  console.log("\n  Development logins (password for all: " + DEMO_PASSWORD + ")");
  console.log("  owner@demo.local · admin@demo.local · manager@demo.local · agent@demo.local · viewer@demo.local");
  console.log("  Change or remove these accounts before exposing the app to anyone.\n");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
