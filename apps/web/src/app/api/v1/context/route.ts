import { cookies } from "next/headers";
import { prisma } from "@aimh/database";
import { selectContextSchema } from "@aimh/shared";
import { apiHandler, errors, json } from "@/lib/api";
import { ACCOUNT_COOKIE, BRAND_COOKIE } from "@/lib/auth/constants";
import { env } from "@/lib/env";

const cookieOpts = { httpOnly: true, sameSite: "lax" as const, secure: env.isProd, path: "/", maxAge: 60 * 60 * 24 * 90 };

/** Sets the active brand / social account for the top navigation selectors. */
export const POST = apiHandler({ body: selectContextSchema }, async ({ session, body }) => {
  const orgId = session.user.organizationId;
  const jar = await cookies();

  if (body.brandId !== undefined) {
    if (body.brandId) {
      const brand = await prisma.brand.findFirst({ where: { id: body.brandId, organizationId: orgId }, select: { id: true } });
      if (!brand) throw errors.notFound("Brand not found");
      jar.set(BRAND_COOKIE, brand.id, cookieOpts);
    } else {
      jar.delete(BRAND_COOKIE);
    }
    // Changing brand always resets the account filter.
    if (body.socialAccountId === undefined) jar.delete(ACCOUNT_COOKIE);
  }

  if (body.socialAccountId !== undefined) {
    if (body.socialAccountId) {
      const account = await prisma.socialAccount.findFirst({
        where: { id: body.socialAccountId, organizationId: orgId },
        select: { id: true },
      });
      if (!account) throw errors.notFound("Social account not found");
      jar.set(ACCOUNT_COOKIE, account.id, cookieOpts);
    } else {
      jar.delete(ACCOUNT_COOKIE);
    }
  }

  return json({ ok: true });
});
