export type Section = "service" | "equipment" | "fees" | "taxes" | "credits";

export type Line = { label: string; cents: number; section: Section; detail?: string };

export type Expected = {
  claims: { kind: "price_above_promise" | "included_charged" | "credit_missing"; labels: string[]; amountCents: number }[];
  questions: { kind: "unagreed_fee" | "repeated_charge" | "partial_period" | "conditions_unproven"; labels: string[] }[];
  explained: { kind: "promise_ended"; labels: string[] }[];
};

export type BillSpec = {
  id: string;
  provider: { name: string; address: string; phone: string; web: string };
  customer: { name: string; address: string };
  account: string;
  statementDate: string;
  period: { start: string; end: string };
  dueDate: string;
  previousBalanceCents: number;
  paymentCents: number;
  lines: Line[];
  notices: string[];
  proof: string;
  expected: Expected;
};

const customer = { name: "Jordan Lee", address: "418 Alder St, Apt 3, Oakland, CA 94610" };

const bayline = {
  name: "Bayline Fiber",
  address: "PO Box 2211, San Jose, CA 95109",
  phone: "1-866-555-0144",
  web: "bayline.example",
};

const baylineBill = {
  provider: bayline,
  customer,
  account: "8317 2209 4415",
  statementDate: "2026-11-10",
  period: { start: "2026-11-12", end: "2026-12-11" },
  dueDate: "2026-12-01",
  previousBalanceCents: 6249,
  paymentCents: 6249,
  lines: [
    { label: "Fiber 500 Internet", cents: 7500, section: "service", detail: "Nov 12 - Dec 11" },
    { label: "Wi-Fi Gateway Rental", cents: 1500, section: "equipment", detail: "Nov 12 - Dec 11" },
    { label: "Network Enhancement Fee", cents: 399, section: "fees" },
    { label: "Autopay & Paperless Discount", cents: -500, section: "credits" },
    { label: "CA Communications Users Tax", cents: 251, section: "taxes" },
    { label: "Regulatory Recovery Fee", cents: 99, section: "taxes" },
  ],
  notices: [
    "Your promotional pricing ended on 10/31/2026. Your service now bills at the standard rate.",
    "Questions about your bill? Visit bayline.example/help or call 1-866-555-0144.",
  ],
} satisfies Partial<BillSpec>;

export const internetGuaranteed: BillSpec = {
  ...baylineBill,
  id: "internet-guaranteed",
  proof: [
    "From: Bayline Fiber <orders@bayline.example>",
    "Subject: Your Bayline order is confirmed",
    "Date: October 28, 2025",
    "",
    "Hi Jordan, thanks for choosing Bayline Fiber.",
    "",
    "Your plan: Fiber 500 Internet",
    "Monthly price: $55.00/mo with Autopay & Paperless (2-year price guarantee through 10/31/2027)",
    "Wi-Fi Gateway: included at no extra cost",
    "Installation: free",
    "",
    "Price excludes taxes and government fees. The 2-year price guarantee applies to your internet plan rate.",
  ].join("\n"),
  expected: {
    claims: [
      { kind: "price_above_promise", labels: ["Fiber 500 Internet", "Autopay & Paperless Discount"], amountCents: 1500 },
      { kind: "included_charged", labels: ["Wi-Fi Gateway Rental"], amountCents: 1500 },
    ],
    questions: [
      { kind: "unagreed_fee", labels: ["Network Enhancement Fee"] },
      { kind: "unagreed_fee", labels: ["Regulatory Recovery Fee"] },
    ],
    explained: [],
  },
};

export const internetExpired: BillSpec = {
  ...baylineBill,
  id: "internet-expired",
  proof: [
    "From: Bayline Fiber <orders@bayline.example>",
    "Subject: Your Bayline order is confirmed",
    "Date: October 28, 2025",
    "",
    "Hi Jordan, thanks for choosing Bayline Fiber.",
    "",
    "Your plan: Fiber 500 Internet",
    "Promotional price: $55.00/mo with Autopay & Paperless for 12 months (through 10/31/2026)",
    "Wi-Fi Gateway: included for 12 months (through 10/31/2026)",
    "Installation: free",
    "",
    "After the promotional period, regular rates apply. Price excludes taxes and government fees.",
  ].join("\n"),
  expected: {
    claims: [],
    questions: [
      { kind: "unagreed_fee", labels: ["Network Enhancement Fee"] },
      { kind: "unagreed_fee", labels: ["Regulatory Recovery Fee"] },
    ],
    explained: [
      { kind: "promise_ended", labels: ["Fiber 500 Internet", "Autopay & Paperless Discount"] },
      { kind: "promise_ended", labels: ["Wi-Fi Gateway Rental"] },
    ],
  },
};

export const mobile: BillSpec = {
  id: "mobile-autopay",
  provider: {
    name: "Northstar Wireless",
    address: "1200 Market St, Suite 400, San Francisco, CA 94102",
    phone: "1-800-555-0199",
    web: "northstar.example",
  },
  customer,
  account: "5521-0937",
  statementDate: "2026-11-03",
  period: { start: "2026-11-04", end: "2026-12-03" },
  dueDate: "2026-11-24",
  previousBalanceCents: 7188,
  paymentCents: 7188,
  lines: [
    { label: "Unlimited Plus - Line 1 (510) 555-0132", cents: 3500, section: "service" },
    { label: "Unlimited Plus - Line 2 (510) 555-0178", cents: 3500, section: "service" },
    { label: "Device Protection - Line 1", cents: 900, section: "service" },
    { label: "Device Protection - Line 1", cents: 900, section: "service" },
    { label: "Administrative & Telco Recovery Charge", cents: 698, section: "fees", detail: "$3.49 x 2 lines" },
    { label: "Federal Universal Service Fund", cents: 112, section: "taxes" },
    { label: "State 911 Surcharge", cents: 70, section: "taxes" },
  ],
  notices: ["Autopay is on. Your payment of the total due will be drafted on 11/24/2026."],
  proof: [
    "Northstar Wireless - Plan summary",
    "Unlimited Plus, 2 lines",
    "$35/line per month, minus a $5/line Autopay discount each month",
    "Taxes & fees extra.",
  ].join("\n"),
  expected: {
    claims: [
      {
        kind: "credit_missing",
        labels: ["Unlimited Plus - Line 1 (510) 555-0132", "Unlimited Plus - Line 2 (510) 555-0178"],
        amountCents: 1000,
      },
    ],
    questions: [
      { kind: "repeated_charge", labels: ["Device Protection - Line 1"] },
      { kind: "unagreed_fee", labels: ["Administrative & Telco Recovery Charge"] },
    ],
    explained: [],
  },
};

export const internetDefense: BillSpec = {
  ...baylineBill,
  id: "internet-defense",
  lines: [
    { label: "Fiber 500 Internet", cents: 6500, section: "service", detail: "Nov 12 - Dec 11" },
    { label: "Wi-Fi Gateway Rental", cents: 1500, section: "equipment", detail: "Nov 12 - Dec 11" },
    { label: "Autopay & Paperless Discount", cents: -500, section: "credits" },
    { label: "CA Communications Users Tax", cents: 251, section: "taxes" },
  ],
  previousBalanceCents: 7751,
  paymentCents: 7751,
  notices: ["Questions about your bill? Visit bayline.example/help or call 1-866-555-0144."],
  proof: [
    "From: Bayline Fiber <orders@bayline.example>",
    "Subject: Your Bayline order is confirmed",
    "Date: October 28, 2025",
    "",
    "Hi Jordan, thanks for choosing Bayline Fiber.",
    "",
    "Your plan: Fiber 500 Internet",
    "Monthly price: $55.00/mo with Autopay & Paperless (2-year price guarantee through 10/31/2027)",
    "Wi-Fi Gateway: included at no extra cost",
    "Installation: free",
    "",
    "A $5.00/mo Regional Infrastructure Fee applies in your area and may be combined with your plan line.",
  ].join("\n"),
  expected: {
    claims: [{ kind: "included_charged", labels: ["Wi-Fi Gateway Rental"], amountCents: 1500 }],
    questions: [],
    explained: [],
  },
};

export const demoBills = [internetGuaranteed, internetExpired, mobile] as const;

// Twelve monthly Bayline statements under the 2-year guarantee: the price creeps up in August and the gateway
// fee appears in October. Claims: $5 in Aug and Sep, $15 + $15 in Oct and Nov; nothing before.
const MONTH_STARTS = ["2025-12-12", "2026-01-12", "2026-02-12", "2026-03-12", "2026-04-12", "2026-05-12", "2026-06-12", "2026-07-12", "2026-08-12", "2026-09-12", "2026-10-12", "2026-11-12"];

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export const yearBills: BillSpec[] = MONTH_STARTS.map((start, i) => {
  const internet = i >= 10 ? 7500 : i >= 8 ? 6500 : 6000;
  const lines: Line[] = [
    { label: "Fiber 500 Internet", cents: internet, section: "service" },
    ...(i >= 10 ? [{ label: "Wi-Fi Gateway Rental", cents: 1500, section: "equipment" as const }] : []),
    { label: "Autopay & Paperless Discount", cents: -500, section: "credits" },
    { label: "CA Communications Users Tax", cents: Math.round(internet * 0.0335), section: "taxes" },
  ];
  const claims: Expected["claims"] = [];
  if (i >= 8) claims.push({ kind: "price_above_promise", labels: ["Fiber 500 Internet", "Autopay & Paperless Discount"], amountCents: internet - 500 - 5500 });
  if (i >= 10) claims.push({ kind: "included_charged", labels: ["Wi-Fi Gateway Rental"], amountCents: 1500 });
  const previous = i === 0 ? 5701 : 0;
  return {
    ...internetGuaranteed,
    id: `year-${String(i + 1).padStart(2, "0")}`,
    statementDate: addDays(start, -2),
    period: { start, end: addDays(MONTH_STARTS[i + 1] ?? "2026-12-12", -1) },
    dueDate: addDays(start, 19),
    previousBalanceCents: previous,
    paymentCents: previous,
    lines,
    notices: ["Questions about your bill? Visit bayline.example/help or call 1-866-555-0144."],
    expected: { claims, questions: [], explained: [] },
  };
});

// Staged sales calls, spoken by two system voices. The first keeps the $55 price for two years; the second only for
// the first year, so the same bill has no claim.
export type CallTurn = { speaker: "company" | "customer"; text: string };
export const callTwoYears: CallTurn[] = [
  { speaker: "company", text: "Thanks for calling Bayline Fiber, this is Maria. Today is October twenty-eighth, twenty twenty-five. How can I help?" },
  { speaker: "customer", text: "Hi, I want to sign up for the Fiber 500 plan, but only if the price stays put." },
  { speaker: "company", text: "Absolutely. With autopay and paperless, Fiber 500 is fifty-five dollars a month, and that price is locked for two years." },
  { speaker: "customer", text: "And the Wi-Fi gateway?" },
  { speaker: "company", text: "The Wi-Fi gateway is included at no extra cost. You're all set." },
];
export const callFirstYear: CallTurn[] = [
  { speaker: "company", text: "Thanks for calling Bayline Fiber, this is Maria. Today is October twenty-eighth, twenty twenty-five. How can I help?" },
  { speaker: "customer", text: "Hi, I want to sign up for the Fiber 500 plan, but only if the price stays put." },
  { speaker: "company", text: "Sure. With autopay and paperless, Fiber 500 is fifty-five dollars a month for your first twelve months, then the regular rate applies." },
  { speaker: "customer", text: "And the Wi-Fi gateway?" },
  { speaker: "company", text: "The gateway is included for the first twelve months too. You're all set." },
];
