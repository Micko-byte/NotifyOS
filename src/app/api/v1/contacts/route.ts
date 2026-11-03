import { z } from "zod";
import { createContact, listContacts } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = S.pageQuery.extend({ organisationId: S.id.optional() });

export const GET = secured({ permission: "crm.read", query }, ({ query }) => listContacts(db, query));

export const POST = secured({ permission: "crm.write", body: z.object(S.contactFields), status: 201 }, ({ user, body }) => createContact(db, user, body));
