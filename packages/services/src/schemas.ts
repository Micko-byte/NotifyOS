import { z } from "zod";

const blankToNull = (value: unknown) => (value === "" ? null : value);

export const id = z.string().uuid();
/** Money travels as a string so it never passes through a float. */
export const money = z.string().trim().regex(/^\d{1,16}(\.\d{1,2})?$/, "Enter an amount such as 1500 or 1500.50");
export const quantity = z.string().trim().regex(/^\d{1,14}(\.\d{1,4})?$/, "Enter a quantity such as 1 or 2.5");
export const currency = z.string().trim().length(3).toUpperCase();

export const requiredText = (max: number) => z.string().trim().min(1, "This is required").max(max);
/** Forms send "" for an empty field. It means "clear this value". */
export const optionalText = (max: number) => z.preprocess(blankToNull, z.string().trim().max(max).nullable().optional());
export const optionalEmail = z.preprocess(blankToNull, z.string().trim().email("Enter a valid email").max(254).nullable().optional());
export const optionalId = z.preprocess(blankToNull, id.nullable().optional());
export const optionalDate = z.preprocess(blankToNull, z.coerce.date().nullable().optional());

export const pageQuery = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100000).optional(),
});

export const organisationFields = {
  name: requiredText(200),
  domain: optionalText(200),
  phone: optionalText(40),
  industry: optionalText(100),
  address: optionalText(500),
  notes: optionalText(5000),
  ownerId: optionalId,
  allowDuplicate: z.boolean().optional(),
};

export const contactFields = {
  organisationId: id,
  name: requiredText(200),
  jobTitle: optionalText(120),
  email: optionalEmail,
  phone: optionalText(40),
  allowDuplicate: z.boolean().optional(),
};

export const leadFields = {
  name: requiredText(200),
  company: optionalText(200),
  email: optionalEmail,
  phone: optionalText(40),
  source: optionalText(100),
  notes: optionalText(5000),
  ownerId: optionalId,
  campaignId: optionalId,
  allowDuplicate: z.boolean().optional(),
};

export const opportunityFields = {
  organisationId: id,
  contactId: optionalId,
  title: requiredText(200),
  value: money,
  currency: currency.optional(),
  probability: z.coerce.number().int().min(0).max(100).optional(),
  expectedCloseDate: optionalDate,
  ownerId: optionalId,
};

export const oppStage = z.enum(["NEW", "QUALIFIED", "PROPOSAL", "NEGOTIATION", "WON", "LOST"]);

export const rate = z.string().trim().regex(/^\d{1,10}(\.\d{1,8})?$/, "Enter a rate such as 129.50");
/** A tax rate as a fraction: 0.16 means 16%. */
export const taxRate = z.string().trim().regex(/^(0(\.\d{1,4})?|1(\.0{1,4})?)$/, "Enter a rate between 0 and 1, such as 0.16");
export const date = z.coerce.date();
export const reasonBody = z.object({ reason: requiredText(500), date: date.optional() });

export const hours = z.string().trim().regex(/^\d{1,2}(\.\d{1,2})?$/, "Enter hours such as 1.5");
export const optionalMoney = z.preprocess(blankToNull, money.nullable().optional());
export const optionalInt = z.preprocess(blankToNull, z.coerce.number().int().min(0).max(1000000).nullable().optional());

export const projectFields = {
  name: requiredText(200),
  organisationId: id,
  description: optionalText(5000),
  startDate: optionalDate,
  dueDate: optionalDate,
  budget: optionalMoney,
  ownerId: optionalId,
  status: z.enum(["PLANNING", "ACTIVE", "ON_HOLD", "COMPLETED", "CANCELLED"]).optional(),
};

export const taskFields = {
  title: requiredText(200),
  description: optionalText(5000),
  projectId: optionalId,
  milestoneId: optionalId,
  assigneeId: optionalId,
  priority: z.enum(["LOW", "MEDIUM", "HIGH"]).optional(),
  dueDate: optionalDate,
  status: z.enum(["TODO", "IN_PROGRESS", "REVIEW", "DONE"]).optional(),
};

export const campaignFields = {
  name: requiredText(200),
  channel: optionalText(80),
  status: z.enum(["PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"]).optional(),
  startDate: optionalDate,
  endDate: optionalDate,
  budget: optionalMoney,
  leadTarget: optionalInt,
  goal: optionalText(2000),
  ownerId: optionalId,
};

export const contentFields = {
  title: requiredText(200),
  campaignId: optionalId,
  channel: optionalText(80),
  status: z.enum(["IDEA", "DRAFT", "SCHEDULED", "PUBLISHED"]).optional(),
  publishDate: optionalDate,
  url: z.preprocess(blankToNull, z.string().trim().url("Enter a full address").max(500).nullable().optional()),
  ownerId: optionalId,
};

export const partnerFields = {
  name: requiredText(200),
  type: optionalText(80),
  status: z.enum(["PROSPECT", "ACTIVE", "PAUSED", "ENDED"]).optional(),
  contactName: optionalText(200),
  email: optionalEmail,
  phone: optionalText(40),
  website: optionalText(300),
  notes: optionalText(5000),
  nextFollowUpAt: optionalDate,
  ownerId: optionalId,
};

export const employeeFields = {
  fullName: requiredText(200),
  userId: optionalId,
  workEmail: optionalEmail,
  phone: optionalText(40),
  jobTitle: optionalText(120),
  department: optionalText(120),
  employmentType: optionalText(60),
  startDate: optionalDate,
  endDate: optionalDate,
  status: z.enum(["ACTIVE", "ON_LEAVE", "TERMINATED"]).optional(),
};

export const sensitiveFields = {
  nationalId: optionalText(40),
  kraPin: optionalText(40),
  nssfNumber: optionalText(40),
  shaNumber: optionalText(40),
  bankName: optionalText(120),
  bankAccount: optionalText(60),
  salary: optionalMoney,
  emergencyContact: optionalText(300),
};

export const documentLine = z.object({
  description: requiredText(500),
  quantity,
  unitPrice: money,
  discount: z.preprocess(blankToNull, money.nullable().optional()).transform((value) => value ?? undefined),
  taxCode: z.string().trim().min(1).max(20),
});

export const journalBody = z.object({
  date,
  description: requiredText(300),
  lines: z.array(z.object({ accountId: id, debit: money, credit: money, memo: optionalText(200) })).min(2).max(200),
});
