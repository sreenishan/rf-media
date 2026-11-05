import { describe, expect, it } from "vitest";
import { parseTypedNumber } from "@/lib/parse-number";

describe("typed numbers", () => {
  it("reads the ways people write amounts", () => {
    expect(parseTypedNumber("2500")).toBe(2500);
    expect(parseTypedNumber("2,500")).toBe(2500);
    expect(parseTypedNumber("1,29,050")).toBe(129050);
    expect(parseTypedNumber("₹2,500")).toBe(2500);
    expect(parseTypedNumber("Rs. 600")).toBe(600);
    expect(parseTypedNumber(" 2500.50 ")).toBe(2500.5);
    expect(parseTypedNumber(42)).toBe(42);
  });

  it("treats empty as no value", () => {
    expect(parseTypedNumber("")).toBeNull();
    expect(parseTypedNumber("   ")).toBeNull();
    expect(parseTypedNumber(null)).toBeNull();
    expect(parseTypedNumber(undefined)).toBeNull();
  });

  it("marks anything else as not a number, so the form can say so", () => {
    for (const bad of ["2500e", "1e5", "abc", "-200", "2.5.0", "12k"]) {
      expect(parseTypedNumber(bad), bad).toBeNaN();
    }
  });
});
