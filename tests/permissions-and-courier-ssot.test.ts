/**
 * Access and courier rules shared with the Consignment app. Pure tests, no database.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  can,
  canUseLogisticsDesk,
  channelsWith,
  orderUpdateBlockReason,
  visibleChannelCondition,
} from "../src/lib/permissions";
import { getChannelAliases } from "../src/lib/channel-aliases";
import { resolveJwtSecret } from "../src/lib/jwt-secret";
import { toSessionUser } from "../src/lib/auth";

const dispatcher = {
  globalPermissions: [],
  permissions: [
    { channel: "SWIGGY", actions: ["order.view", "logistics.desk", "courier.book", "delivery.mark"] },
    { channel: "blinkit", actions: ["order.view", "logistics.desk"] },
    { channel: "AMAZON_VC", actions: ["order.view", "print.documents"] },
  ],
};

describe("Permissions come from Consignment grants", () => {
  it("logistics.desk per platform, with order.view required", () => {
    assert.deepEqual(channelsWith(dispatcher, "logistics.desk").sort(), ["BLINKIT_STO", "SWIGGY"]);
    assert.ok(can(dispatcher, "BLINKIT_STO", "logistics.desk"), "legacy channel code matches");
    assert.ok(!can(dispatcher, "AMAZON_VC", "logistics.desk"));
    assert.ok(canUseLogisticsDesk(dispatcher));
  });

  it("session carries grants and no role", () => {
    const s = toSessionUser({ id: "u", username: "iqbal", name: "Iqbal", department: null, ...dispatcher });
    assert.equal((s as any).role, undefined);
    assert.equal(s.isAdministrator, false);
    assert.equal(s.isLogisticsAuthorized, true);
    const nobody = toSessionUser({ id: "x", username: "iqbal", name: "Iqbal", department: "Logistics", globalPermissions: [], permissions: [] });
    assert.equal(nobody.isLogisticsAuthorized, false, "the name 'iqbal' alone grants nothing");
  });

  it("order list is limited to granted platforms", () => {
    const all = visibleChannelCondition(dispatcher, null, getChannelAliases)!;
    assert.ok(all.in.includes("SWIGGY") && all.in.includes("BLINKIT_STO"));
    assert.ok(!all.in.includes("AMAZON_VC"));
    assert.equal(visibleChannelCondition(dispatcher, "AMAZON_VC", getChannelAliases), null);
    assert.equal(visibleChannelCondition({ permissions: [] }, null), null);
  });

  it("booking fields need courier.book, Delivered needs delivery.mark", () => {
    assert.equal(orderUpdateBlockReason(dispatcher, "SWIGGY", ["courierPartner"], "Delivered"), null);
    assert.equal(orderUpdateBlockReason(dispatcher, "BLINKIT_STO", ["comment"], null), null);
    assert.match(orderUpdateBlockReason(dispatcher, "BLINKIT_STO", ["trackingId"], null)!, /Book couriers/);
    assert.match(orderUpdateBlockReason(dispatcher, "BLINKIT_STO", ["status"], "Delivered")!, /Mark delivered/);
    assert.match(orderUpdateBlockReason(dispatcher, "AMAZON_VC", ["comment"], null)!, /Logistics desk/);
  });
});

describe("Session secret", () => {
  it("refuses missing or published secrets in production", () => {
    assert.throws(() => resolveJwtSecret({ NODE_ENV: "production" }));
    assert.throws(() =>
      resolveJwtSecret({ NODE_ENV: "production", AUTH_SECRET: "consignment_super_secret_jwt_key_2026_production_safe_token" })
    );
    const good = "x".repeat(40);
    assert.equal(resolveJwtSecret({ NODE_ENV: "production", JWT_SECRET: good, AUTH_SECRET: "other" }), good, "JWT_SECRET wins, as in Consignment");
  });
});

describe("Single source of truth with Consignment", () => {
  const root = path.join(__dirname, "..");
  it("no courier list is seeded or hardcoded here", () => {
    const seed = fs.readFileSync(path.join(root, "prisma/seed.ts"), "utf8");
    assert.ok(!/courierPreset\.(create|upsert|createMany)/.test(seed));
  });
  it("startup never pushes this app's schema copy to the shared database", () => {
    const entry = fs.readFileSync(path.join(root, "docker-entrypoint.sh"), "utf8");
    assert.ok(!/^[^#]*prisma db push/m.test(entry));
  });
  it("schema copy matches Consignment when the sibling repo is present", () => {
    const source = path.join(root, "../consignment/prisma/schema.prisma");
    if (!fs.existsSync(source)) return;
    assert.equal(fs.readFileSync(path.join(root, "prisma/schema.prisma"), "utf8"), fs.readFileSync(source, "utf8"));
  });
  it("login has no hardcoded fallback passwords", () => {
    const login = fs.readFileSync(path.join(root, "src/app/api/auth/login/route.ts"), "utf8");
    assert.ok(!/admin123|passkey/.test(login));
  });
});
