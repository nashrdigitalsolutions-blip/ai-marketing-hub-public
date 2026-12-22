import {
  BarChart3,
  Bot,
  BookOpenText,
  CalendarDays,
  CheckCheck,
  Contact,
  Inbox,
  LayoutDashboard,
  Megaphone,
  MessageSquareText,
  Settings,
  Share2,
  Sparkles,
  TrendingUp,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import type { Permission } from "@aimh/shared";

/** Modules up to this phase are fully built; later ones show a "ships in phase N" preview. */
export const BUILT_THROUGH_PHASE = 8;

export interface NavItem {
  title: string;
  href: string;
  icon: LucideIcon;
  permission: Permission;
  /** Development phase in which the module is fully implemented. */
  phase: number;
  description: string;
  features: string[];
}

export interface NavSection {
  label: string;
  items: NavItem[];
}

export const NAV_SECTIONS: NavSection[] = [
  {
    label: "Overview",
    items: [
      {
        title: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        permission: "dashboard:read",
        phase: 1,
        description: "Cross-brand performance at a glance.",
        features: [],
      },
      {
        title: "Social Accounts",
        href: "/accounts",
        icon: Share2,
        permission: "social:read",
        phase: 2,
        description: "Connect Instagram Professional accounts and Facebook Pages through official Meta OAuth.",
        features: [
          "Meta OAuth connection (no passwords, no scraping)",
          "Token status, expiry warnings and one-click reconnect",
          "Disconnect and multi-account publishing selection",
          "Mock Social API mode with clearly labelled simulated data",
        ],
      },
    ],
  },
  {
    label: "Create & Publish",
    items: [
      {
        title: "Content Studio",
        href: "/content",
        icon: Sparkles,
        permission: "content:read",
        phase: 3,
        description: "Generate on-brand captions, reel scripts, carousels and hashtags with a local AI model.",
        features: [
          "English, Urdu and Roman Urdu generation via Ollama",
          "Platform-specific variants for Instagram and Facebook",
          "Generate, regenerate, edit, approve, schedule, duplicate and preview",
          "Grounded strictly in brand knowledge — never invents prices or policies",
        ],
      },
      {
        title: "Content Calendar",
        href: "/calendar",
        icon: CalendarDays,
        permission: "content:read",
        phase: 3,
        description: "Plan and schedule posts across every account.",
        features: [
          "Monthly, weekly, daily and list views with drag-and-drop",
          "Recurring schedules and multi-account scheduling",
          "Background scheduler with retries and duplicate-publish protection",
        ],
      },
    ],
  },
  {
    label: "Engage & Sell",
    items: [
      {
        title: "Unified Inbox",
        href: "/inbox",
        icon: Inbox,
        permission: "inbox:read",
        phase: 4,
        description: "Instagram DMs, Messenger and comments in a single queue.",
        features: [
          "Real-time Meta webhooks with signature verification",
          "AI replies with confidence scores and human handoff",
          "Per-conversation AI / Human mode",
          "Complaints and refunds always escalated; 24h window respected",
        ],
      },
      {
        title: "Comments",
        href: "/comments",
        icon: MessageSquareText,
        permission: "inbox:read",
        phase: 6,
        description: "Facebook and Instagram comments classified, answered and moderated by the Comment agent.",
        features: [
          "Buyer, question, complaint and spam detection",
          "Public answers grounded in brand knowledge",
          "Spam hidden via the official moderation API",
          "One private reply per comment, sent by a person",
        ],
      },
      {
        title: "AI Agents",
        href: "/agents",
        icon: Bot,
        permission: "settings:read",
        phase: 4,
        description: "Configure the content, support, sales, lead, comment, ads and analytics agents per brand.",
        features: ["Per-brand model selection", "Confidence thresholds", "Approval policies", "Agent activity log"],
      },
      {
        title: "CRM & Leads",
        href: "/leads",
        icon: Contact,
        permission: "crm:read",
        phase: 5,
        description: "Capture, score and follow up on leads from every channel.",
        features: ["AI lead scoring (Hot / Warm / Cold)", "Follow-up tasks and notifications", "Search, filters and CSV export", "Consent tracking"],
      },
      {
        title: "Sales Pipeline",
        href: "/pipeline",
        icon: TrendingUp,
        permission: "crm:read",
        phase: 5,
        description: "Consultative sales assistance from first message to order.",
        features: ["Kanban pipeline", "Live price & stock lookups", "Official checkout links only", "No unauthorised discounts"],
      },
      {
        title: "Ad Campaigns",
        href: "/ads",
        icon: Megaphone,
        permission: "ads:read",
        phase: 6,
        description: "Meta Marketing API analytics and AI recommendations.",
        features: ["Spend, CTR, CPC, CPM, CPL and conversions", "AI ad copy and creative suggestions", "Budget changes require approval", "Hard spend limits"],
      },
      {
        title: "Analytics",
        href: "/analytics",
        icon: BarChart3,
        permission: "analytics:read",
        phase: 7,
        description: "Daily, weekly and monthly performance with AI-written reports.",
        features: ["Brand and account comparison", "Content and campaign performance", "AI daily report", "Actual vs simulated data labelling"],
      },
    ],
  },
  {
    label: "Control",
    items: [
      {
        title: "Approval Center",
        href: "/approvals",
        icon: CheckCheck,
        permission: "approval:read",
        phase: 7,
        description: "Every important or financial AI action waits here for a human decision.",
        features: ["Approve, reject, edit and preview", "AI reasoning summary", "Execution status tracking", "Financial actions need admin approval"],
      },
      {
        title: "Brand Knowledge",
        href: "/knowledge",
        icon: BookOpenText,
        permission: "brand:read",
        phase: 2,
        description: "Products, prices, inventory, FAQs and policies that ground every AI agent.",
        features: ["Brand profile, colours and voice", "Products, prices and inventory", "FAQs, shipping and return policies", "Strict per-brand isolation"],
      },
      {
        title: "Automation Workflows",
        href: "/automations",
        icon: Workflow,
        permission: "automation:read",
        phase: 7,
        description: "Self-hosted n8n workflows driven by the platform API.",
        features: ["10 importable n8n workflows", "Run history and failure logs", "Enable / disable per workflow", "No secrets inside workflow JSON"],
      },
      {
        title: "Settings",
        href: "/settings",
        icon: Settings,
        permission: "settings:read",
        phase: 1,
        description: "Workspace, team, security and system status.",
        features: [],
      },
    ],
  },
];

export const NAV_ITEMS = NAV_SECTIONS.flatMap((s) => s.items);

export function findNavItem(href: string): NavItem | undefined {
  return NAV_ITEMS.find((i) => i.href === href);
}
