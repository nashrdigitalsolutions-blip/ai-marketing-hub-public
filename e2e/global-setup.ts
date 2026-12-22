import fs from "node:fs";
import path from "node:path";
import { request, type FullConfig } from "@playwright/test";
import { authFile, DEMO_PASSWORD, emailFor, ROLES, type Role } from "./helpers";

/** Signs in once per demo role and stores the session cookie for the specs. */
export default async function globalSetup(config: FullConfig) {
  const baseURL = config.projects[0]!.use.baseURL!;
  fs.mkdirSync(path.dirname(authFile("owner")), { recursive: true });
  for (const role of [...ROLES, "rival"] as (Role | "rival")[]) {
    const ctx = await request.newContext({ baseURL, extraHTTPHeaders: { origin: baseURL } });
    const res = await ctx.post("/api/v1/auth/login", { data: { email: emailFor(role), password: DEMO_PASSWORD } });
    if (!res.ok()) {
      throw new Error(`Login as ${emailFor(role)} failed (${res.status()}): ${await res.text()}. Seed the demo data with \`npm run setup\`.`);
    }
    await ctx.storageState({ path: authFile(role) });
    await ctx.dispose();
  }
}
