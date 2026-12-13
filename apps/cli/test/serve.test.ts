import { describe, expect, it } from "vitest";
import { DEFAULT_HEAP_MB, heapCapMb, withHeapCap } from "../src/commands/serve.js";

describe("jobflow serve heap cap", () => {
  it("defaults per mode, takes the flag over JOBFLOW_MAX_HEAP_MB, and 0 turns it off", () => {
    expect(heapCapMb(undefined, {}, "start")).toBe(DEFAULT_HEAP_MB.start);
    expect(heapCapMb(undefined, {}, "dev")).toBe(DEFAULT_HEAP_MB.dev);
    expect(heapCapMb(undefined, { JOBFLOW_MAX_HEAP_MB: "1536" }, "start")).toBe(1536);
    expect(heapCapMb("1024", { JOBFLOW_MAX_HEAP_MB: "1536" }, "start")).toBe(1024);
    expect(heapCapMb("0", {}, "start")).toBeNull();
    expect(() => heapCapMb("lots", {}, "start")).toThrow(/whole number of MB/);
    expect(() => heapCapMb("-1", {}, "start")).toThrow(/whole number of MB/);
  });

  it("leaves a cap already in NODE_OPTIONS alone unless one is asked for", () => {
    expect(heapCapMb(undefined, { NODE_OPTIONS: "--max-old-space-size=8192" }, "start")).toBeNull();
    expect(withHeapCap("--max-old-space-size=8192 --trace-warnings", heapCapMb("1024", {}, "start"))).toBe("--trace-warnings --max-old-space-size=1024");
    expect(withHeapCap(undefined, 2048)).toBe("--max-old-space-size=2048");
    expect(withHeapCap("--enable-source-maps", null)).toBe("--enable-source-maps");
  });
});
