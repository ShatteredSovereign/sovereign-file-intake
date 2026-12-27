import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EntityProfileError,
  parseEntityProfile,
  readEntityProfile,
} from "../src/entityProfile.js";
import { classifyUnsafePath } from "../src/safePath.js";

const tmpDirs: string[] = [];

const VALID = {
  schemaVersion: "sovereign.entity-profile.v1",
  entityName: "Bayou Books LLC",
  ein: "12-3456789",
  entityType: "llc-partnership",
  taxYear: 2026,
  filingState: "LA",
  fiscalYearEnd: "12-31",
  accountingMethod: "cash",
  metadata: { engagementId: "E-100" },
};

async function makeTempDir(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "sfi-profile-"));
  tmpDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tmpDirs.length > 0) {
    const d = tmpDirs.pop();
    if (d) await fs.rm(d, { recursive: true, force: true });
  }
});

describe("entity-profile v1 reader", () => {
  it("parses a valid v1 profile and reads it from disk", async () => {
    const parsed = parseEntityProfile(VALID);
    expect(parsed.entityName).toBe("Bayou Books LLC");
    expect(parsed.ein).toBe("12-3456789");
    expect(parsed.filingState).toBe("LA");
    expect(parsed.metadata["engagementId"]).toBe("E-100");

    const dir = await makeTempDir();
    const filePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(filePath, JSON.stringify(VALID));
    const loaded = await readEntityProfile(filePath);
    expect(loaded.taxYear).toBe(2026);
    expect(loaded.accountingMethod).toBe("cash");
  });

  it("rejects missing required fields, wrong schemaVersion, and invalid JSON", () => {
    expect(() => parseEntityProfile("{")).toThrow(EntityProfileError);
    expect(() => parseEntityProfile("{")).toThrow(/not valid JSON/);
    expect(() => parseEntityProfile({ ...VALID, schemaVersion: "sovereign.entity-profile.v0" })).toThrow(/schemaVersion/);
    const missing = { ...VALID } as Record<string, unknown>;
    delete missing["entityName"];
    expect(() => parseEntityProfile(missing)).toThrow(/entityName is required/);
    expect(() => parseEntityProfile({ ...VALID, taxYear: "2026" })).toThrow(/taxYear/);
    expect(() => parseEntityProfile({ ...VALID, filingState: "ZZ" })).toThrow(/filingState/);
    expect(() => parseEntityProfile({ ...VALID, accountingMethod: "magic" })).toThrow(/accountingMethod/);
    expect(() => parseEntityProfile({ ...VALID, ein: "bad" })).toThrow(/ein/);
    expect(() => parseEntityProfile([])).toThrow(/JSON object/);
  });

  it("refuses path traversal, vault paths, and symlink escapes", async () => {
    expect(classifyUnsafePath("../entity-profile.json")).toBe("traversal");
    expect(classifyUnsafePath("/tmp/vault/entity-profile.json")).toBe("vault");
    expect(classifyUnsafePath("C:\\clients\\.vault\\entity-profile.json")).toBe("vault");
    expect(classifyUnsafePath("%2e%2e/entity-profile.json")).toBe("traversal");
    expect(classifyUnsafePath("")).toBe("traversal");
    await expect(readEntityProfile("../entity-profile.json")).rejects.toThrow(/traversal/);
    await expect(readEntityProfile("/tmp/secrets/entity-profile.json")).rejects.toThrow(/vault or secret/);

    const dir = await makeTempDir();
    const target = path.join(dir, "entity-profile.json");
    await fs.writeFile(target, JSON.stringify(VALID));
    const link = path.join(dir, "linked-profile.json");
    await fs.symlink(target, link);
    await expect(readEntityProfile(link)).rejects.toThrow(/symbolic link/);
    const secretDir = path.join(dir, "secrets");
    await fs.mkdir(secretDir);
    await fs.writeFile(path.join(secretDir, "entity-profile.json"), JSON.stringify(VALID));
    const escapedDir = path.join(dir, "engagement");
    await fs.symlink(secretDir, escapedDir, process.platform === "win32" ? "junction" : "dir");
    await expect(readEntityProfile(path.join(escapedDir, "entity-profile.json"))).rejects.toThrow(/vault or secret/);
    await expect(readEntityProfile(path.join(dir, "missing.json"))).rejects.toThrow(/Could not read/);
    await expect(readEntityProfile(dir)).rejects.toThrow(/regular JSON file/);
  });

  it("accepts individuals without EIN, ISO fiscal year ends, and rejects hostile metadata", () => {
    const individual = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      entityName: "Alex Taxpayer",
      entityType: "individual",
      taxYear: 2026,
      filingState: "la",
      fiscalYearEnd: "2026-12-31",
      accountingMethod: "accrual",
    });
    expect(individual.ein).toBeNull();
    expect(individual.filingState).toBe("LA");
    expect(() => parseEntityProfile({ ...VALID, entityName: "x".repeat(201) })).toThrow(/200 characters/);
    expect(() => parseEntityProfile({ ...VALID, entityType: "coop" })).toThrow(/entityType/);
    expect(() => parseEntityProfile({ ...VALID, fiscalYearEnd: "December" })).toThrow(/fiscalYearEnd/);
    expect(() => parseEntityProfile({ ...VALID, metadata: [] })).toThrow(/metadata must be an object/);
    expect(() => parseEntityProfile({ ...VALID, metadata: { nested: { a: 1 } } })).toThrow(/must be a scalar/);
    expect(() => parseEntityProfile({ ...VALID, metadata: { constructor: "nope" } })).toThrow(/forbidden key/);
    const noEin = { ...VALID } as Record<string, unknown>;
    delete noEin["ein"];
    expect(() => parseEntityProfile(noEin)).toThrow(/ein is required/);
    expect(parseEntityProfile(JSON.stringify(VALID)).entityName).toBe("Bayou Books LLC");
  });
});
