// The database schema is owned by the Consignment app (its Prisma migrations run on the
// shared database). This app keeps a byte-identical copy only so Prisma can generate a client.
//
//   npm run schema:sync    copy ../consignment/prisma/schema.prisma here
//   npm run schema:check   fail if the copy has drifted (run before build/deploy)
import fs from "node:fs";
import path from "node:path";

const source = path.resolve(process.env.CONSIGNMENT_SCHEMA || "../consignment/prisma/schema.prisma");
const target = path.resolve("prisma/schema.prisma");
const mode = process.argv[2] || "check";

if (!fs.existsSync(source)) {
  console.error(`Consignment schema not found at ${source} (set CONSIGNMENT_SCHEMA).`);
  process.exit(mode === "check" ? 0 : 1); // checkout without the sibling repo: nothing to compare
}
const want = fs.readFileSync(source, "utf8");
const have = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";

if (mode === "sync") {
  fs.writeFileSync(target, want);
  console.log(`Copied ${source} -> ${target}. Run: npx prisma generate`);
} else if (want !== have) {
  console.error("prisma/schema.prisma differs from the Consignment schema. Run: npm run schema:sync");
  process.exit(1);
} else {
  console.log("Schema matches Consignment.");
}
