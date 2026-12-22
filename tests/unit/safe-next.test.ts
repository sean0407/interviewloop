import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/safe-next";

describe("safeNext", () => {
  it("接受站內路徑", () => {
    expect(safeNext("/app/jobs/1")).toBe("/app/jobs/1");
    expect(safeNext("/app?x=1")).toBe("/app?x=1");
  });
  it("擋掉外站與怪字元", () => {
    for (const v of ["//evil.example", "/\\evil.example", "https://evil.example", "evil", "/a\r\nb", undefined, 3]) expect(safeNext(v)).toBe("/app");
  });
});
