import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as typeof globalThis & { prisma?: PrismaClient };

function createPrisma(): PrismaClient {
  const url = process.env.DATABASE_URL;
  if (!process.env.VERCEL || !url) return new PrismaClient();

  const params = new URLSearchParams();
  if (url.includes("-pooler.") && !url.includes("pgbouncer=")) params.set("pgbouncer", "true");
  if (!url.includes("connection_limit=")) params.set("connection_limit", "1");
  const extra = params.toString();
  if (!extra) return new PrismaClient();

  const limited = `${url}${url.includes("?") ? "&" : "?"}${extra}`;
  return new PrismaClient({ datasources: { db: { url: limited } } });
}

export const prisma = globalForPrisma.prisma ?? createPrisma();

globalForPrisma.prisma = prisma;
