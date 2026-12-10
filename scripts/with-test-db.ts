// Runs a command against a disposable local Postgres so tests can never touch the real database.
// Usage: tsx scripts/with-test-db.ts <command...>
// Set TEST_DATABASE_URL to use an existing local server instead (for example in CI).
// Set TEST_DB_PORT if the default port is taken or reserved; Windows with Hyper-V or WSL often reserves ranges around 54329.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";

const PORT = Number(process.env.TEST_DB_PORT) || 54329;
const DB_NAME = "notify_test";

function portInUse(port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

function assertLocal(url: string) {
  const host = new URL(url).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error("Refusing to run tests against a non-local database");
}

/** The library stops the server with SIGINT, which on Windows kills only the parent and leaves the data files locked. */
function stopPostgres(dataDir: string) {
  const platform = process.platform === "win32" ? "windows" : process.platform;
  const pgCtl = path.join(process.cwd(), "node_modules", "@embedded-postgres", `${platform}-${process.arch}`, "native", "bin", "pg_ctl");
  spawnSync(pgCtl, ["stop", "-D", dataDir, "-m", "fast", "-w", "-t", "120"], { stdio: "ignore" });
}

async function main() {
  const command = process.argv.slice(2);
  if (command.length === 0) throw new Error("No command given");

  let pg: EmbeddedPostgres | undefined;
  let dataDir: string | undefined;
  let url = process.env.TEST_DATABASE_URL;

  if (!url) {
    // The previous run's server can take a while to exit on a busy machine.
    for (let waited = 0; await portInUse(PORT); waited++) {
      if (waited === 120) throw new Error(`Port ${PORT} is busy; stop the other test database first`);
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    dataDir = mkdtempSync(path.join(os.tmpdir(), "notify-os-testdb-"));
    const password = randomBytes(16).toString("hex");
    pg = new EmbeddedPostgres({ databaseDir: dataDir, user: "postgres", password, port: PORT, persistent: false, onLog: () => {}, onError: () => {} });
    await pg.initialise();
    await pg.start();
    await pg.createDatabase(DB_NAME);
    url = `postgresql://postgres:${password}@localhost:${PORT}/${DB_NAME}`;
  }
  assertLocal(url);

  // Real environment variables take precedence over .env for Next.js, Prisma and every child process.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: url,
    DIRECT_URL: url,
    AUTH_SECRET: randomBytes(32).toString("base64"),
    AUTH_URL: "http://localhost:3100",
    ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    // Only set by someone who has a throwaway Redis. The queue tests are skipped otherwise, and say so.
    REDIS_URL: "",
    TEST_REDIS_URL: process.env.TEST_REDIS_URL ?? "",
    GOOGLE_CLIENT_ID: "",
    GOOGLE_CLIENT_SECRET: "",
    OPENAI_API_KEY: "",
    PAYSTACK_SECRET_KEY: "",
    MPESA_CONSUMER_KEY: "",
    MPESA_CONSUMER_SECRET: "",
    // Tests must never send real email or write to a real bucket.
    SMTP_HOST: "",
    SMTP_USER: "",
    SMTP_PASSWORD: "",
    EMAIL_FROM: "",
    STORAGE_ENDPOINT: "",
    STORAGE_BUCKET: "",
    STORAGE_ACCESS_KEY_ID: "",
    STORAGE_SECRET_ACCESS_KEY: "",
    NOTIFY_TEST_DB: "1",
  };

  let code = 1;
  try {
    const migrate = spawnSync("npx prisma migrate deploy", { env, shell: true, stdio: ["ignore", "ignore", "inherit"] });
    if (migrate.status !== 0) throw new Error("Migrations failed on the test database");
    code = await new Promise<number>((resolve) => {
      const child = spawn(command.join(" "), { env, shell: true, stdio: "inherit" });
      child.on("exit", (status) => resolve(status ?? 1));
    });
  } finally {
    if (dataDir) stopPostgres(dataDir);
    // Windows can hold the data files briefly after Postgres stops. A leftover temp folder must not change the result.
    if (dataDir) {
      try { rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 }); }
      catch { console.warn(`Could not remove temporary test database folder: ${dataDir}`); }
    }
  }
  process.exit(code);
}

main().catch((error) => { console.error(error instanceof Error ? error.message : error); process.exit(1); });
