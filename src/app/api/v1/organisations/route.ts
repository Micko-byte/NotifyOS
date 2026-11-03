import { z } from "zod";
import { createOrganisation, listOrganisations } from "@services/crm";
import * as S from "@services/schemas";
import { secured } from "@/lib/server/api";
import { db } from "@/lib/server/db";

const query = S.pageQuery.extend({ clientsOnly: z.enum(["true", "false"]).optional() });

export const GET = secured({ permission: "crm.read", query }, ({ query }) => listOrganisations(db, { q: query.q, page: query.page, clientsOnly: query.clientsOnly === "true" }));

export const POST = secured({ permission: "crm.write", body: z.object(S.organisationFields), status: 201 }, ({ user, body }) => createOrganisation(db, user, body));
