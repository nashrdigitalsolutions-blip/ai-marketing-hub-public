import { prisma } from "@aimh/database";
import { apiHandler, errors, json } from "@/lib/api";

export const DELETE = apiHandler({}, async ({ session, params }) => {
  const { count } = await prisma.session.deleteMany({ where: { id: params.id!, userId: session.user.id } });
  if (!count) throw errors.notFound("Session not found");
  return json({ ok: true });
});
