import { buildApp } from "./app.ts";
import { loadEnv } from "./env.ts";
import { prisma } from "./lib/prisma.ts";

const app = await buildApp();
await app.ready();

export default app;

if (!process.env.VERCEL) {
  const env = loadEnv();

  try {
    await app.listen({ port: env.PORT, host: "0.0.0.0" });
  } catch (error) {
    app.log.error(error);
    await prisma.$disconnect();
    process.exit(1);
  }

  let closing = false;
  async function shutdown(): Promise<void> {
    if (closing) return;
    closing = true;
    await app.close();
    await prisma.$disconnect();
  }

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}
