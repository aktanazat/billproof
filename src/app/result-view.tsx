"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import type { CheckAction, Selection } from "@/lib/check-machine";
import { formatMicros } from "@/lib/cost";
import type { Claim, Question, TestedClaim, UnusedReason } from "@/lib/decide";
import { quoteExactIn } from "@/lib/evidence";
import { buildMessage, COMPLAINT_WHERE, increaseSentence, shortDate, usd, type Message } from "@/lib/letter";
import type { ShownPage } from "@/lib/prepare";
import { MAX_OFFER_PAGES } from "@/lib/limits";
import type { CallRecord, Checked, SingleResult } from "@/lib/result";
import type { LineItem, PromiseTerm, TranscriptTurn } from "@/lib/schemas";
import { BillPage, snapBox, type Mark } from "./bill-page";
import { formatClock, inPlainWords, PlayButton } from "./evidence";

// A provider mismatch is said once, in the heading.
export const SHOWN_QUESTIONS = new Set<Question["kind"]>(["unagreed_fee", "repeated_charge", "partial_period", "dates_unread", "conditions_unproven", "price_gap", "end_date_unread"]);
const CALL_NAMES: Record<string, string> = { sort_pages: "Sort pictures", read_bill: "Read bill", reread_bill: "Reread bill", read_terms: "Read offer", read_call: "Listen to call", challenge: "Argue the company's side" };
// Promises that simply have nothing on this bill are not worth a line.
const UNUSED_TEXT: Record<UnusedReason, string | null> = {
  kind_not_checked: "this kind of promise isn't checked yet",
  quote_not_in_offer: "its wording isn't in the offer",
  amount_not_in_quote: "its amount isn't in the quoted text",
  no_matching_charge: null,
  line_not_on_bill: "a matching line couldn't be found on the bill as quoted",
  starts_later: null,
  no_price: "it names no price for a plan on this bill",
  no_credit_amount: "it names no credit amount",
  item_not_named: "the charge linked to it isn't the item it names",
  amount_approximate: "its amount is only approximate",
  device_or_cart_total: "it's a device payment or order total, not a plan price",
};

function listNames(lines: LineItem[]): string {
  const labels = [...new Set(lines.map((line) => line.label))];
  return labels.length <= 1 ? (labels[0] ?? "A charge") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

const charged = (lines: LineItem[]) => lines.filter((line) => line.amount_cents > 0);

// A title's verb agrees with the names it lists: one charge "is", several "are".
const several = (lines: LineItem[]) => new Set(lines.map((line) => line.label)).size > 1;

function claimTitle(claim: Claim, lines: LineItem[]): string {
  switch (claim.kind) {
    case "price_above_promise":
      return `${listNames(charged(lines))} ${several(charged(lines)) ? "are" : "is"} billed above the promised price`;
    case "included_charged":
      return `${listNames(charged(lines))} ${several(charged(lines)) ? "were" : "was"} supposed to be included`;
    case "credit_missing":
      return claim.actualCents === 0 ? "The promised credit is missing" : "The promised credit is short";
  }
}

const CONDITION_NAMES: Record<string, string> = { autopay: "autopay", paperless: "paperless billing", bundle: "a bundle", contract: "a contract" };

function questionTitle(question: Question, lines: LineItem[], result: Checked): string {
  const promise = result.promises.find((p) => p.id === question.promiseId);
  switch (question.kind) {
    case "unagreed_fee": {
      // Only this company's own offer can show a fee is missing from it; otherwise the fee is just one it added.
      const said = result.hadOffer && !result.providerMismatch ? "isn't in your offer" : "is a fee the company added";
      return `${listNames(lines)} ${said}${lines.length > 1 ? `, charged ${lines.length} times` : ""}`;
    }
    case "repeated_charge":
      return `${listNames(lines)} is charged ${lines.length} times`;
    case "partial_period":
      return "Your offer starts or ends during this bill";
    case "dates_unread":
      return "This bill's dates couldn't be read, so whether your offer covered it is unclear";
    case "conditions_unproven": {
      const named = (promise?.conditions ?? []).filter((c) => c !== "other").map((c) => CONDITION_NAMES[c]);
      return named.length > 0 ? `The bill doesn't show ${named.join(" or ")}, which your price depends on` : "The bill doesn't show that you meet your offer's conditions";
    }
    case "price_gap":
      return `${listNames(lines)} ${several(lines) ? "are" : "is"} too far from the promised amount to claim`;
    case "provider_mismatch":
      return `The offer is from ${result.offerProvider ?? "another company"}, not ${result.reading.provider ?? "this company"}`;
    case "end_date_unread":
      return `The end date of your offer for ${listNames(charged(lines).length > 0 ? charged(lines) : lines)} couldn't be read`;
    case "overlapping_claim":
      return "";
  }
}

function billMarks(result: Checked, pages: ShownPage[]): (Mark & { page: number })[] {
  const boxOf = (line: LineItem) => snapBox(line.box, line.label, pages[line.page - 1]?.rows ?? null);
  const asked = new Set(result.questions.filter((q) => SHOWN_QUESTIONS.has(q.kind)).flatMap((q) => q.lineIds));
  const lines = new Map(result.reading.line_items.map((line) => [line.id, line]));
  const marks: (Mark & { page: number })[] = [];
  result.claims.forEach((claim, i) => {
    // The number sits on the claim's charged line; its discounts are marked without one.
    const numbered = claim.lineIds.find((id) => (lines.get(id)?.amount_cents ?? 0) > 0) ?? claim.lineIds[0];
    for (const id of claim.lineIds) {
      const line = lines.get(id);
      const box = line && boxOf(line);
      if (line && box) marks.push({ id, box, tone: "claim", n: id === numbered ? i + 1 : undefined, page: line.page });
    }
  });
  for (const id of asked) {
    const line = lines.get(id);
    const box = line && boxOf(line);
    if (line && box && !marks.some((m) => m.id === id)) marks.push({ id, box, tone: "ask", page: line.page });
  }
  return marks;
}

function turnEnd(transcript: TranscriptTurn[] | null, at: number): number | null {
  return transcript?.find((turn) => turn.start_seconds > at + 0.5)?.start_seconds ?? null;
}

// When a promise was said on the call, the second it was said; a quote from a written offer has none.
function heardAt(result: Checked, promise: PromiseTerm | undefined): number | null {
  return result.transcript && promise?.said_at_seconds !== null && promise?.said_at_seconds !== undefined ? promise.said_at_seconds : null;
}

// Where words quoted from the call were said: the start of the line of the transcript that holds them, if one does,
// matched as quotes are everywhere (case, curly quotes and dashes aside).
function quotedAt(transcript: TranscriptTurn[] | null, quote: string): number | null {
  return transcript?.find((turn) => quoteExactIn(quote, turn.text))?.start_seconds ?? null;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <h2 className="border-b border-line pb-2 text-[13px] font-semibold text-text-2">{title}</h2>
      {children}
    </section>
  );
}

// Bill against promise, as two lines with their amounts: what was charged, what was promised, and the source of each.
function ClaimRow({ claim, index, result, callUrl, mark, onToggle, onConfirm, onFocus }: { claim: TestedClaim; index: number; result: Checked; callUrl: string | null; mark: string | undefined; onToggle: () => void; onConfirm: () => void; onFocus: (ids: string[] | null) => void }) {
  const lines = claim.lineIds.flatMap((id) => result.reading.line_items.find((line) => line.id === id) ?? []);
  const promise = result.promises.find((p) => p.id === claim.promiseId);
  const heard = heardAt(result, promise);
  const focusIds = [...claim.lineIds];
  // A charge's controls are spoken with its title after the words shown, so a list of them tells the charges apart.
  const title = claimTitle(claim, lines);
  // What the person confirms is what couldn't be checked against printed text: what was said on a call, a bill line read
  // from a photo, or else the offer, read from a screenshot while the PDF's own text confirms the bill line.
  const confirmLabel = result.transcript ? "I heard it, use this" : result.billIsImage ? "The marked line matches my bill" : "The offer says this, use it";
  // The confirm button gives way to the "In message" box; focus follows it there, or it would drop to the page with the
  // removed button, and a screen reader would hear nothing to say the charge went into the message.
  const confirming = useRef(false);
  return (
    <li tabIndex={0} onMouseEnter={() => onFocus(focusIds)} onMouseLeave={() => onFocus(null)} onFocus={() => onFocus(focusIds)} onBlur={() => onFocus(null)} className="flex flex-col gap-3 border-b border-line py-4 focus-visible:bg-fill">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 grid size-[18px] shrink-0 place-items-center rounded-full bg-red text-[11px] font-semibold text-white tabular-nums [print-color-adjust:exact]">{index + 1}</span>
        <h3 className="flex-1 text-[15px] font-semibold leading-snug">{title}</h3>
        <p className="text-[15px] font-semibold text-red tabular-nums">{usd(claim.amountCents)}</p>
      </div>

      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px] leading-[18px] sm:ml-[30px] sm:grid-cols-[4.5rem_4.5rem_minmax(0,1fr)] sm:gap-y-2">
        <dt className="text-text-2">{claim.kind === "credit_missing" ? "Credited" : "Billed"}</dt>
        <dd className="tabular-nums sm:text-right">{usd(claim.actualCents)}</dd>
        <dd className="col-span-2 mb-1.5 flex flex-col gap-0.5 text-text-2 sm:col-span-1 sm:mb-0">
          {lines.map((line) => (
            <span key={line.id} className="flex justify-between gap-3">
              <span>{line.label}</span>
              {/* Kept whole: split after its minus sign, a discount ("-$5.00") read as a $5.00 charge on a narrow printout. */}
              <span className="shrink-0 tabular-nums">{usd(line.amount_cents)}</span>
            </span>
          ))}
        </dd>
        <dt className="text-text-2">Promised</dt>
        <dd className="tabular-nums sm:text-right">{usd(claim.expectedCents)}</dd>
        {/* The play button sits beside the quote from 320 px, above it when narrower (a phone zoomed in). */}
        <dd className="col-span-2 flex flex-col items-start gap-1 text-text-2 min-[320px]:flex-row min-[320px]:gap-2 sm:col-span-1">
          {heard !== null && <PlayButton url={callUrl} from={heard} to={turnEnd(result.transcript, heard)} label={`Play what was said at ${formatClock(heard)}`} />}
          {/* Quotes are the visitor's words, which can hold a long address with no spaces; they break anywhere, or one
              would widen a phone's page. */}
          <span className={`wrap-anywhere ${heard !== null ? "min-[320px]:pt-[5px]" : ""}`}>“{promise?.quote}”</span>
        </dd>
      </dl>

      {/* On a phone the note and the control stack, so the control sits at the left whether or not a note precedes it. */}
      <div className="flex flex-col items-start gap-3 sm:ml-[30px] sm:flex-row sm:items-center">
        {claim.lookedFor && (
          <p className="max-w-[34rem] text-[13px] leading-[18px] text-text-2">
            <span className="font-medium text-text">Checked the company&apos;s side:</span> {inPlainWords(claim.lookedFor)}
          </p>
        )}
        {mark === "needs_confirmation" ? (
          <button
            type="button"
            onClick={() => {
              confirming.current = true;
              onConfirm();
            }}
            aria-label={`${confirmLabel}: ${title}`}
            className="h-8 shrink-0 whitespace-nowrap rounded-lg bg-text px-3 text-[13px] font-medium text-white hover:bg-black sm:ml-auto"
          >
            {confirmLabel}
          </button>
        ) : (
          <label className="inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-text-2 select-none sm:ml-auto">
            <input
              ref={(input) => {
                if (!input || !confirming.current) return;
                confirming.current = false;
                input.focus();
              }}
              type="checkbox"
              checked={mark === "selected"}
              onChange={onToggle}
              aria-label={`In message: ${title}`}
              className="size-4 accent-[var(--text)]"
            />
            In message
          </label>
        )}
      </div>
    </li>
  );
}

function Transcript({ transcript, provider, callUrl }: { transcript: TranscriptTurn[]; provider: string | null; callUrl: string | null }) {
  return (
    <details className="group border-b border-line">
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between text-[15px]">
        <span>Call transcript</span>
        <span className="text-[13px] text-text-2 tabular-nums">{transcript.length === 1 ? "1 line" : `${transcript.length} lines`}</span>
      </summary>
      <ol className="flex flex-col gap-2 pb-4">
        {transcript.map((turn, i) => (
          // Beside its line from 320 px; narrower (a phone zoomed in) the button sits above it, or the line's column
          // shrinks to a word or two a row.
          <li key={i} className="flex flex-col items-start gap-1 text-[13px] leading-[18px] min-[320px]:grid min-[320px]:grid-cols-[4.5rem_minmax(0,1fr)] min-[320px]:gap-3">
            <PlayButton url={callUrl} from={turn.start_seconds} to={transcript[i + 1]?.start_seconds ?? null} label={`Play from ${formatClock(turn.start_seconds)}`} />
            <p className="min-[320px]:pt-[5px]">
              <span className="text-text-2">{turn.speaker === "company" ? (provider ?? "Company") : turn.speaker === "customer" ? "You" : "Other"}: </span>
              {turn.text}
            </p>
          </li>
        ))}
      </ol>
    </details>
  );
}

// A result replaces the check screen, so its heading takes focus when it appears: a screen reader reads it, and the
// keyboard continues from there instead of the top of the page. Used as a ref on an element with tabIndex -1.
export const focusOnShow = (element: HTMLElement | null) => element?.focus();

export type MessageContext = {
  waitingCount?: number;
  waitingCents?: number;
  confirmWhat?: string;
  hasClaims?: boolean;
  hasFees?: boolean;
  hasCall?: boolean;
};

export function MessageBox({ message, context }: { message: Message; context?: MessageContext }) {
  const [format, setFormat] = useState<"chat" | "email" | "call" | "complaint">("chat");
  const [copied, setCopied] = useState<"no" | "yes" | "failed">("no");
  const box = useRef<HTMLTextAreaElement>(null);
  const ids = useId();
  const text = message[format];
  const formats = [
    ["chat", "Chat"],
    ["email", "Email"],
    ["call", "Call script"],
    ["complaint", "Complaint"],
  ] as const;
  const mailtoHref = (() => {
    if (format !== "email") return null;
    const lines = text.split("\n");
    const subject = lines[0]?.startsWith("Subject: ") ? lines[0].slice(9) : "Billing correction";
    const body = lines[0]?.startsWith("Subject: ") ? lines.slice(2).join("\n") : text;
    const href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    return href.length <= 2_000 ? href : null;
  })();
  const [beforeFcc, afterFcc] = COMPLAINT_WHERE.split("consumercomplaints.fcc.gov");
  const waitingCount = context?.waitingCount ?? 0;

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[17px] font-semibold">Message</h2>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {/* Tabs as screen readers announce them: one Tab stop, the selected tab; the arrow keys, Home and End move
              between them and select as they go. */}
          <div
            role="tablist"
            aria-label="Message format"
            className="inline-flex flex-wrap rounded-lg bg-fill p-0.5"
            onKeyDown={(event) => {
              const at = formats.findIndex(([value]) => value === format);
              const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: formats.length - 1 }[event.key];
              if (to === undefined) return;
              event.preventDefault();
              const [next] = formats[(to + formats.length) % formats.length];
              setFormat(next);
              setCopied("no");
              document.getElementById(`${ids}-${next}`)?.focus();
            }}
          >
            {formats.map(([value, label]) => (
              <button key={value} id={`${ids}-${value}`} role="tab" type="button" tabIndex={format === value ? 0 : -1} aria-selected={format === value} aria-controls={`${ids}-panel`} onClick={() => { setFormat(value); setCopied("no"); }} className={`h-7 whitespace-nowrap rounded-md px-1.5 text-[13px] sm:px-3 ${format === value ? "bg-white font-medium shadow-[0_1px_2px_rgb(0_0_0/0.12)]" : "text-text-2 hover:text-text"}`}>
                {label}
              </button>
            ))}
          </div>
          {mailtoHref && (
            <a href={mailtoHref} className="inline-flex h-8 items-center rounded-lg bg-fill px-3 text-[13px] text-text hover:bg-fill-2">
              Open in Mail
            </a>
          )}
          <button
            type="button"
            onClick={() => {
              Promise.resolve()
                .then(() => navigator.clipboard.writeText(text))
                .then(
                  () => {
                    setCopied("yes");
                    setTimeout(() => setCopied("no"), 1600);
                  },
                  // A browser that blocks the clipboard (an embedded page, a denied permission) or has none (an older or
                  // in-app browser) gets the text selected to copy by hand.
                  () => {
                    box.current?.select();
                    setCopied("failed");
                  },
                );
            }}
            className="h-8 min-w-[72px] rounded-lg bg-text px-3 text-[13px] font-medium text-white hover:bg-black"
          >
            {copied === "yes" ? "Copied" : copied === "failed" ? "Selected, copy it yourself" : "Copy"}
          </button>
        </div>
      </div>
      {waitingCount > 0 && (
        <p className="rounded-lg bg-fill px-3 py-2 text-[13px] text-text-2 print:hidden">
          {waitingCount} {waitingCount === 1 ? "claim" : "claims"} ({usd(context?.waitingCents ?? 0)}) waiting above — confirm {context?.confirmWhat ?? "above"} to add {waitingCount === 1 ? "it" : "them"} to this message.
        </p>
      )}
      <div role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-${format}`}>
        {/* Grown to the whole message where the browser can size a text box to its content: the message is what gets
            sent, and at 280 px a phone showed a quarter of a year's email. Elsewhere it keeps its height and scrolls. */}
        <textarea ref={box} readOnly value={text} aria-label="Message to send" className="block h-[280px] w-full resize-none rounded-xl bg-fill p-4 text-[15px] leading-[22px] field-sizing-content supports-[field-sizing:content]:h-auto print:hidden" />
        {/* A printed text box shows only what fits its height on screen; on paper the whole message prints instead. */}
        <p className="hidden whitespace-pre-wrap text-[13px] leading-[19px] print:block">{text}</p>
      </div>
      {format === "complaint" && (
        <div className="flex flex-col gap-1 text-[13px] text-text-2 print:hidden">
          <p className="tabular-nums">
            {text.length.toLocaleString("en-US")} / 2,000 characters
            {text.length <= 2_000
              ? ` — fits the FCC form with ${(2_000 - text.length).toLocaleString("en-US")} left for the company’s reply.`
              : " — shorten before pasting into the FCC form."}
          </p>
          <p>
            {beforeFcc}
            <a href="https://consumercomplaints.fcc.gov" target="_blank" rel="noopener noreferrer" className="underline hover:text-text">
              consumercomplaints.fcc.gov
            </a>
            {afterFcc}
          </p>
        </div>
      )}
      {format === "call" && (
        <details className="border-t border-line print:hidden">
          <summary className="flex h-11 cursor-pointer list-none items-center justify-between text-[15px]">
            <span>If the rep pushes back</span>
            <span className="text-[13px] text-text-2">Rebuttals</span>
          </summary>
          <ul className="flex flex-col gap-2 pb-3 text-[13px] leading-[18px] text-text-2">
            {context?.hasCall && (
              <li>
                <span className="font-medium text-text">“I don&apos;t see that offer on your account”:</span> Read the exact timestamped quote from your call recording and ask for a supervisor or retention team who can check call notes and apply the promised rate.
              </li>
            )}
            {context?.hasClaims && (
              <li>
                <span className="font-medium text-text">“Promotional pricing expired”:</span> Cite the exact confirmation wording or end date and ask them to verify the original order date in their billing system.
              </li>
            )}
            {context?.hasFees && (
              <li>
                <span className="font-medium text-text">“That fee is a government tax”:</span> Broadcast TV, Regional Sports, Network Enhancement and Regulatory Cost Recovery charges are company-set surcharges, not government taxes. Ask whether they can waive or credit them.
              </li>
            )}
            <li>
              <span className="font-medium text-text">If they refuse a full credit:</span> Get a reference number, ask for Retention, and note that an FCC Informal Complaint requires a written carrier response within 30 days.
            </li>
          </ul>
        </details>
      )}
      {/* The button's own "Copied" isn't spoken while it has focus; a status line is. A refused copy needs none: the
          message is selected and takes focus. */}
      <p role="status" className="sr-only">
        {copied === "yes" ? "Message copied" : ""}
      </p>
    </section>
  );
}

export function Trace({ calls, spentMicros, notes }: { calls: CallRecord[]; spentMicros: number; notes: string[] }) {
  const totalInput = calls.reduce((t, c) => t + (c.reused ? 0 : c.inputTokens), 0);
  const totalCached = calls.reduce((t, c) => t + (c.reused ? 0 : c.cachedTokens), 0);
  const cacheNote =
    totalCached > 0 && totalInput > 1
      ? `${totalCached.toLocaleString("en-US")} of ${totalInput.toLocaleString("en-US")} input tokens served from Meta's prompt cache (${Math.round((totalCached / totalInput) * 100)}%).`
      : null;
  const allNotes = cacheNote ? [...notes, cacheNote] : notes;
  return (
    <details className="border-t border-line">
      <summary className="flex h-11 cursor-pointer list-none items-center justify-between text-[15px]">
        <span>How it was checked</span>
        <span className="text-[13px] text-text-2 tabular-nums">{formatMicros(spentMicros)}</span>
      </summary>
      <div className="flex flex-col gap-3 pb-4 text-[13px] leading-[18px] text-text-2">
        {allNotes.map((note, i) => (
          <p key={i}>{note}</p>
        ))}
        {/* Scrolls on its own when the screen is too narrow for its columns (a phone zoomed in), not the whole page. */}
        <div className="overflow-x-auto">
        <table className="w-full text-left tabular-nums">
          <thead>
            <tr>
              {/* Columns after the first keep a gap, so on a phone a long count never runs into the next one. */}
              <th className="py-1.5 font-normal">Muse Ember step</th>
              <th className="py-1.5 pl-2 font-normal">Effort</th>
              <th className="py-1.5 pl-2 text-right font-normal">Tokens in</th>
              <th className="py-1.5 pl-2 text-right font-normal">Cached</th>
              <th className="py-1.5 pl-2 text-right font-normal">Tokens out</th>
              <th className="py-1.5 pl-2 text-right font-normal">Cost</th>
            </tr>
          </thead>
          <tbody>
            {calls.map((call, i) => (
              <tr key={i} className="border-t border-line">
                <td className="py-1.5 text-text">{CALL_NAMES[call.name] ?? call.name}</td>
                <td className="py-1.5 pl-2">{call.effort}</td>
                <td className="py-1.5 pl-2 text-right">{call.reused ? "reused" : call.inputTokens.toLocaleString("en-US")}</td>
                <td className="py-1.5 pl-2 text-right">{call.reused ? "" : call.cachedTokens > 0 ? `${call.cachedTokens.toLocaleString("en-US")} (${Math.round((call.cachedTokens / Math.max(1, call.inputTokens)) * 100)}%)` : "0"}</td>
                <td className="py-1.5 pl-2 text-right">{call.reused ? "" : call.outputTokens.toLocaleString("en-US")}</td>
                <td className="py-1.5 pl-2 text-right">{formatMicros(call.costMicros)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </details>
  );
}

// A sample's saved check shown in place of a refused live one says so first, so it isn't taken for a check run now.
export function SavedNote({ note }: { note: string }) {
  return <p className="mb-4 max-w-[44rem] rounded-lg bg-fill px-3 py-2 text-[13px]">{note}</p>;
}

export function ResultView({
  result,
  bill,
  pages,
  omittedPages,
  callUrl,
  selection,
  dispatch,
  backLabel,
  onBack,
  saved = null,
}: {
  result: SingleResult;
  bill: number;
  pages: ShownPage[];
  // Pages of a long PDF past the limit that weren't read, of the bill and of the offer.
  omittedPages: { bill: number; offer: number };
  callUrl: string | null;
  selection: Selection;
  dispatch: (action: CheckAction) => void;
  backLabel: string;
  onBack: () => void;
  // Why a sample's saved check is shown instead of a live one, and from when; null for a live check.
  saved?: string | null;
}) {
  const [focus, setFocus] = useState<string[] | null>(null);
  const back = (
    <button type="button" onClick={onBack} className="h-9 shrink-0 rounded-lg bg-fill px-4 text-[15px] hover:bg-fill-2 print:hidden">
      {backLabel}
    </button>
  );
  const savedNote = saved && <SavedNote note={saved} />;

  if (result.outcome !== "checked") {
    return (
      <section className="mx-auto flex w-full max-w-[1120px] flex-col items-start gap-3 px-6 pt-10">
        <div ref={focusOnShow} tabIndex={-1} className="outline-none">
          {savedNote}
          <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.02em]">{result.outcome === "not_a_bill" ? "This isn't a bill" : "Couldn't check this bill"}</h1>
        </div>
        {result.outcome === "could_not_check" && <p className="text-[17px] text-text-2 wrap-anywhere">{inPlainWords(result.reason)}</p>}
        <p className="max-w-[40rem] text-[15px]">
          {result.outcome === "not_a_bill"
            ? "Add the statement itself: the PDF, or screenshots of the page that shows the billing period and each charge."
            : omittedPages.bill > 0
              ? `Only the first ${pages.length} of ${pages.length + omittedPages.bill} pages were read. Add the pages with the charges as their own PDF, or as screenshots.`
              : "Try the PDF from the company's website, or screenshots that show every charge and the total, uncropped."}
        </p>
        <p className="text-[13px] text-text-2 tabular-nums">Cost {formatMicros(result.spentMicros)}</p>
        {back}
      </section>
    );
  }

  const linesOf = (ids: string[]) => ids.flatMap((id) => result.reading.line_items.find((line) => line.id === id) ?? []);
  const promises = new Map<string, PromiseTerm>(result.promises.map((promise) => [promise.id, promise]));
  const questions = result.questions.filter((q) => SHOWN_QUESTIONS.has(q.kind));
  // The heading counts the charges asked about, by name: two questions on one plan (its conditions and its end date)
  // are one, and so is a fee printed once per line.
  const chargedNames = new Map(result.reading.line_items.filter((line) => line.amount_cents > 0).map((line) => [line.id, line.label]));
  const askedCharges = new Set(questions.flatMap((q) => q.lineIds.flatMap((id) => chargedNames.get(id) ?? []))).size || questions.length;
  // A claim waiting for the person to confirm still counts toward what can be asked back.
  const askTotal = result.claims.reduce((total, claim) => total + (selection.claims[claim.id] === "unselected" ? 0 : claim.amountCents), 0);
  const unconfirmed = result.claims.filter((claim) => selection.claims[claim.id] === "needs_confirmation");
  const waiting = unconfirmed.length > 0;
  const markedLines = new Set(unconfirmed.flatMap((claim) => claim.lineIds)).size;
  const provider = result.reading.provider;
  const printed = result.reading.printed.current_charges;
  // Pictures sorted out as chats or offers aren't bill pages; line items count pages within the bill.
  const billPages = result.billPages.flatMap((i) => pages[i] ?? []);
  const marks = billMarks(result, billPages);
  const focusLines = new Set(focus ?? []);

  const selectedIds = new Set(Object.entries(selection.claims).filter(([, mark]) => mark === "selected").map(([id]) => id));
  const includedIds = new Set(Object.entries(selection.questions).filter(([, on]) => on).map(([id]) => id));
  const message = selectedIds.size + includedIds.size > 0 || increaseSentence(result.change) ? buildMessage(result, selectedIds, includedIds) : null;
  const read = result.reading.line_items.length;
  const chargesThat = read === 1 ? "1 charge that" : `${read} charges that`;
  const addUp = read === 1 ? "adds up" : "add up";

  const verdict =
    result.claims.length > 0
      ? null
      : result.providerMismatch
        ? `The offer is from ${result.offerProvider}, not ${provider ?? "this company"}`
        : questions.length > 0
          ? `${askedCharges} ${askedCharges === 1 ? "charge" : "charges"} worth asking about`
          : // A rise since the earlier bill is what the message asks about, so it heads the page rather than "nothing".
            result.change && result.change.currentCents > result.change.earlierCents
            ? `This bill is ${usd(result.change.currentCents - result.change.earlierCents)} higher than the one before`
          : !result.hadOffer
            ? "Nothing to flag on this bill"
            : result.promises.length === 0
              ? "No price or promise found to check the bill against"
              : result.matchedPromiseIds.length === 0
                ? "Couldn't match your offer to this bill"
                : "Nothing is billed above your offer";

  const notes = [
    // Pictures in a pile that weren't the bill were read as the offer, as an earlier bill, or set aside; say so rather than drop them silently.
    ...(pages.length > billPages.length && billPages.length > 0 ? [`Read ${billPages.length} of the ${pages.length} pictures as this bill; the other ${pages.length - billPages.length === 1 ? "one was" : `${pages.length - billPages.length} were`} read as the offer or an earlier bill, or set aside.`] : []),
    ...(omittedPages.bill > 0 ? [`Read the first ${pages.length} of ${pages.length + omittedPages.bill} pages of this PDF; charges on the rest aren't included.`] : []),
    ...(omittedPages.offer > 0 ? [`Read the first ${MAX_OFFER_PAGES} of ${MAX_OFFER_PAGES + omittedPages.offer} pages of the offer; promises on the rest aren't included.`] : []),
    ...(printed && result.totals.lineSum === "mismatch" ? [`The charges add up to ${usd(result.totals.lineSumCents)}, but the bill prints ${usd(printed.cents)}.`] : []),
    ...(result.totals.balance === "mismatch" ? ["The previous balance, payments and new charges don't add up to the amount due."] : []),
    ...(result.hadOffer ? [`Compared ${read} ${read === 1 ? "charge" : "charges"} with ${result.matchedPromiseIds.length} ${result.matchedPromiseIds.length === 1 ? "promise" : "promises"}.`] : []),
    ...result.unused.flatMap((item) => {
      const why = UNUSED_TEXT[item.reason];
      // The reading writes some descriptions as sentences; the reason follows in brackets, so their own period goes.
      const description = promises.get(item.promiseId)?.description.replace(/[.\s]+$/, "") || "a promise";
      return why ? [`Not used: ${description} (${why}).`] : [];
    }),
  ];

  return (
    <section className="mx-auto w-full max-w-[1120px] px-6 pb-24 pt-6">
      <header className="flex flex-wrap items-end justify-between gap-4 pb-6">
        <div ref={focusOnShow} tabIndex={-1} className="outline-none">
          {savedNote}
          {verdict ? (
            <h1 className="text-[28px] font-semibold leading-[1.2] tracking-[-0.02em]">{verdict}</h1>
          ) : (
            <h1>
              {/* 28 px below 320 px wide (a phone zoomed in): an amount can't wrap, and at 40 "$1,250.00" is wider than the column. */}
              <span className="block text-[40px] font-semibold leading-none tracking-[-0.02em] tabular-nums max-[320px]:text-[28px]">{usd(askTotal)}</span>{" "}
              <span className="mt-2 block text-[17px] text-text-2">
                to ask back{provider ? ` from ${provider}` : ""}
                {waiting ? (result.transcript ? ", once you confirm what you heard" : result.billIsImage ? `, once you confirm the marked ${markedLines === 1 ? "line" : "lines"}` : ", once you confirm what the offer says") : ""}
              </span>
            </h1>
          )}
          {printed && result.totals.lineSum === "ok" && (
            <p className="mt-2 text-[13px] text-text-2">
              Read {chargesThat} {addUp} to the {usd(printed.cents)} printed on the bill.
            </p>
          )}
          {printed && result.totals.lineSum === "subtotal" && result.totals.subtotalLines !== null && (
            <p className="mt-2 text-[13px] text-text-2">
              The first {result.totals.subtotalLines} of {result.reading.line_items.length} charges {result.totals.subtotalLines === 1 ? "adds" : "add"} up to the {usd(printed.cents)} subtotal printed on the bill.
            </p>
          )}
          {result.totals.lineSum === "due" && result.reading.printed.total_due && (
            <p className="mt-2 text-[13px] text-text-2">
              Read {chargesThat}{result.totals.carriedCents !== 0 ? `, with the ${usd(result.totals.carriedCents)} carried over,` : ""} {addUp} to the {usd(result.reading.printed.total_due.cents)} due on the bill.
            </p>
          )}
          {result.totals.lineSum === "sections" && (
            <p className="mt-2 text-[13px] text-text-2">
              Read {chargesThat} {addUp} to the subtotals printed on the bill.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <button type="button" onClick={() => window.print()} className="h-9 shrink-0 rounded-lg bg-fill px-4 text-[15px] hover:bg-fill-2">
            Save evidence PDF
          </button>
          {back}
        </div>
      </header>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="flex flex-col gap-4 lg:sticky lg:top-6 lg:self-start">
          {billPages.map((page, index) => (
            <BillPage key={index} image={page.image} alt={`Bill page ${index + 1}`} marks={marks.filter((m) => m.page === index + 1)} focus={focusLines} />
          ))}
        </div>

        <div className="flex flex-col gap-10">
          {result.claims.length > 0 && (
            <Section title={result.claims.every((claim) => claim.kind === "credit_missing") ? "Missing from the bill" : result.claims.some((claim) => claim.kind === "credit_missing") ? "Not billed as promised" : "Charged above the promise"}>
              <ol>
                {result.claims.map((claim, i) => (
                  <ClaimRow
                    key={claim.id}
                    claim={claim}
                    index={i}
                    result={result}
                    callUrl={callUrl}
                    mark={selection.claims[claim.id]}
                    onToggle={() => dispatch({ type: "toggle_claim", bill, id: claim.id })}
                    onConfirm={() => dispatch({ type: "confirm_claim", bill, id: claim.id })}
                    onFocus={setFocus}
                  />
                ))}
              </ol>
            </Section>
          )}

          {result.dropped.length > 0 && (
            <Section title="Dropped after checking the company's side">
              <ul>
                {result.dropped.map((item) => {
                  // On a call result the offer is the call, so words from it were said there, at a moment that can be played.
                  const said = item.source === "offer" && result.transcript ? quotedAt(result.transcript, item.counterQuote) : null;
                  return (
                    <li key={item.claim.id} className="flex flex-col gap-1 border-b border-line py-3">
                      <div className="flex items-baseline justify-between gap-4 text-[15px]">
                        <p>{claimTitle(item.claim, linesOf(item.claim.lineIds))}</p>
                        <p className="text-text-2 line-through tabular-nums">{usd(item.claim.amountCents)}</p>
                      </div>
                      <p className="flex items-start gap-2 text-[13px] leading-[18px] text-text-2">
                        {said !== null && <PlayButton url={callUrl} from={said} to={turnEnd(result.transcript, said)} label={`Play what was said at ${formatClock(said)}`} />}
                        <span className={`wrap-anywhere ${said !== null ? "pt-[5px]" : ""}`}>
                          {item.source === "bill" ? "The bill says" : result.transcript ? "Said on the call" : "The offer says"} “{item.counterQuote}”
                        </span>
                      </p>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {questions.length > 0 && (
            <Section title="Worth asking about">
              <ul>
                {questions.map((question) => {
                  const questionLines = linesOf(question.lineIds);
                  const canInclude = question.kind === "unagreed_fee" || question.kind === "repeated_charge";
                  // A note judged against a promise (its dates, its conditions, its price) shows the promise with it.
                  const judgedAgainst = question.promiseId ? promises.get(question.promiseId) : undefined;
                  const heard = heardAt(result, judgedAgainst);
                  return (
                    <li key={question.id} tabIndex={0} onMouseEnter={() => setFocus(question.lineIds)} onMouseLeave={() => setFocus(null)} onFocus={() => setFocus(question.lineIds)} onBlur={() => setFocus(null)} className="flex flex-col gap-2 border-b border-line py-3 focus-visible:bg-fill">
                      <div className="flex items-baseline justify-between gap-4 text-[15px]">
                        <p>{questionTitle(question, questionLines, result)}</p>
                        {questionLines[0] && (
                          <p className="text-text-2 tabular-nums">
                            {/* A repeat puts one copy at stake, not their sum. */}
                            {question.kind === "repeated_charge" && questionLines.every((l) => l.amount_cents === questionLines[0].amount_cents)
                              ? `${usd(questionLines[0].amount_cents)} each`
                              : usd(questionLines.reduce((t, l) => t + l.amount_cents, 0))}
                          </p>
                        )}
                      </div>
                      {judgedAgainst && (
                        <p className="flex items-start gap-2 text-[13px] leading-[18px] text-text-2">
                          {heard !== null && <PlayButton url={callUrl} from={heard} to={turnEnd(result.transcript, heard)} label={`Play what was said at ${formatClock(heard)}`} />}
                          <span className={`wrap-anywhere ${heard !== null ? "pt-[5px]" : ""}`}>Promised: “{judgedAgainst.quote}”</span>
                        </p>
                      )}
                      {canInclude && (
                        <label className="inline-flex min-h-6 shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap text-[13px] text-text-2 select-none">
                          <input type="checkbox" checked={selection.questions[question.id] === true} onChange={() => dispatch({ type: "toggle_question", bill, id: question.id })} aria-label={`Ask in message: ${questionTitle(question, questionLines, result)}`} className="size-4 accent-[var(--text)]" />
                          Ask in message
                        </label>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {result.change && result.change.lines.length > 0 && (
            <Section title={result.change.currentCents === result.change.earlierCents ? "Same total as the earlier bill" : `${result.change.currentCents > result.change.earlierCents ? "Up" : "Down"} ${usd(Math.abs(result.change.currentCents - result.change.earlierCents))} since the earlier bill`}>
              <ul>
                {result.change.lines.map((line) => (
                  <li key={line.label} className="flex items-baseline justify-between gap-4 border-b border-line py-3 text-[15px]">
                    <p>{line.label}</p>
                    <p className="shrink-0 tabular-nums text-text-2">
                      {line.beforeCents === null ? "new" : usd(line.beforeCents)} → <span className="text-text">{line.afterCents === null ? "gone" : usd(line.afterCents)}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {result.explained.length > 0 && (
            <Section title="Explained by your offer">
              <ul>
                {result.explained.map((item) => {
                  const promise = promises.get(item.promiseId);
                  const heard = heardAt(result, promise);
                  return (
                    <li key={item.id} className="flex flex-col gap-1 border-b border-line py-3">
                      <p className="text-[15px]">
                        {listNames(charged(linesOf(item.lineIds)))}: the promise ended {shortDate(item.endedOn)}, before this bill
                      </p>
                      {promise && (
                        <p className="flex items-start gap-2 text-[13px] leading-[18px] text-text-2">
                          {heard !== null && <PlayButton url={callUrl} from={heard} to={turnEnd(result.transcript, heard)} label={`Play what was said at ${formatClock(heard)}`} />}
                          <span className={`wrap-anywhere ${heard !== null ? "pt-[5px]" : ""}`}>“{promise.quote}”</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}

          {result.transcript && result.transcript.length > 0 && <Transcript transcript={result.transcript} provider={result.offerProvider ?? provider} callUrl={callUrl} />}

          {message ? (
            <MessageBox
              message={message}
              context={{
                waitingCount: unconfirmed.length,
                waitingCents: unconfirmed.reduce((t, c) => t + c.amountCents, 0),
                confirmWhat: result.transcript ? "what you heard" : result.billIsImage ? (markedLines === 1 ? "the marked line" : "the marked lines") : "what the offer says",
                hasClaims: selectedIds.size > 0,
                hasFees: questions.some((q) => includedIds.has(q.id) && q.kind === "unagreed_fee"),
                hasCall: result.transcript !== null,
              }}
            />
          ) : (
            waiting && (
              <p className="text-[13px] text-text-2 print:hidden">
                Confirm {result.transcript ? "what you heard" : result.billIsImage ? (markedLines === 1 ? "the marked line" : "the marked lines") : "what the offer says"} above to draft your dispute.
              </p>
            )
          )}
          <Trace calls={result.calls} spentMicros={result.spentMicros} notes={notes} />
        </div>
      </div>
    </section>
  );
}
