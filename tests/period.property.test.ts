import assert from "node:assert/strict";
import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/node";
import { isoWeek } from "../src/lib/format";
import { periodRange } from "../src/lib/period";

// Generate actual Gregorian dates, including month ends and leap days.
// Use UTC solely for calendar-day arithmetic in the oracle: a local week
// can contain a DST transition and need not be exactly 168 elapsed hours.
const dayMs = 86_400_000;
const dateOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const calendarMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const date = gen.int({ min: 0, max: 365 * 12 }).map((offset) => dateOf(Date.UTC(2020, 0, 1) + offset * dayMs));

propTest(
  "week ranges contain the date, span Monday to Sunday and agree with ISO week labels",
  { maxRuns: 100 },
  property(date, (day) => {
    const range = periodRange(day, "week");
    const from = calendarMs(range.from);
    const to = calendarMs(range.to);
    assert.ok(range.from <= day && day <= range.to, "week contains selected day");
    assert.equal(new Date(from).getUTCDay(), 1, "week starts on Monday");
    assert.equal(new Date(to).getUTCDay(), 0, "week ends on Sunday");
    assert.equal(to - from, 6 * dayMs, "week covers seven calendar days");
    const label = isoWeek(day);
    for (let cursor = from; cursor <= to; cursor += dayMs) {
      const member = dateOf(cursor);
      assert.deepEqual(periodRange(member, "week"), range, "each member selects the same week");
      assert.deepEqual(isoWeek(member), label, "each member has the same ISO label");
    }
  }).example(["2026-03-29"]).example(["2026-10-25"]).example(["2027-01-01"]),
);

propTest(
  "month ranges end on the final calendar day, and day ranges contain only the selected day",
  { maxRuns: 100 },
  property(date, (day) => {
    const range = periodRange(day, "month");
    assert.ok(range.from <= day && day <= range.to, "month contains selected day");
    assert.equal(range.from, `${day.slice(0, 7)}-01`, "month starts on the first day");
    assert.equal(range.to.slice(0, 7), day.slice(0, 7), "last day is in the selected month");
    assert.equal(dateOf(calendarMs(range.to) + dayMs).slice(8), "01", "next calendar day is the first of the next month");
    assert.deepEqual(periodRange(range.from, "month"), range);
    assert.deepEqual(periodRange(range.to, "month"), range);
    assert.deepEqual(periodRange(day, "day"), { from: day, to: day });
  }).example(["2024-02-29"]).example(["2026-12-31"]).example(["2027-02-01"]),
);
