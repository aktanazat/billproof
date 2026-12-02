"use client";

import { useState } from "react";
import { offerOmitted, type CheckAction, type CheckState } from "@/lib/check-machine";
import { yearDrift } from "@/lib/decide";
import { buildYearMessage, MONTHS, usd } from "@/lib/letter";
import type { CallRecord, Checked, YearResult } from "@/lib/result";
import { inPlainWords } from "./evidence";
import { focusOnShow, MessageBox, ResultView, SavedNote, SHOWN_QUESTIONS, Trace } from "./result-view";

type Done = Extract<CheckState, { s: "done" }>;

const LONG_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

// A statement is placed and named by when its billing starts, or its statement date when the period wasn't read.
const dateOf = (result: Checked) => result.reading.period_start ?? result.reading.statement_date;

function monthOf(result: Checked, long = false): string {
  const iso = dateOf(result);
  if (!iso) return "No date";
  const [y, m] = iso.split("-").map(Number);
  // A month the reading got wrong (13) is shown as written rather than as "undefined".
  if (!MONTHS[m - 1]) return iso;
  return long ? `${LONG_MONTHS[m - 1]} ${y}` : `${MONTHS[m - 1]} ${String(y).slice(2)}`;
}

const claimed = (result: Checked) => result.claims.reduce((t, claim) => t + claim.amountCents, 0);

// Files named in one group of the "Not counted" note: "a.jpg and b.jpg", "a.jpg, b.jpg and c.jpg", so the note shows
// where one group ends and the next begins.
const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? ""));

function summarize(calls: CallRecord[]): CallRecord[] {
  const byName = new Map<string, CallRecord>();
  for (const call of calls) {
    const seen = byName.get(call.name);
    byName.set(
      call.name,
      seen
        ? { ...seen, inputTokens: seen.inputTokens + call.inputTokens, cachedTokens: seen.cachedTokens + call.cachedTokens, outputTokens: seen.outputTokens + call.outputTokens, costMicros: seen.costMicros + call.costMicros, reused: seen.reused && call.reused }
        : call,
    );
  }
  return [...byName.values()];
}

export function YearView({ state, result, dispatch }: { state: Done; result: YearResult; dispatch: (action: CheckAction) => void }) {
  const [open, setOpen] = useState<number | null>(null);
  // Back from a month, focus returns to that month's button rather than the year's heading, so a keyboard user keeps
  // their place among the twelve.
  const [cameBackFrom, setCameBackFrom] = useState<number | null>(null);
  const read = result.months.flatMap((month) => (month.result.outcome === "checked" ? [{ bill: month.bill, result: month.result }] : [])).sort((a, b) => (dateOf(a.result) ?? "").localeCompare(dateOf(b.result) ?? ""));
  // A bill left out is named by its file, so the person knows which one to replace; a count stands in when a name is missing.
  const leftOut = (outcome: "not_a_bill" | "could_not_check", one: string, many: string) => {
    const months = result.months.filter((month) => month.result.outcome === outcome);
    if (months.length === 0) return null;
    const names = months.flatMap((month) => state.inputs.bills[month.bill]?.name ?? []);
    const verb = months.length === 1 ? one : many;
    return names.length === months.length ? `${listed(names)} ${verb}` : `${months.length} ${months.length === 1 ? "file" : "files"} ${verb}`;
  };

  // Statements are counted once, and only for the account most of them show; on a tie, the one the offer is about (a
  // phone bill dropped beside the internet bill being checked). One whose number couldn't be read is counted with it,
  // unless its company isn't the offer's while the offer's company's statements are counted: a different company's
  // bill can't be this account's. Otherwise only a different number printed on the bill makes it another account's.
  // A statement with no date read can't be shown to repeat another, so it is always counted.
  const dates = ({ result }: (typeof read)[number]) => {
    const { period_start, period_end, statement_date } = result.reading;
    return period_start || period_end || statement_date ? [period_start, period_end, statement_date].join("|") : null;
  };
  const tally = new Map<string, { count: number; offered: boolean }>();
  const tallied = new Set<string>();
  for (const month of read) {
    const number = month.result.reading.account_last4;
    const key = dates(month);
    if (!number || (key !== null && tallied.has(`${number}|${key}`))) continue;
    if (key !== null) tallied.add(`${number}|${key}`);
    const offered = month.result.hadOffer && !month.result.providerMismatch;
    tally.set(number, { count: (tally.get(number)?.count ?? 0) + 1, offered: offered || (tally.get(number)?.offered ?? false) });
  }
  const account = [...tally.entries()].sort(([, a], [, b]) => b.count - a.count || Number(b.offered) - Number(a.offered))[0]?.[0] ?? null;
  const otherNumber = (month: (typeof read)[number]) => Boolean(account && month.result.reading.account_last4 && month.result.reading.account_last4 !== account);
  const offerCompanyCounted = read.some((month) => !otherNumber(month) && month.result.hadOffer && !month.result.providerMismatch);
  const anotherAccount = (month: (typeof read)[number]) => otherNumber(month) || (!month.result.reading.account_last4 && month.result.providerMismatch && offerCompanyCounted);
  const seen = new Set<string>();
  const checked: typeof read = [];
  const skippedMonths = { duplicates: 0, otherAccount: [] as string[] };
  for (const month of read) {
    const key = dates(month);
    if (anotherAccount(month)) skippedMonths.otherAccount.push(state.inputs.bills[month.bill]?.name ?? `Bill ${month.bill + 1}`);
    else if (key !== null && seen.has(key)) skippedMonths.duplicates += 1;
    else {
      if (key !== null) seen.add(key);
      checked.push(month);
    }
  }
  const { duplicates, otherAccount } = skippedMonths;

  const markOf = (bill: number, id: string) => state.selections[bill]?.claims[id];
  const asked = (month: (typeof read)[number]) => month.result.claims.reduce((t, claim) => t + (markOf(month.bill, claim.id) === "unselected" ? 0 : claim.amountCents), 0);
  const waitingMonths = checked.filter((month) => month.result.claims.some((claim) => markOf(month.bill, claim.id) === "needs_confirmation"));
  const waiting = waitingMonths.length > 0;
  // What to confirm, as each month's page says it: what was said on a call, the offer when every waiting statement is a
  // PDF (its own text confirms the lines), else the lines marked on photos.
  const toConfirm = waitingMonths.some((month) => month.result.transcript) ? "what you heard" : waitingMonths.every((month) => !month.result.billIsImage) ? "what the offer says" : "the marked lines";
  const firstBad = checked.findIndex((month) => claimed(month.result) > 0);
  const total = checked.reduce((t, month) => t + asked(month), 0);
  const provider = checked.find((month) => month.result.reading.provider)?.result.reading.provider ?? null;
  const hadOffer = checked.some((month) => month.result.hadOffer);
  // With nothing owed, the heading says what the offer was compared with, as a single bill's does: an offer from
  // another company, fees worth asking about, one with no price or promise, or promises that fit no line is not a match.
  const otherCompany = checked.find((month) => month.result.providerMismatch)?.result.offerProvider ?? null;
  const compared = (month: (typeof read)[number]) => month.result.matchedPromiseIds.length > 0;
  const asks = (month: (typeof read)[number]) => month.result.questions.some((question) => SHOWN_QUESTIONS.has(question.kind));
  const asking = checked.filter(asks).length;
  // A month whose pictures held an earlier statement can show a rise since it, which its message asks about.
  const rose = (month: (typeof read)[number]) => (month.result.change ? month.result.change.currentCents > month.result.change.earlierCents : false);
  const rising = checked.filter(rose).length;
  const one = checked.length === 1;
  const statements = one ? "1 statement" : `${checked.length} statements`;
  const verdict =
    checked.length === 0
      ? `None of the ${result.months.length} files could be checked`
      : otherCompany
        ? `The offer is from ${otherCompany}, not ${provider ?? "this company"}`
        : asking > 0
          ? `Charges worth asking about on ${one ? "the 1 statement" : `${asking} of ${statements}`}`
          : rising > 0
            ? `Higher than the bill before on ${one ? "the 1 statement" : `${rising} of ${statements}`}`
          : !hadOffer
            ? `Read ${statements}; there was no offer to check ${one ? "it" : "them"} against`
            : !checked.some((month) => month.result.promises.length > 0)
              ? `No price or promise found to check the ${one ? "statement" : "statements"} against`
              : !checked.some(compared)
                ? `Couldn't match your offer to ${one ? "this statement" : "these statements"}`
                : one
                  ? "The 1 statement matches the offer"
                  : `All ${statements} match the offer`;
  const callUrl = state.inputs.offer.kind === "call" && state.inputs.offer.call.status === "ready" ? state.inputs.offer.call.url : null;

  if (open !== null) {
    const month = checked.find((m) => m.bill === open);
    const doc = state.inputs.bills[open];
    const selection = state.selections[open];
    if (month && doc?.status === "ready" && selection) {
      return <ResultView result={month.result} bill={open} pages={doc.pages} omittedPages={{ bill: doc.omitted, offer: offerOmitted(state.inputs.offer) }} callUrl={callUrl} selection={selection} dispatch={dispatch} backLabel="Back to the year" onBack={() => { setCameBackFrom(open); setOpen(null); }} saved={state.saved} />;
    }
  }

  const drift = yearDrift(checked.map((month) => ({ bill: month.bill, reading: month.result.reading, totals: month.result.totals })));
  const validMonths = checked.filter((month) => month.result.reading.line_items.length > 0 && month.result.totals.lineSum !== "mismatch");
  const firstValid = validMonths[0];
  const lastValid = validMonths.at(-1);
  const stepByBill = new Map(drift.steps.map((step) => [step.bill, step]));
  const risingSteps = new Map(drift.steps.filter((step) => step.deltaCents > 0).map((step) => [step.bill, step.change]));

  // The message carries what each month's page keeps ticked: its claims, and the questions shown there.
  // With no offer given and consecutive-month hikes detected, draft a hike-explanation message from those diffs.
  const baseSelectedMonths = checked.map((month) => ({
    ...month.result,
    claims: month.result.claims.filter((claim) => markOf(month.bill, claim.id) === "selected"),
    questions: month.result.questions.filter((question) => SHOWN_QUESTIONS.has(question.kind) && state.selections[month.bill]?.questions[question.id] === true),
  }));
  const hasBaseMessageContent = baseSelectedMonths.some((month) => month.claims.length > 0 || month.questions.length > 0) || rising > 0;
  const selectedMonths =
    !hadOffer && !hasBaseMessageContent && risingSteps.size > 0
      ? baseSelectedMonths.map((month, i) => ({ ...month, change: month.change ?? risingSteps.get(checked[i].bill) ?? null }))
      : baseSelectedMonths;
  const message = hasBaseMessageContent || (!hadOffer && risingSteps.size > 0) ? buildYearMessage(selectedMonths) : null;
  const monthByBill = new Map(checked.map((month) => [month.bill, month.result]));
  const unconfirmedYearClaims = checked.flatMap((month) => month.result.claims.filter((claim) => markOf(month.bill, claim.id) === "needs_confirmation"));
  const allSelectedClaims = selectedMonths.flatMap((month) => month.claims);
  const allSelectedFees = selectedMonths.some((month) => month.questions.some((question) => question.kind === "unagreed_fee"));
  const anyCall = checked.some((month) => month.result.transcript !== null);
  const skipped = [
    leftOut("could_not_check", "couldn't be read", "couldn't be read"),
    leftOut("not_a_bill", "isn't a bill", "aren't bills"),
    duplicates > 0 ? `${duplicates} duplicate ${duplicates === 1 ? "statement" : "statements"}` : null,
    // Named, however many, with what to do: added beside this account's (a phone bill with an internet bill), its
    // finding is unseen, and "check them on their own" needs to say which files they are.
    otherAccount.length === 1
      ? `${otherAccount[0]} is from another account (check it on its own)`
      : otherAccount.length > 0
        ? `${listed(otherAccount)} are from another account (check them on their own)`
        : null,
  ].filter(Boolean);
  // A month that couldn't be read can't be opened from the year, so its reason is given here, by file, or the person
  // can't tell what to replace it with.
  const unreadable = result.months.flatMap((month) => (month.result.outcome === "could_not_check" ? [{ bill: month.bill, name: state.inputs.bills[month.bill]?.name ?? `Bill ${month.bill + 1}`, reason: month.result.reason }] : []));
  const largest = Math.max(1, ...checked.map((month) => claimed(month.result)));
  const maxBillCents = Math.max(1, ...checked.map((month) => (month.result.totals.lineSum !== "mismatch" ? Math.max(0, month.result.totals.lineSumCents) : 0)));
  const chartTitle = firstBad < 0 ? "Statements by month" : firstBad > 0 && dateOf(checked[firstBad].result) ? `Overcharged from ${monthOf(checked[firstBad].result, true)}` : "Overcharge by month";

  return (
    <section className="mx-auto w-full max-w-[1120px] px-6 pb-24 pt-6">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-8">
        <div ref={cameBackFrom === null ? focusOnShow : undefined} tabIndex={-1} className="outline-none">
          {state.saved && <SavedNote note={state.saved} />}
          <h1 className={firstBad >= 0 ? undefined : "text-[28px] font-semibold leading-[1.2] tracking-[-0.02em]"}>
            {firstBad >= 0 ? (
              <>
                {/* 28 px below 320 px wide (a phone zoomed in): a year's total can't wrap, and at 40 "$1,250.00" is wider than the column. */}
                <span className="block text-[40px] font-semibold leading-none tracking-[-0.02em] tabular-nums max-[320px]:text-[28px]">{usd(total)}</span>{" "}
                <span className="mt-2 block max-w-[44rem] text-[17px] text-text-2">
                  to ask back{provider ? ` from ${provider}` : ""} across {statements}
                  {waiting ? `, once you confirm ${toConfirm}` : ""}
                </span>
              </>
            ) : (
              verdict
            )}
          </h1>
          {skipped.length > 0 && <p className="mt-1 text-[13px] text-text-2 wrap-anywhere">Not counted: {skipped.join(", ")}</p>}
          {unreadable.map(({ bill, name, reason }) => (
            <p key={bill} className="mt-1 text-[13px] text-text-2 wrap-anywhere">
              {name}: {inPlainWords(reason)}
            </p>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} className="h-9 shrink-0 rounded-lg bg-fill px-4 text-[15px] hover:bg-fill-2">
            Save evidence PDF
          </button>
          <button type="button" onClick={() => dispatch({ type: "edit" })} className="h-9 shrink-0 rounded-lg bg-fill px-4 text-[15px] hover:bg-fill-2">
            Check other bills
          </button>
        </div>
      </header>

      {checked.length > 0 && (
        <section className="flex flex-col gap-4">
          {/* The month an overcharge began is named only when that statement's date was read; with nothing overcharged the
              chart is each statement, to open. */}
          <h2 className="text-[17px] font-semibold">{chartTitle}</h2>
          {/* Four months a row on a phone, fewer when it's zoomed in, so an amount never runs into the next month's. */}
          <ol className="grid grid-cols-[repeat(auto-fill,minmax(4.5rem,1fr))] gap-x-2 gap-y-6 sm:grid-cols-6 lg:grid-cols-12" aria-label={firstBad < 0 ? "Statements by month" : "Overcharge by month"}>
            {checked.map((month) => {
              const amount = claimed(month.result);
              const unconfirmed = month.result.claims.some((claim) => markOf(month.bill, claim.id) === "needs_confirmation");
              // The spoken name starts with the words shown on the button ("Aug 26 $5.00 to confirm"), so voice control
              // can reach it, then says the month in full and what it found.
              const shown = monthOf(month.result);
              // With no date read, the file tells two such statements apart.
              const full = dateOf(month.result) ? monthOf(month.result, true) : (state.inputs.bills[month.bill]?.name ?? shown);
              const visible = [shown, ...(amount > 0 ? [usd(amount)] : []), ...(unconfirmed ? ["To confirm"] : [])].join(" ");
              const status = amount > 0 ? "overcharged" : asks(month) ? "charges worth asking about" : rose(month) ? "higher than the bill before" : !hadOffer ? "no offer to compare" : compared(month) ? "matches the offer" : "not compared with the offer";
              const billTotal = month.result.totals.lineSum !== "mismatch" ? month.result.totals.lineSumCents : 0;
              const jumpedUp = (stepByBill.get(month.bill)?.deltaCents ?? 0) > 0;
              return (
                <li key={month.bill}>
                  <button type="button" ref={month.bill === cameBackFrom ? focusOnShow : undefined} onClick={() => setOpen(month.bill)} className="group flex w-full flex-col gap-2 rounded-lg text-left" aria-label={`${visible}${shown === full ? "" : `, ${full}`}: ${status}`}>
                    <span className="flex h-28 items-end rounded-t-md border-b border-line px-1.5 group-hover:bg-fill">
                      {/* Printed in colour: browsers drop backgrounds on paper, and the bar is the chart. */}
                      {amount > 0 ? (
                        <span className="w-full rounded-t-[3px] bg-red [print-color-adjust:exact]" style={{ height: `${Math.max(8, (amount / largest) * 100)}%` }} />
                      ) : (
                        firstBad < 0 &&
                        billTotal > 0 && (
                          <span
                            className={`w-full rounded-t-[3px] [print-color-adjust:exact] ${jumpedUp ? "bg-text/35" : "bg-fill-2"}`}
                            style={{ height: `${Math.max(10, (billTotal / maxBillCents) * 100)}%` }}
                          />
                        )
                      )}
                    </span>
                    {/* The spaces keep the words apart in the button's text; the column layout doesn't show them. */}
                    <span className="text-[13px] text-text-2">{shown}</span>{" "}
                    <span className={`text-[13px] tabular-nums ${amount > 0 ? "font-semibold text-red" : "text-text-2"}`}>{amount > 0 ? usd(amount) : "—"}</span>
                    {unconfirmed && <> <span className="text-[12px] text-text-2">To confirm</span></>}
                  </button>
                </li>
              );
            })}
          </ol>
          <p className="text-[13px] text-text-2">{waiting ? "Open a month marked “To confirm” and confirm its marked lines to add them to the message." : "Select a month to see its bill and evidence."}</p>
        </section>
      )}

      {drift.steps.length > 0 && drift.baselineCents !== null && drift.latestCents !== null && firstValid && lastValid && (
        <section className="mt-10 max-w-[720px] border-t border-line pt-6">
          <h2 className="text-[17px] font-semibold">How your bill changed across the year</h2>
          <p className="mt-1 text-[13px] leading-[18px] text-text-2 tabular-nums">
            {drift.netDeltaCents > 0
              ? `Up ${usd(drift.netDeltaCents)} a month from ${monthOf(firstValid.result)} (${usd(drift.baselineCents)}) to ${monthOf(lastValid.result)} (${usd(drift.latestCents)})${drift.extraPaidCents > drift.netDeltaCents ? `, ${usd(drift.extraPaidCents)} extra paid above the ${monthOf(firstValid.result)} rate.` : "."}`
              : drift.netDeltaCents < 0
                ? `Down ${usd(Math.abs(drift.netDeltaCents))} a month from ${monthOf(firstValid.result)} (${usd(drift.baselineCents)}) to ${monthOf(lastValid.result)} (${usd(drift.latestCents)}).`
                : `Changed mid-year, ending at ${usd(drift.latestCents)} in ${monthOf(lastValid.result)}${drift.extraPaidCents > 0 ? ` (${usd(drift.extraPaidCents)} extra paid above the ${monthOf(firstValid.result)} rate).` : "."}`}
          </p>
          <ol className="mt-3 flex flex-col">
            {drift.steps.map((step) => {
              const curr = monthByBill.get(step.bill);
              if (!curr) return null;
              return (
                <li key={step.bill} className="flex flex-col gap-1 border-b border-line py-3">
                  <div className="flex items-baseline justify-between gap-4 text-[15px]">
                    <div className="flex items-baseline gap-3">
                      <span className="font-medium">{monthOf(curr, true)}</span>
                      <button type="button" onClick={() => setOpen(step.bill)} className="text-[13px] text-text-2 hover:text-text hover:underline print:hidden">
                        Open
                      </button>
                    </div>
                    <span className="shrink-0 font-medium tabular-nums">
                      {step.deltaCents > 0 ? `+${usd(step.deltaCents)}` : usd(step.deltaCents)}
                    </span>
                  </div>
                  <p className="text-[13px] leading-[18px] text-text-2">
                    {step.change.lines
                      .slice(0, 3)
                      .map((line) => `${line.label}: ${line.beforeCents === null ? "new" : usd(line.beforeCents)} → ${line.afterCents === null ? "gone" : usd(line.afterCents)}`)
                      .join(" · ")}
                  </p>
                </li>
              );
            })}
          </ol>
        </section>
      )}

      <div className="mt-12 flex max-w-[720px] flex-col gap-10">
        {message && (
          <MessageBox
            message={message}
            context={{
              waitingCount: unconfirmedYearClaims.length,
              waitingCents: unconfirmedYearClaims.reduce((t, c) => t + c.amountCents, 0),
              confirmWhat: toConfirm,
              hasClaims: allSelectedClaims.length > 0,
              hasFees: allSelectedFees,
              hasCall: anyCall,
            }}
          />
        )}
        <Trace calls={summarize(result.calls)} spentMicros={result.spentMicros} notes={[`${result.months.length} bills read in parallel${hadOffer ? `, ${checked.length} checked against the offer` : ""}.`]} />
      </div>
    </section>
  );
}
