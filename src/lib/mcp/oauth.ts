import { createHash, randomBytes } from "node:crypto";
import { and, desc, eq, gt, isNull, lt, lte, notExists, or } from "drizzle-orm";
import { db } from "@/db";
import { mcpCodes, mcpConnections, mcpTokens } from "@/db/schema";
import { findClient, judgeRefresh, verifyPkce } from "./oauth-rules";

/**
 * Codes, tokens and connections: the stored half of connecting Claude.
 *
 * The same shape as the planner's own sessions (`auth/session.ts`), for
 * the same reasons. Every credential is 256 random bits, only its hash is
 * stored, and every check is a row lookup, so "Disconnect" on the access
 * page takes effect on Claude's next request.
 */

const CODE_TTL_MS = 60 * 1000;
const ACCESS_TTL_MS = 60 * 60 * 1000;
/** From the last refresh, so a connection in use never lapses. */
const REFRESH_TTL_MS = 90 * 24 * 60 * 60 * 1000;
/** `last_used_at` is for a person to read; no need to write every call. */
const LAST_USED_RESOLUTION_MS = 5 * 60 * 1000;

function newSecret(): string {
  return randomBytes(32).toString("base64url");
}

function hash(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("base64url");
}

const fromNow = (ms: number) => new Date(Date.now() + ms);

export type TokenPair = {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
};

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

async function issuePair(tx: Tx, connectionId: number): Promise<TokenPair> {
  const accessToken = newSecret();
  const refreshToken = newSecret();
  await tx.insert(mcpTokens).values([
    {
      tokenHash: hash(accessToken),
      connectionId,
      kind: "access",
      expiresAt: fromNow(ACCESS_TTL_MS),
    },
    {
      tokenHash: hash(refreshToken),
      connectionId,
      kind: "refresh",
      expiresAt: fromNow(REFRESH_TTL_MS),
    },
  ]);
  return { accessToken, refreshToken, expiresInSeconds: ACCESS_TTL_MS / 1000 };
}

/** Called once one of you has pressed Connect. */
export async function issueCode(input: {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  await db.delete(mcpCodes).where(lte(mcpCodes.expiresAt, new Date()));
  const code = newSecret();
  await db
    .insert(mcpCodes)
    .values({ ...input, codeHash: hash(code), expiresAt: fromNow(CODE_TTL_MS) });
  return code;
}

/** Swap a code for tokens. Deleting it first is what makes it single use. */
export async function redeemCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  verifier: string;
}): Promise<TokenPair | null> {
  const [row] = await db
    .delete(mcpCodes)
    .where(eq(mcpCodes.codeHash, hash(input.code)))
    .returning();
  if (
    row === undefined ||
    row.expiresAt.getTime() <= Date.now() ||
    row.clientId !== input.clientId ||
    row.redirectUri !== input.redirectUri ||
    !verifyPkce(input.verifier, row.codeChallenge)
  ) {
    return null;
  }
  return db.transaction(async (tx) => {
    const [connection] = await tx
      .insert(mcpConnections)
      .values({ clientId: row.clientId })
      .returning({ id: mcpConnections.id });
    return issuePair(tx, connection.id);
  });
}

/**
 * Swap a refresh token for a new pair. One replayed after the grace
 * period takes the whole connection with it: either Claude or a thief is
 * holding the other copy, and there is no telling which.
 */
export async function refresh(
  refreshToken: string,
  clientId: string,
): Promise<TokenPair | null> {
  await sweep();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        tokenHash: mcpTokens.tokenHash,
        connectionId: mcpTokens.connectionId,
        expiresAt: mcpTokens.expiresAt,
        usedAt: mcpTokens.usedAt,
        clientId: mcpConnections.clientId,
      })
      .from(mcpTokens)
      .innerJoin(mcpConnections, eq(mcpTokens.connectionId, mcpConnections.id))
      .where(
        and(eq(mcpTokens.tokenHash, hash(refreshToken)), eq(mcpTokens.kind, "refresh")),
      )
      .for("update");
    if (row === undefined || row.clientId !== clientId) return null;

    const verdict = judgeRefresh(row, new Date());
    if (verdict === "replayed") {
      await tx.delete(mcpConnections).where(eq(mcpConnections.id, row.connectionId));
    }
    if (verdict !== "ok") return null;

    if (row.usedAt === null) {
      await tx
        .update(mcpTokens)
        .set({ usedAt: new Date() })
        .where(eq(mcpTokens.tokenHash, row.tokenHash));
    }
    return issuePair(tx, row.connectionId);
  });
}

/** Expired tokens, then connections with none left to come back on. */
async function sweep(): Promise<void> {
  await db.delete(mcpTokens).where(lte(mcpTokens.expiresAt, new Date()));
  await db.delete(mcpConnections).where(
    notExists(
      db
        .select({ hash: mcpTokens.tokenHash })
        .from(mcpTokens)
        .where(eq(mcpTokens.connectionId, mcpConnections.id)),
    ),
  );
}

export type Access = { connectionId: number; clientId: string; expiresAt: Date };

/** The lock on `/api/mcp`. */
export async function findAccess(
  authorization: string | null,
): Promise<Access | null> {
  const token = /^Bearer +([A-Za-z0-9_-]+)$/i.exec(authorization?.trim() ?? "")?.[1];
  if (token === undefined) return null;

  const [row] = await db
    .select({
      connectionId: mcpConnections.id,
      clientId: mcpConnections.clientId,
      expiresAt: mcpTokens.expiresAt,
    })
    .from(mcpTokens)
    .innerJoin(mcpConnections, eq(mcpTokens.connectionId, mcpConnections.id))
    .where(
      and(
        eq(mcpTokens.tokenHash, hash(token)),
        eq(mcpTokens.kind, "access"),
        gt(mcpTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (row === undefined) return null;

  await db
    .update(mcpConnections)
    .set({ lastUsedAt: new Date() })
    .where(
      and(
        eq(mcpConnections.id, row.connectionId),
        or(
          isNull(mcpConnections.lastUsedAt),
          lt(mcpConnections.lastUsedAt, fromNow(-LAST_USED_RESOLUTION_MS)),
        ),
      ),
    );
  return row;
}

export type Connection = {
  id: number;
  name: string;
  createdAt: Date;
  lastUsedAt: Date | null;
};

/** For the access page. */
export async function listConnections(): Promise<Connection[]> {
  await sweep();
  const rows = await db
    .select()
    .from(mcpConnections)
    .orderBy(desc(mcpConnections.createdAt));
  return rows.map(({ clientId, ...row }) => ({
    ...row,
    name: findClient(clientId)?.name ?? clientId,
  }));
}

export async function disconnect(id: number): Promise<void> {
  await db.delete(mcpConnections).where(eq(mcpConnections.id, id));
}

/** Goes with "sign out everywhere", codes in flight included. */
export async function disconnectAll(): Promise<void> {
  await db.delete(mcpCodes);
  await db.delete(mcpConnections);
}
