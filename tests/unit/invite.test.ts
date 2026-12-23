import { describe, expect, it } from "vitest";
import { INVITE_MESSAGES, inviteProblem } from "@/core/invite";

const now = new Date("2026-12-23T00:00:00Z");
const row = { disabled: false, expires_at: null, uses: 0, max_uses: 1 };

describe("邀請碼被拒絕的原因", () => {
  it("分得出不存在、停用、過期、用完", () => {
    expect(inviteProblem(null, now)).toBe("unknown");
    expect(inviteProblem({ ...row, disabled: true }, now)).toBe("disabled");
    expect(inviteProblem({ ...row, expires_at: "2026-12-22T00:00:00Z" }, now)).toBe("expired");
    expect(inviteProblem({ ...row, uses: 1 }, now)).toBe("used_up");
  });
  it("每種原因都說得出下一步，而且彼此不同", () => {
    const all = Object.values(INVITE_MESSAGES);
    expect(new Set(all).size).toBe(all.length);
    for (const m of all) expect(m).toMatch(/請|重新/);
  });
});
