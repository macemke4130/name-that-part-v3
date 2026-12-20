import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addDays, centralDate, centralSql, midnightUtc, mondayOf, monthOf, offsetMinutes } from "./central-time.ts";

describe("Central time", () => {
  it("knows the offset in winter and summer", () => {
    assert.equal(offsetMinutes(Date.parse("2026-01-15T12:00:00Z")), -360);
    assert.equal(offsetMinutes(Date.parse("2026-07-15T12:00:00Z")), -300);
  });

  it("finds local midnight on both sides of daylight saving", () => {
    assert.equal(new Date(midnightUtc("2026-01-15")).toISOString(), "2026-01-15T06:00:00.000Z");
    assert.equal(new Date(midnightUtc("2026-07-15")).toISOString(), "2026-07-15T05:00:00.000Z");
    // The days the clocks change: midnight is still before the 2 a.m. switch.
    assert.equal(new Date(midnightUtc("2026-03-08")).toISOString(), "2026-03-08T06:00:00.000Z");
    assert.equal(new Date(midnightUtc("2026-11-01")).toISOString(), "2026-11-01T05:00:00.000Z");
  });

  it("dates an instant by the Central calendar", () => {
    assert.equal(centralDate(Date.parse("2026-12-20T05:59:00Z")), "2026-12-19"); // 11:59 p.m. the night before
    assert.equal(centralDate(Date.parse("2026-12-20T06:00:00Z")), "2026-12-20");
  });

  it("weeks start on Monday, months on the 1st", () => {
    assert.equal(mondayOf("2026-12-20"), "2026-12-14"); // a Sunday
    assert.equal(mondayOf("2026-12-14"), "2026-12-14");
    assert.equal(monthOf("2026-12-20"), "2026-12-01");
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  });

  it("builds SQL with the exact switch times", () => {
    assert.equal(centralSql("t", Date.parse("2026-01-01T00:00:00Z"), Date.parse("2026-02-01T00:00:00Z")), "(t + INTERVAL -360 MINUTE)");
    assert.equal(
      centralSql("t", Date.parse("2026-01-01T00:00:00Z"), Date.parse("2027-01-01T00:00:00Z")),
      "(t + INTERVAL (CASE WHEN t < '2026-03-08 08:00:00' THEN -360 WHEN t < '2026-11-01 07:00:00' THEN -300 ELSE -360 END) MINUTE)",
    );
  });
});
