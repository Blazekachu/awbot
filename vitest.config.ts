import { join } from "node:path";
import { tmpdir } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    globals: false,
    env: {
      NODE_ENV: "test",
      WALLET_MASTER_KEY: "test-vault-master-key-material-1234",
      DATABASE_PATH: ":memory:",
      VAULT_DIRECTORY: join(
        tmpdir(),
        `agent-wallet-bot-vitest-vault-${process.pid}`,
      ),
    },
  },
});
