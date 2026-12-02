import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { realRun } from "@/data/real-bills";
import { formatMicros } from "@/lib/cost";
import { unagreedFees } from "@/lib/real-bills";
import RealBills from "./page";

// The real-bills page as built from the saved run, reduced to its text.
const text = renderToStaticMarkup(createElement(RealBills))
  .replace(/<[^>]+>/g, "\n")
  .replace(/&amp;/g, "&")
  .replace(/&#x27;/g, "'")
  .split("\n")
  .map((part) => part.trim())
  .filter(Boolean);

test("counts of a thousand or more are written with a comma", () => {
  const unformatted = text.filter((part) => /(^|\s)\d{4,} (posts|bills)\b/.test(part));
  expect(unformatted).toEqual([]);
});

test("no question on a bill names the same line twice in a row", () => {
  const asked = text.filter((part) => part.startsWith("Worth asking about:") || /^[^:]+$/.test(part)).join("\n");
  const repeats = [...asked.matchAll(/(?:^|, )([^,\n]{4,}), \1(?=,|$|\n)/gm)].map((m) => m[1]);
  expect(repeats).toEqual([]);
});

test("one of something is never written with a plural", () => {
  expect(text.filter((part) => /\b1 (bills|charges|posts|times|lines)\b/.test(part))).toEqual([]);
});

test("a missing credit is described as missing, never as a charge above a promise", () => {
  const credits = realRun.results.flatMap((bill) => (bill.outcome === "checked" ? bill.claims.filter((claim) => claim.kind === "credit_missing") : []));
  expect(credits.length).toBeGreaterThan(0);
  for (const claim of credits) expect(text.join(" ")).toContain(`credit missing: credited $${(claim.actualCents / 100).toFixed(2)} on ${claim.lines.join(", ")}`);
  expect(text.filter((part) => /above the promise: billed \$0\.00|1 post had a charge above a promise/.test(part))).toEqual([]);
});

// A bill's fees nobody agreed to are what the page's headline counts; under each such bill in the list of every bill
// they are named as that, with their total, not folded into a list of things "worth asking about".
test("every bill with fees nobody agreed to says so under it, with the fees' total", () => {
  const withFees = realRun.results.filter((bill) => bill.outcome === "checked" && bill.claims.length === 0 && unagreedFees(bill).length > 0);
  const everyBill = text.slice(text.indexOf("Every bill"));
  expect(withFees.length).toBeGreaterThan(0);
  expect(everyBill.filter((part) => part === "Company fees the poster never mentions agreeing to:")).toHaveLength(withFees.length);
});

// Readings copy a company's name as printed, often in capitals ("KINETIC BY WINDSTREAM", "DIRECTV"); the page writes it
// as the company does, small words and its own capitals included.
test("a company read in capitals is written as the company writes it", () => {
  expect(text).toContain("Kinetic by Windstream");
  expect(text.filter((part) => /^DirecTV(,|$)/.test(part)).length).toBeGreaterThan(0);
  expect(text.filter((part) => /KINETIC|Kinetic By|^Directv|^DIRECTV/.test(part))).toEqual([]);
});

test("every post read is accounted for: real bills, not bills, and bills that couldn't be read", () => {
  const count = (outcome: string) => realRun.results.filter((bill) => bill.outcome === outcome).length;
  const read = count("checked") + count("not_a_bill") + count("could_not_check");
  const page = text.join(" ");
  expect(page).toContain(`Posts read ${read.toLocaleString("en-US")}`);
  expect(page).toContain(`Real bills among them ${count("checked")}`);
  expect(page).toContain(`${count("not_a_bill").toLocaleString("en-US")} posts showed chats, app screens or ads rather than a bill, ${count("could_not_check")} showed a bill whose charges couldn't be read reliably, so they weren't checked, and`);
});

test("the company table adds up to every real bill, every bill with fees and the page's fee total", () => {
  const html = renderToStaticMarkup(createElement(RealBills));
  const table = html.slice(html.indexOf(">By company<"), html.indexOf(">Every bill<"));
  const rows = [...table.matchAll(/<tr[^>]*>((?:<td[^>]*>.*?<\/td>){4})<\/tr>/g)].map((row) => [...row[1].matchAll(/<td[^>]*>(.*?)<\/td>/g)].map((cell) => cell[1].replace(/<!-- -->/g, "")));
  const cents = (cell: string) => (cell === "—" ? 0 : Math.round(Number(cell.replace(/[$,]/g, "")) * 100));
  const bills = realRun.results.filter((bill) => bill.outcome === "checked");
  const fees = bills.map((bill) => unagreedFees(bill).reduce((t, fee) => t + fee.cents, 0));
  expect(rows.length).toBeGreaterThan(1);
  expect(rows.reduce((t, row) => t + Number(row[1]), 0)).toBe(bills.length);
  expect(rows.reduce((t, row) => t + Number(row[2]), 0)).toBe(fees.filter((c) => c > 0).length);
  expect(rows.reduce((t, row) => t + cents(row[3]), 0)).toBe(fees.reduce((t, c) => t + c, 0));
});

test("the most common fees count bills, so a fee printed once per phone line counts its bill once", () => {
  const list = text.slice(text.indexOf("Fees that showed up most") + 2, text.indexOf("By company"));
  const key = (label: string) =>
    label.toLowerCase().replace(/\bcalifornia\b/, "ca").replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim().replace(/ (fee|charge|surcharge)$/, "");
  const billsWith = (label: string) => realRun.results.filter((bill) => bill.outcome === "checked" && unagreedFees(bill).some((fee) => fee.lines.some((line) => key(line) === key(label)))).length;
  const rows = list.flatMap((part, i) => (/^\d+ bills?$/.test(part) ? [{ label: list[i - 1], count: Number.parseInt(part, 10) }] : []));
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row, row.label).toEqual({ label: row.label, count: billsWith(row.label) });
});

// Bills print the same fee different ways ("California Cost Recovery Charge" beside "CA Cost Recovery Charge",
// "Broadcast TV Surcharge" beside "Broadcast TV Fee"); each is one fee on the list, counted on every bill that has it.
test("a fee printed two ways is one fee on the most-common list", () => {
  const list = text.slice(text.indexOf("Fees that showed up most") + 2, text.indexOf("By company"));
  const count = (label: string) => list[list.indexOf(label) + 1];
  expect(count("CA Cost Recovery Charge")).toBe("7 bills");
  expect(count("Broadcast TV Fee")).toBe("6 bills");
  expect(count("Regulatory Cost Recovery")).toBe("5 bills");
  expect(list).not.toContain("California Cost Recovery Charge");
});

// The posts' own costs are only each post's final check; the census total adds every earlier pass and re-read, so
// a cost per post divided from that total would overstate what checking costs.
test("the cost per post is what the posts' checks cost, and the census total is said to include its re-reads", () => {
  const read = realRun.results.filter((bill) => !(bill.outcome === "error" && bill.error === "images unavailable"));
  const perPost = read.reduce((t, bill) => t + bill.spentMicros, 0) / read.length;
  expect(text[text.indexOf("Cost per post") + 1]).toBe(formatMicros(perPost));
  const intro = text.find((part) => part.includes("public Reddit posts about"))!;
  expect(intro).toContain(formatMicros(realRun.spentMicros));
  expect(intro).toMatch(/re-read/);
  expect(intro).not.toContain("The whole run");
});

test("shows the under-$10 economics proof, interactive filter counts, and arithmetic verification notes", () => {
  const page = text.join(" ");
  expect(page).toContain("How this stayed under $10");
  expect(page).toContain("216,796 of 229,354 input tokens cached (95%)");
  expect(page).toContain("All (132)");
  expect(page).toContain("Company fees (36)");
  expect(page).toContain("Price jump (7)");
  expect(page).toContain("Paid back (4)");
  expect(page).toContain("Adds up to the cent");
});