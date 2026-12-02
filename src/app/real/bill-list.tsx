"use client";

import Link from "next/link";
import { useState } from "react";
import { usd } from "@/lib/letter";
import { Thumbnail } from "../bill-page";

export type BillListItem = {
  id: string;
  title: string;
  permalink: string;
  company: string;
  headerLabel: string;
  sumNote: string | null;
  thumbnailSrc: string;
  claims: {
    kind: "price_above_promise" | "included_charged" | "credit_missing";
    amountCents: number;
    actualCents: number;
    expectedCents: number;
    lines: string[];
  }[];
  feeNames: string | null;
  feeCents: number;
  askedText: string | null;
  changeMoved: number | null;
  paidBack: boolean;
  searchText: string;
};

type Category = "all" | "claims" | "fees" | "rises" | "paid";

export function BillList({ items, companies }: { items: BillListItem[]; companies: string[] }) {
  const [category, setCategory] = useState<Category>("all");
  const [company, setCompany] = useState<string>("all");
  const [query, setQuery] = useState<string>("");

  const counts = {
    all: items.length,
    claims: items.filter((item) => item.claims.length > 0).length,
    fees: items.filter((item) => item.feeCents > 0).length,
    rises: items.filter((item) => item.changeMoved !== null && item.changeMoved > 0).length,
    paid: items.filter((item) => item.paidBack).length,
  };

  const q = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (category === "claims" && item.claims.length === 0) return false;
    if (category === "fees" && item.feeCents === 0) return false;
    if (category === "rises" && !(item.changeMoved !== null && item.changeMoved > 0)) return false;
    if (category === "paid" && !item.paidBack) return false;
    if (company !== "all" && item.company !== company) return false;
    if (q && !item.searchText.includes(q)) return false;
    return true;
  });

  const filters: [Category, string, number][] = [
    ["all", "All", counts.all],
    ["claims", "Overcharge claim", counts.claims],
    ["fees", "Company fees", counts.fees],
    ["rises", "Price jump", counts.rises],
    ["paid", "Paid back", counts.paid],
  ];

  return (
    <section className="mt-14">
      <div className="flex flex-wrap items-baseline justify-between gap-4">
        <h2 className="text-[17px] font-semibold">Every bill</h2>
        <p className="text-[13px] text-text-2 tabular-nums">
          {visible.length === items.length
            ? `${items.length.toLocaleString("en-US")} ${items.length === 1 ? "bill" : "bills"}`
            : `${visible.length.toLocaleString("en-US")} of ${items.length.toLocaleString("en-US")} bills`}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="inline-flex flex-wrap rounded-lg bg-fill p-0.5" role="group" aria-label="Filter bills">
          {filters.map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              aria-pressed={category === key}
              onClick={() => setCategory(key)}
              className={`h-7 whitespace-nowrap rounded-md px-2.5 text-[13px] tabular-nums ${category === key ? "bg-white font-medium shadow-[0_1px_2px_rgb(0_0_0/0.12)]" : "text-text-2 hover:text-text"}`}
            >
              {label} ({count})
            </button>
          ))}
        </div>
        <select
          aria-label="Filter by company"
          value={company}
          onChange={(event) => setCompany(event.target.value)}
          className="h-8 rounded-lg bg-fill px-2.5 text-[13px] text-text"
        >
          <option value="all">All companies</option>
          {companies.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search bills or fees"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search bills or fees…"
          className="h-8 min-w-[12rem] flex-1 rounded-lg bg-fill px-3 text-[13px] text-text placeholder:text-text-2 sm:max-w-[16rem]"
        />
      </div>

      {visible.length === 0 ? (
        <p className="mt-6 text-[13px] text-text-2">No bills match this filter.</p>
      ) : (
        <ol className="mt-3 flex flex-col">
          {visible.map((bill) => (
            <li key={bill.id} className="grid grid-cols-[72px_minmax(0,1fr)] gap-4 border-b border-line py-4 sm:grid-cols-[72px_minmax(0,1fr)_auto]">
              <div className="h-[88px] w-[72px] overflow-hidden rounded-[4px] bg-white outline-1 -outline-offset-1 outline-line">
                <Thumbnail src={bill.thumbnailSrc} lazy />
              </div>
              {/* Beside the thumbnail on a phone zoomed in, this column can be narrower than a fee's longest word. */}
              <div className="flex min-w-0 flex-col gap-1 wrap-break-word">
                <p className="text-[13px] text-text-2">
                  <span>{bill.headerLabel}</span>
                  {bill.sumNote && <span className="text-text-2"> · {bill.sumNote}</span>}
                </p>
                <p className="text-[15px] font-medium leading-snug wrap-anywhere">“{bill.title}”</p>
                {bill.claims.length > 0 ? (
                  <ul className="flex flex-col gap-1">
                    {bill.claims.map((claim, i) => (
                      <li key={i} className="text-[13px] leading-[18px]">
                        <span className="font-semibold text-red tabular-nums">{usd(claim.amountCents)}</span>{" "}
                        {claim.kind === "credit_missing"
                          ? `credit missing: credited ${usd(claim.actualCents)} on ${claim.lines.join(", ")}, promised ${usd(claim.expectedCents)}`
                          : claim.kind === "included_charged"
                            ? `charged for ${claim.lines.join(", ")}, promised as included`
                            : `above the promise: billed ${usd(claim.actualCents)} for ${claim.lines.join(", ")}, promised ${usd(claim.expectedCents)}`}
                      </li>
                    ))}
                  </ul>
                ) : bill.feeNames ? (
                  <p className="text-[13px] leading-[18px] text-text-2">
                    Company fees the poster never mentions agreeing to:{" "}
                    <span className="text-text">
                      {bill.feeNames} ({usd(bill.feeCents)})
                    </span>
                  </p>
                ) : (
                  <p className="text-[13px] leading-[18px] text-text-2">
                    {bill.askedText ? (
                      <>
                        Worth asking about: <span className="text-text">{bill.askedText}</span>
                      </>
                    ) : (
                      "Nothing above what the poster describes"
                    )}
                  </p>
                )}
                {bill.changeMoved !== null && bill.changeMoved !== 0 && (
                  <p className="text-[13px] leading-[18px] text-text-2">
                    {bill.changeMoved > 0 ? "Up" : "Down"} <span className="text-text tabular-nums">{usd(Math.abs(bill.changeMoved))}</span> from the earlier bill in the same post
                  </p>
                )}
              </div>
              <div className="col-start-2 flex flex-wrap items-center gap-2 sm:col-start-3 sm:flex-col sm:items-end">
                <Link href={`/?post=${bill.id}`} rel="nofollow" prefetch={false} aria-label={`Check it live: ${bill.title}`} className="inline-flex min-h-8 items-center rounded-lg bg-text px-3 py-1 text-[13px] font-medium text-white hover:bg-black">
                  Check it live
                </Link>
                <a href={bill.permalink} aria-label={`Original post: ${bill.title}`} className="inline-flex min-h-8 items-center rounded-lg px-2 py-1 text-[13px] text-text-2 hover:bg-fill hover:text-text">
                  Original post
                </a>
              </div>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
