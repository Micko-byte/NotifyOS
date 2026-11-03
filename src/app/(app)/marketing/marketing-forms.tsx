"use client";

import { FormDialog, type FieldDef } from "@/components/form-dialog";
import { api } from "@/lib/client/api";
import { formatDate } from "@/lib/format";

type Option = { value: string; label: string };
const label = (value: string) => value[0] + value.slice(1).toLowerCase();
const CAMPAIGN_STATUSES = ["PLANNED", "ACTIVE", "COMPLETED", "CANCELLED"].map((value) => ({ value, label: label(value) }));
const CONTENT_STATUSES = ["IDEA", "DRAFT", "SCHEDULED", "PUBLISHED"].map((value) => ({ value, label: label(value) }));

type Campaign = { id: string; name: string; channel: string | null; status: string; startDate: string | null; endDate: string | null; budget: string | null; leadTarget: number | null; goal: string | null };

const campaignFields = (campaign?: Campaign): FieldDef[] => [
  { name: "name", label: "Name", required: true, defaultValue: campaign?.name },
  { name: "channel", label: "Channel", placeholder: "LinkedIn, email, events", defaultValue: campaign?.channel },
  { name: "status", label: "Status", type: "select", required: true, options: CAMPAIGN_STATUSES, defaultValue: campaign?.status },
  { name: "startDate", label: "Start date", type: "date", defaultValue: formatDate(campaign?.startDate) },
  { name: "endDate", label: "End date", type: "date", defaultValue: formatDate(campaign?.endDate) },
  { name: "budget", label: "Budget in KES", type: "number", min: "0", step: "0.01", defaultValue: campaign?.budget },
  { name: "leadTarget", label: "Lead target", type: "number", min: "0", step: "1", defaultValue: campaign?.leadTarget },
  { name: "goal", label: "Goal", type: "textarea", defaultValue: campaign?.goal },
];

export function NewCampaign() {
  return <FormDialog trigger="New campaign" title="New campaign" submitLabel="Create campaign" fields={campaignFields()} onSubmit={(values) => api("/api/v1/campaigns", { method: "POST", body: values })} />;
}

export function EditCampaign({ campaign }: { campaign: Campaign }) {
  return <FormDialog trigger="Edit" triggerVariant="outline" title={`Edit ${campaign.name}`} fields={campaignFields(campaign)} onSubmit={(values) => api(`/api/v1/campaigns/${campaign.id}`, { method: "PATCH", body: values })} />;
}

export function NewContent({ campaigns, campaignId }: { campaigns?: Option[]; campaignId?: string }) {
  return (
    <FormDialog
      trigger="New content"
      triggerVariant={campaignId ? "outline" : "default"}
      title="New content"
      description="This is a plan only. Nothing is posted to any channel."
      submitLabel="Create content"
      fields={[
        { name: "title", label: "Title", required: true },
        ...(campaignId ? [] : [{ name: "campaignId", label: "Campaign", type: "select" as const, options: campaigns }]),
        { name: "channel", label: "Channel" },
        { name: "status", label: "Status", type: "select", required: true, options: CONTENT_STATUSES },
        { name: "publishDate", label: "Publish date", type: "date" },
      ]}
      onSubmit={(values) => api("/api/v1/content", { method: "POST", body: { ...values, ...(campaignId ? { campaignId } : {}) } })}
    />
  );
}

export function EditContent({ item }: { item: { id: string; title: string; status: string; publishDate: string | null; url: string | null } }) {
  return (
    <FormDialog
      trigger="Update"
      triggerVariant="outline"
      title={`Update ${item.title}`}
      fields={[
        { name: "status", label: "Status", type: "select", required: true, options: CONTENT_STATUSES, defaultValue: item.status },
        { name: "publishDate", label: "Publish date", type: "date", defaultValue: formatDate(item.publishDate) },
        { name: "url", label: "Published address", type: "text", defaultValue: item.url },
      ]}
      onSubmit={(values) => api(`/api/v1/content/${item.id}`, { method: "PATCH", body: values })}
    />
  );
}
