import { permissionsFor } from "@aimh/shared";
import { apiHandler, json } from "@/lib/api";
import { getWorkspace } from "@/lib/workspace";

export const GET = apiHandler({}, async ({ session }) => {
  const ws = await getWorkspace(session.user.organizationId);
  return json({
    user: session.user,
    permissions: permissionsFor(session.user.role),
    sessionExpiresAt: session.expiresAt,
    workspace: {
      selectedBrandId: ws.selectedBrand?.id ?? null,
      selectedAccountId: ws.selectedAccount?.id ?? null,
      brands: ws.brands,
      accounts: ws.accounts,
    },
  });
});
