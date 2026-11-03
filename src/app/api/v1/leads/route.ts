import { z } from "zod";
import { createLead, listLeads } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = S.pageQuery.extend({ status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED", "CONVERTED"]).optional() });

export const GET = secured({ permission: "crm.read", query }, ({ query }) => listLeads(db, query));

export const POST = secured({ permission: "crm.write", body: z.object(S.leadFields), status: 201 }, ({ user, body }) => createLead(db, user, body));
