import { z } from "zod";
import { createInvitation, listInvitations } from "@services/identity";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";
import { inviteLink } from "@/lib/server/links";

const body = z.object({
  email: z.string().email().max(254),
  name: z.string().trim().min(1).max(120).optional(),
  roles: z.array(z.string().max(64)).min(1).max(20),
});

export const GET = secured({ permission: "users.manage" }, () => listInvitations(db));

// No email provider is configured, so the link goes back to the admin to deliver. It is shown once.
export const POST = secured({ permission: "users.manage", body, status: 201 }, async ({ user, body }) => {
  const issued = await createInvitation(db, user, { email: body.email, name: body.name, roleNames: body.roles });
  return { id: issued.id, email: issued.email, expiresAt: issued.expiresAt, link: inviteLink(issued.token) };
});
