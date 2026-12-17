import type { ReminderAllowanceDto } from "@/lib/api/reminder-allowance"

/**
 * AC-2.7's contact route — the vendor's e-mail and telephone, after a short lead-in.
 *
 * <p>Absent entirely where the operator published nothing: a <code>mailto:</code> to nowhere is a dead control.</p>
 *
 * <p>⚠️ Real boxes with a real gap, never two inline links with `.touch-target`: the 44 px overlays would overlap
 * and the later link — painted last — would steal taps aimed at the first. Each grows to the floor instead.</p>
 */
export function ForfaitContact({ data, lead }: { data: ReminderAllowanceDto | null; lead: string }) {
  if (!data || (!data.contactEmail && !data.contactPhone)) return null
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
      <span>{lead}</span>
      {data.contactEmail && (
        <a className="inline-flex items-center underline coarse:min-h-11" href={`mailto:${data.contactEmail}`}>
          {data.contactEmail}
        </a>
      )}
      {data.contactPhone && (
        <a
          className="inline-flex items-center underline coarse:min-h-11"
          href={`tel:${data.contactPhone.replace(/\s/g, "")}`}
        >
          {data.contactPhone}
        </a>
      )}
    </p>
  )
}
