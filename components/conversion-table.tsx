import Link from "next/link";
import { CLICK_TO_LEAD_FORMULA, LEAD_TO_WON_FORMULA, MIN_SAMPLE, type Conversion, type Rate } from "@/lib/conversion";
import { Table, Th, Td } from "@/components/ui/misc";
import { InfoTip } from "@/components/ui/tooltip";
import { formatCurrency, formatNumber, cn } from "@/lib/utils";

export type ConversionTableRow = Conversion & { key: string; label: string; href?: string };

function RateCell({ r }: { r: Rate }) {
  return (
    <span className={cn("tabular", r.value === null ? "text-faint" : r.smallSample ? "text-muted" : "text-fg")} title={r.smallSample ? `Small sample (under ${MIN_SAMPLE})` : undefined}>
      {r.display}
      {r.smallSample && <span aria-hidden>*</span>}
    </span>
  );
}

/** Clicks → leads → won for each campaign (or tracked link), with rates and a totals row. */
export function ConversionTable({ rows, total, nameHeader = "Campaign" }: { rows: ConversionTableRow[]; total: Conversion; nameHeader?: string }) {
  const anySmall = [...rows, total].some((r) => r.clickToLead.smallSample || r.leadToWon.smallSample);
  const name = (r: ConversionTableRow) =>
    r.href ? (
      <Link href={r.href} className="font-medium text-fg hover:text-primary">
        {r.label}
      </Link>
    ) : (
      <span className="font-medium text-fg">{r.label}</span>
    );
  return (
    <>
      <div className="hidden md:block">
        <Table>
          <thead>
            <tr>
              <Th>{nameHeader}</Th>
              <Th className="text-right">Link clicks</Th>
              <Th className="text-right">Leads</Th>
              <Th className="text-right">
                <span className="inline-flex items-center gap-1">
                  Click → lead <InfoTip>{CLICK_TO_LEAD_FORMULA}</InfoTip>
                </span>
              </Th>
              <Th className="text-right">Won</Th>
              <Th className="text-right">
                <span className="inline-flex items-center gap-1">
                  Lead → won <InfoTip>{LEAD_TO_WON_FORMULA}</InfoTip>
                </span>
              </Th>
              <Th className="text-right">Won revenue</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <Td>{name(r)}</Td>
                <Td className="text-right tabular">{formatNumber(r.clicks)}</Td>
                <Td className="text-right tabular">{formatNumber(r.leads)}</Td>
                <Td className="text-right">
                  <RateCell r={r.clickToLead} />
                </Td>
                <Td className="text-right tabular">{formatNumber(r.won)}</Td>
                <Td className="text-right">
                  <RateCell r={r.leadToWon} />
                </Td>
                <Td className="text-right tabular">{formatCurrency(r.revenue)}</Td>
              </tr>
            ))}
            {rows.length > 1 && (
              <tr className="bg-subtle/50 font-medium">
                <Td>Total</Td>
                <Td className="text-right tabular">{formatNumber(total.clicks)}</Td>
                <Td className="text-right tabular">{formatNumber(total.leads)}</Td>
                <Td className="text-right">
                  <RateCell r={total.clickToLead} />
                </Td>
                <Td className="text-right tabular">{formatNumber(total.won)}</Td>
                <Td className="text-right">
                  <RateCell r={total.leadToWon} />
                </Td>
                <Td className="text-right tabular">{formatCurrency(total.revenue)}</Td>
              </tr>
            )}
          </tbody>
        </Table>
      </div>
      {/* Phones: one block per row so all rates stay readable without sideways scrolling. */}
      <ul className="divide-y divide-border border-t border-border md:hidden">
        {rows.map((r) => (
          <li key={r.key} className="px-5 py-3">
            {name(r)}
            <dl className="mt-2 grid grid-cols-3 gap-2 text-xs">
              <div>
                <dt className="text-muted">Clicks → leads</dt>
                <dd className="text-fg tabular">
                  {formatNumber(r.clicks)} → {formatNumber(r.leads)}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Click → lead</dt>
                <dd>
                  <RateCell r={r.clickToLead} />
                </dd>
              </div>
              <div>
                <dt className="text-muted">Lead → won</dt>
                <dd>
                  <RateCell r={r.leadToWon} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      {anySmall && <p className="px-5 pt-3 pb-4 text-xs text-muted">* Fewer than {MIN_SAMPLE} clicks or leads, so treat the rate as a rough guide.</p>}
    </>
  );
}
