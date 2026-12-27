import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  EntityProfileError,
  parseEntityProfile,
  readEntityProfile,
  type EntityProfile,
} from "../src/entityProfile.js";
import { serializeEntityProfile, writeEntityProfile } from "../src/entityProfileWrite.js";
import { maskEntityProfile } from "../src/entityProfileMask.js";
import { assignSafeProperty } from "../src/entityProfileSafe.js";
import { classifyUnsafePath } from "../src/safePath.js";

const tmpDirs: string[] = [];
const GOLDEN_PATH = fileURLToPath(new URL("./fixtures/entity-profile.golden.json", import.meta.url));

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
    expect(parsed.legalName).toBe("Bayou Books LLC");
    expect(parsed.ein).toBe("12-3456789");
    expect(parsed.entityType).toBe("llc_multi");
    expect(parsed.state).toBe("LA");
    expect(parsed.extras["metadata"]).toEqual({ engagementId: "E-100" });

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
    expect(() => parseEntityProfile(missing)).toThrow(/legalName is required/);
    expect(() => parseEntityProfile({ ...VALID, taxYear: "2026" })).toThrow(/taxYear/);
    expect(() => parseEntityProfile({ ...VALID, filingState: undefined, state: 12 })).toThrow(/state/);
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

  it("accepts omitted optional fields, ISO fiscal year ends, and rejects hostile keys", () => {
    const individual = parseEntityProfile({
      schema: "sovereign.entity-profile.v1",
      legalName: "Alex Taxpayer",
      entityType: "individual",
      fiscalYearEnd: "2026-12-31",
    });
    expect(individual.ein).toBeNull();
    expect(individual.state).toBeNull();
    expect(individual.taxYear).toBeNull();
    expect(individual.fiscalYearEnd).toBe("12-31");
    expect(individual.accountingMethod).toBe("accrual");
    expect(() => parseEntityProfile({ ...VALID, legalName: "x".repeat(201), entityName: undefined })).toThrow(/200 characters/);
    expect(() => parseEntityProfile({ ...VALID, entityType: "coop" })).toThrow(/coop/);
    expect(() => parseEntityProfile({ ...VALID, fiscalYearEnd: "December" })).toThrow(/fiscalYearEnd/);
    expect(() => parseEntityProfile({ ...VALID, extras: { constructor: "nope" } })).toThrow(/forbidden key/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      schema: "sovereign.entity-profile.v0",
      legalName: "Conflict LLC",
    })).toThrow(/aliases conflict|schemaVersion/);
    const noEin = { ...VALID } as Record<string, unknown>;
    delete noEin["ein"];
    expect(parseEntityProfile(noEin).ein).toBeNull();
    expect(parseEntityProfile(JSON.stringify(VALID)).legalName).toBe("Bayou Books LLC");
  });

  it("parses the canonical golden fixture, preserves unknown keys, and masks PII", async () => {
    const raw = JSON.parse(await fs.readFile(GOLDEN_PATH, "utf8")) as unknown;
    const parsed = parseEntityProfile(raw);
    expect(parsed.legalName).toBe("Synthetic Test Holdings LLC");
    expect(parsed.entityType).toBe("smllc");
    expect(parsed.ein).toBe("12-3456789");
    expect(parsed.address?.line1).toBe("100 Synthetic Way");
    expect(parsed.extras["payroll"]).toEqual({ payFrequency: "biweekly", accountNumber: "PR-10002000" });
    expect(parsed.extras["salesTax"]).toEqual({ filingFrequency: "monthly" });
    expect(parsed.extras["fixedAssets"]).toEqual({ depreciation: "macrs" });
    expect((parsed as { payroll?: unknown }).payroll).toEqual(parsed.extras["payroll"]);

    const masked = maskEntityProfile(parsed);
    const dumped = JSON.stringify(masked);
    expect(masked.einMasked).toBe("**-***6789");
    expect(masked.stateRegistrations[0]?.accountNumber).toBe("****7766");
    expect(masked.stateRegistrations[1]?.accountNumber).toBe("****3322");
    expect(dumped).toContain("**-***6789");
    expect(dumped).toContain("****7766");
    expect(dumped).toContain("****3322");
    expect(dumped).not.toContain("12-3456789");
    expect(dumped).not.toContain("LA-99887766");
    expect(dumped).not.toContain("LA-55443322");
    expect(dumped).not.toContain("PR-10002000");
  });

  it("normalizes aliases, nine-digit EINs, address strings, and registration maps", () => {
    const parsed = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Alias Holdings LLC",
      dba: "Alias Co",
      companyId: "C-1",
      clientId: "CL-9",
      tin: "123456789",
      entityType: "Single Member LLC",
      accountingBasis: "hybrid",
      fiscalYearStart: "2026-06-30",
      address: "12 Oak Street",
      stateTaxIds: { la: "LA-99887766" },
      phone: "555-0100",
      email: "books@example.test",
      naicsCode: "541211",
    });
    expect(parsed.dbaName).toBe("Alias Co");
    expect(parsed.companyId).toBe("C-1");
    expect(parsed.clientId).toBe("CL-9");
    expect(parsed.ein).toBe("12-3456789");
    expect(parsed.entityType).toBe("smllc");
    expect(parsed.accountingMethod).toBe("hybrid");
    expect(parsed.fiscalYearEnd).toBe("06-29");
    expect(parsed.address).toEqual({ line1: "12 Oak Street" });
    expect(parsed.stateRegistrations[0]?.accountNumber).toBe("LA-99887766");
    expect(parsed.extras["phone"]).toBe("555-0100");
    const masked = maskEntityProfile(parsed);
    expect(masked.stateRegistrations[0]?.accountNumber).toBe("****7766");
    expect(JSON.stringify(masked.extras["stateTaxIds"])).toContain("****7766");
  });

  it("fails closed on invalid shapes, alias conflicts, and oversized files", async () => {
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Conflict LLC",
      entityName: "Other LLC",
    })).toThrow(/aliases conflict/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      companyId: 12,
    })).toThrow(/companyId/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      dbaName: "x".repeat(201),
    })).toThrow(/200 characters/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      ein: 123456789,
    })).toThrow(/ein/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      entityType: 1,
    })).toThrow(/entityType/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      accountingMethod: 1,
    })).toThrow(/accountingMethod/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      fiscalYearEnd: 1231,
    })).toThrow(/fiscalYearEnd/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      address: 12,
    })).toThrow(/address/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      address: { line1: 1 },
    })).toThrow(/address.line1/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateRegistrations: "LA",
    })).toThrow(/stateRegistrations/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateRegistrations: [{ state: "LA" }],
    })).toThrow(/accountNumber/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      payrollAccountIds: { LA: 12 },
    })).toThrow(/registration/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      nested: { prototype: { polluted: true } },
    })).toThrow(/forbidden key/);

    const withIds = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Reg LLC",
      address: { street: "1 Main", zip: "70801", city: "Baton Rouge", state: "LA", line2: "Suite 2", country: "US" },
      stateRegistrations: [{ state: "la", accountType: "sales", registrationId: "LA-55443322", effectiveDate: "2026-01-01" }],
    });
    expect(withIds.address?.postalCode).toBe("70801");
    expect(withIds.stateRegistrations[0]?.accountNumber).toBe("LA-55443322");
    const payroll = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Pay LLC",
      payrollAccountIds: { LA: { accountNumber: "LA-99887766" } },
    });
    expect(payroll.stateRegistrations[0]?.accountType).toBe("payroll");

    const dir = await makeTempDir();
    const huge = path.join(dir, "huge.json");
    await fs.writeFile(huge, `${JSON.stringify({ schemaVersion: "sovereign.entity-profile.v1", legalName: "Huge LLC" })}${" ".repeat(70_000)}`);
    await expect(readEntityProfile(huge)).rejects.toThrow(/size cap/);
  });

  it("preserves matching aliases, clones arrays, and rejects deep or oversized shapes", () => {
    const matched = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Same LLC",
      entityName: "Same LLC",
      tags: ["alpha", { note: "keep" }],
    });
    expect(matched.legalName).toBe("Same LLC");
    expect(matched.extras["tags"]).toEqual(["alpha", { note: "keep" }]);

    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateRegistrations: ["LA"],
    })).toThrow(/must be an object/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateRegistrations: [{ accountNumber: "LA-1" }],
    })).toThrow(/state is required/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateRegistrations: Array.from({ length: 65 }, () => ({ state: "LA", accountNumber: "1" })),
    })).toThrow(/entry cap/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Bad Co",
      stateTaxIds: Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`S${String(i)}`, "ACCT-1000"])),
    })).toThrow(/entry cap/);

    let deep: Record<string, unknown> = { leaf: true };
    for (let i = 0; i < 34; i++) deep = { child: deep };
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Deep LLC",
      nest: deep,
    })).toThrow(/depth cap/);

    const masked = maskEntityProfile(parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Mask LLC",
      stateRegistrations: [{ state: "LA", accountType: "sales", accountNumber: "XX-11112222" }],
      stateTaxIds: ["LA-99887766", { accountNumber: "LA-55443322" }, 12],
    }));
    expect(JSON.stringify(masked.extras["stateTaxIds"])).toContain("****7766");
    expect(JSON.stringify(masked.extras["stateTaxIds"])).toContain("****3322");
    expect(() => assignSafeProperty({}, "__proto__", { polluted: true })).toThrow(/forbidden key/);
  });
});

describe("canonical sovereign.entity-profile.v1 compatibility", () => {
  it("1. round-trips the golden fixture and preserves unknown module blocks", async () => {
    const raw = JSON.parse(await fs.readFile(GOLDEN_PATH, "utf8")) as Record<string, unknown>;
    const parsed = parseEntityProfile(raw);
    expect(parsed.legalName).toBe("Synthetic Test Holdings LLC");
    expect(parsed.address?.line1).toBe("100 Synthetic Way");
    expect(parsed.address?.postalCode).toBe("70801");
    const dir = await makeTempDir();
    const filePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(filePath, JSON.stringify(raw, null, 2));
    const loaded = await readEntityProfile(filePath);
    const written = await writeEntityProfile(filePath, loaded);
    expect(written["schemaVersion"]).toBe("sovereign.entity-profile.v1");
    expect(written["entityType"]).toBe("smllc");
    expect(written["payroll"]).toEqual(raw["payroll"]);
    expect(written["salesTax"]).toEqual(raw["salesTax"]);
    expect(written["fixedAssets"]).toEqual(raw["fixedAssets"]);
    const reread = await readEntityProfile(filePath);
    expect(reread.extras["payroll"]).toEqual(raw["payroll"]);
  });

  it("2. accepts street/zip aliases and a plain string address", () => {
    const aliased = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Alias Address LLC",
      address: { street: "200 Oak", city: "Lafayette", state: "LA", zip: "70501" },
    });
    expect(aliased.address?.line1).toBe("200 Oak");
    expect(aliased.address?.postalCode).toBe("70501");
    const asString = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "String Address LLC",
      address: "300 Pine St, Lafayette LA",
    });
    expect(asString.address).toEqual({ line1: "300 Pine St, Lafayette LA" });
    expect(serializeEntityProfile(asString)["address"]).toBe("300 Pine St, Lafayette LA");
  });

  it("3. normalizes entityType aliases in memory and preserves disk spelling", async () => {
    const aliases: ReadonlyArray<readonly [string, string]> = [
      ["LLC", "smllc"],
      ["single-member llc", "smllc"],
      ["disregarded_entity", "smllc"],
      ["multi_member_llc", "llc_multi"],
      ["S-Corp", "s_corp"],
      ["c corporation", "c_corp"],
      ["sole proprietor", "sole_prop"],
      ["partnership", "partnership"],
      ["estate", "estate"],
    ];
    for (const [raw, canonical] of aliases) {
      const profile = parseEntityProfile({
        schemaVersion: "sovereign.entity-profile.v1",
        legalName: "Type LLC",
        entityType: raw,
      });
      expect(profile.entityType).toBe(canonical);
      expect(serializeEntityProfile(profile)["entityType"]).toBe(raw);
    }
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Type LLC",
      entityType: "benefit-corp",
    })).toThrow(/benefit-corp/);
    const dir = await makeTempDir();
    const filePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(filePath, JSON.stringify({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Disk LLC",
      entityType: "llc",
    }));
    const loaded = await readEntityProfile(filePath);
    expect(loaded.entityType).toBe("smllc");
    await writeEntityProfile(filePath, loaded);
    const onDisk = JSON.parse(await fs.readFile(filePath, "utf8")) as { entityType: string };
    expect(onDisk.entityType).toBe("llc");
    await writeEntityProfile(filePath, loaded, { entityType: "s_corp" });
    const edited = JSON.parse(await fs.readFile(filePath, "utf8")) as { entityType: string };
    expect(edited.entityType).toBe("s_corp");
  });

  it("4. preserves unknown additive keys and companyId/clientId on write", async () => {
    const parsed = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Keep LLC",
      companyId: "co-100",
      clientId: "cl-100",
      payroll: { frequency: "biweekly" },
      salesTax: { nexus: ["LA"] },
      fixedAssets: { book: "federal-tax" },
      workpapers: { binder: "2026" },
      suiteNote: "keep-me",
    });
    const doc = serializeEntityProfile(parsed);
    expect(doc["companyId"]).toBe("co-100");
    expect(doc["clientId"]).toBe("cl-100");
    expect(doc["payroll"]).toEqual({ frequency: "biweekly" });
    expect(doc["workpapers"]).toEqual({ binder: "2026" });
    expect(doc["suiteNote"]).toBe("keep-me");
    const dir = await makeTempDir();
    const filePath = path.join(dir, "entity-profile.json");
    await writeEntityProfile(filePath, parsed);
    const written = JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
    expect(written["suiteNote"]).toBe("keep-me");
  });

  it("5. fails closed on invalid EIN with masked error text only", () => {
    for (const ein of ["12-345", "07-123456", "AB-3456789", "12345678"]) {
      try {
        parseEntityProfile({
          schemaVersion: "sovereign.entity-profile.v1",
          legalName: "Mask LLC",
          ein,
        });
        throw new Error(`expected invalid ein ${ein}`);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        expect(message.includes(ein)).toBe(false);
        expect(message).toMatch(/ein/);
      }
    }
  });

  it("6. fails closed on missing legalName, null root, and wrong schemaVersion", () => {
    expect(() => parseEntityProfile({ schemaVersion: "sovereign.entity-profile.v1" })).toThrow(/legalName/);
    expect(() => parseEntityProfile(null)).toThrow(/JSON object/);
    expect(() => parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v2",
      legalName: "X",
    })).toThrow(/schemaVersion/);
    const aliased = parseEntityProfile({
      schema: "sovereign.entity-profile.v1",
      entityName: "Alias Co",
      dba: "Alias",
      tin: "812345678",
      filingState: "LA",
      fiscalYearStart: "01-01",
      accountingBasis: "cash",
    });
    expect(aliased.legalName).toBe("Alias Co");
    expect(aliased.dbaName).toBe("Alias");
    expect(aliased.ein).toBe("81-2345678");
    expect(aliased.state).toBe("LA");
    expect(aliased.fiscalYearEnd).toBe("12-31");
    expect(aliased.accountingMethod).toBe("cash");
    expect(aliased.extras["fiscalYearStart"]).toBe("01-01");
  });

  it("7. masks EIN and account numbers to last-4 across display helpers", () => {
    const parsed = parseEntityProfile({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Mask LLC",
      ein: "81-2345678",
      stateRegistrations: [{ state: "LA", accountType: "withholding", accountNumber: "LA-998877" }],
      tin: "81-2345678",
      stateTaxIds: { LA: "ST-445566" },
      payrollAccountIds: { LA: "PR-112233" },
    });
    const masked = maskEntityProfile(parsed);
    const encoded = JSON.stringify(masked);
    expect(encoded.includes("81-2345678")).toBe(false);
    expect(encoded.includes("LA-998877")).toBe(false);
    expect(encoded.includes("ST-445566")).toBe(false);
    expect(encoded.includes("PR-112233")).toBe(false);
    expect(encoded.includes("**-***5678")).toBe(true);
    expect(encoded.includes("****8877")).toBe(true);
    expect(encoded.includes("****5566")).toBe(true);
    expect(encoded.includes("****2233")).toBe(true);
  });

  it("refuses writer symlinks and keeps fiscalYearStart on disk", async () => {
    const dir = await makeTempDir();
    const filePath = path.join(dir, "entity-profile.json");
    await fs.writeFile(filePath, JSON.stringify({
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Fiscal LLC",
      fiscalYearStart: "07-01",
    }));
    const loaded = await readEntityProfile(filePath);
    expect(loaded.fiscalYearEnd).toBe("06-30");
    await writeEntityProfile(filePath, loaded);
    const written = JSON.parse(await fs.readFile(filePath, "utf8")) as Record<string, unknown>;
    expect(written["fiscalYearStart"]).toBe("07-01");
    const link = path.join(dir, "linked-write.json");
    await fs.symlink(filePath, link);
    await expect(writeEntityProfile(link, loaded)).rejects.toThrow(/symbolic link/);
  });

  it("serializes a constructed profile and refuses unsafe writer targets", async () => {
    const constructed: EntityProfile = {
      schemaVersion: "sovereign.entity-profile.v1",
      legalName: "Manual LLC",
      dbaName: "Manual",
      companyId: "co-9",
      clientId: "cl-9",
      ein: "12-3456789",
      entityType: "smllc",
      entityTypeRaw: "llc",
      taxYear: 2026,
      state: "LA",
      fiscalYearEnd: "12-31",
      accountingMethod: "cash",
      address: { line1: "1 Main", city: "Lafayette", state: "LA", postalCode: "70501" },
      stateRegistrations: [{ state: "LA", accountType: "withholding", accountNumber: "998877" }],
      extras: { payroll: { frequency: "weekly" } },
    };
    const doc = serializeEntityProfile(constructed, { legalName: "Edited LLC", dbaName: "Edited" });
    expect(doc["legalName"]).toBe("Edited LLC");
    expect(doc["entityType"]).toBe("llc");
    expect(doc["ein"]).toBe("12-3456789");
    expect(doc["payroll"]).toEqual({ frequency: "weekly" });
    const dir = await makeTempDir();
    await expect(writeEntityProfile(dir, constructed)).rejects.toThrow(/regular JSON file/);
    const huge: EntityProfile = {
      ...constructed,
      extras: { blob: "x".repeat(70_000) },
    };
    await expect(writeEntityProfile(path.join(dir, "huge.json"), huge)).rejects.toThrow(/size cap/);
    const created = path.join(dir, "new-profile.json");
    await writeEntityProfile(created, constructed, { entityType: "s_corp", ein: "98-7654321", companyId: "co-2", clientId: "cl-2" });
    const onDisk = JSON.parse(await fs.readFile(created, "utf8")) as Record<string, unknown>;
    expect(onDisk["entityType"]).toBe("s_corp");
    expect(onDisk["ein"]).toBe("98-7654321");
    await expect(writeEntityProfile(path.join(dir, "vault", "profile.json"), constructed)).rejects.toThrow(/vault|unsafe|Refusing/i);
    const blocker = path.join(dir, "not-a-dir");
    await fs.writeFile(blocker, "x");
    await expect(writeEntityProfile(path.join(blocker, "profile.json"), constructed)).rejects.toThrow(/Could not write/);
    await expect(writeEntityProfile(path.join(dir, "missing-parent", "profile.json"), constructed)).rejects.toThrow(/Could not write/);
  });
});
