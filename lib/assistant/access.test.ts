import { describe, expect, it } from "vitest";
import { assistantAccess } from "./access";

describe("assistantAccess", () => {
  const env = { ASSISTANT_ALLOWED_EMAILS: " Nicole@Example.com , demo@example.com " };

  it("allows listed emails, ignoring case and spaces", () => {
    expect(assistantAccess("nicole@example.com", env)).toBe("ok");
    expect(assistantAccess("DEMO@example.com", env)).toBe("ok");
  });

  it("refuses everyone else, including near matches", () => {
    expect(assistantAccess("stranger@example.com", env)).toBe("not_allowed");
    expect(assistantAccess("xdemo@example.com", env)).toBe("not_allowed");
    expect(assistantAccess("demo@example.com.evil.test", env)).toBe("not_allowed");
  });

  it("allows nobody when the allowlist is missing or empty", () => {
    expect(assistantAccess("demo@example.com", {})).toBe("not_allowed");
    expect(assistantAccess("demo@example.com", { ASSISTANT_ALLOWED_EMAILS: " , " })).toBe("not_allowed");
  });

  it("is switched off by ASSISTANT_ENABLED=false, whatever the allowlist says", () => {
    expect(assistantAccess("demo@example.com", { ...env, ASSISTANT_ENABLED: "false" })).toBe("disabled");
    expect(assistantAccess("demo@example.com", { ...env, ASSISTANT_ENABLED: " FALSE " })).toBe("disabled");
    expect(assistantAccess("demo@example.com", { ...env, ASSISTANT_ENABLED: "true" })).toBe("ok");
  });
});
