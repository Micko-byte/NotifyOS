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
