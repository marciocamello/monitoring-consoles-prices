import { z } from "zod";

export const campaignInput = z.object({
  enabled: z.boolean(),
  from: z.iso.date().nullable(),
  through: z.iso.date().nullable(),
}).strict().refine(value => value.from === null && value.through === null ||
  value.from !== null && value.through !== null && value.from <= value.through);
export type CampaignSettings = z.infer<typeof campaignInput>;
export const defaultCampaign: CampaignSettings = { enabled: false, from: null, through: null };
const lisbon = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" });
function iso(date: Date): string { return date.toISOString().slice(0, 10); }
export function campaignState(settings: CampaignSettings, now = Date.now()) {
  const parts = Object.fromEntries(lisbon.formatToParts(now).map(part => [part.type, part.value]));
  const today = [parts.year, parts.month, parts.day].join("-");
  const first = new Date(Date.UTC(Number(parts.year), 10, 1));
  const friday = 23 + (4 - first.getUTCDay() + 7) % 7;
  const from = settings.from ?? iso(new Date(Date.UTC(Number(parts.year), 10, friday)));
  const through = settings.through ?? iso(new Date(Date.UTC(Number(parts.year), 10, friday + 3)));
  return { ...settings, windowFrom: from, windowThrough: through, active: settings.enabled && from <= today && today <= through };
}
