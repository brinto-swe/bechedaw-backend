import { fromNodeHeaders } from "better-auth/node";
import { createLocalJWKSet, jwtVerify } from "jose";
import type { RequestHandler } from "express";
import { ObjectId, type Db } from "mongodb";
import { jwtAlgorithm, jwtAudience, type createAuth } from "../modules/auth/auth.js";
import { isBanned, roleSchema, userCollection, type Role } from "../modules/auth/roles.js";

type AuthenticatedUser = { id: string; role: Role | undefined; accountIntent?: string };

export function requireSession(auth: ReturnType<typeof createAuth>, db: Db, strictJwtRequired = true): RequestHandler {
  return async (req, res, next) => {
    res.set("Cache-Control", "private, no-store");
    const authorization = req.get("authorization");
    const token = authorization?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
    // Compatibility applies only when the entire header is absent.
    if (!req.headers.cookie || (!token && (strictJwtRequired || authorization !== undefined))) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }
    const headers = fromNodeHeaders(req.headers);
    headers.delete("authorization");
    const session = await auth.api.getSession({
      headers,
      query: { disableCookieCache: true, disableRefresh: true },
    });
    if (!session || !ObjectId.isValid(session.user.id) || session.session.userId !== session.user.id) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    if (token) {
      const keys = createLocalJWKSet(await auth.api.getJwks());
      const verified = await jwtVerify(token, keys, {
        algorithms: [jwtAlgorithm],
        issuer: auth.options.baseURL,
        audience: jwtAudience,
        subject: session.user.id,
        requiredClaims: ["exp", "sub", "sid"],
      }).catch(() => null);
      if (!verified || verified.payload.sid !== session.session.id) {
        res.status(401).json({ message: "Authentication required" });
        return;
      }
    }

    const user = await db.collection(userCollection).findOne(
      { _id: new ObjectId(session.user.id) },
      { projection: { role: 1, accountIntent: 1, status: 1 } },
    );
    if (!user || isBanned(user.status)) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }
    const role = roleSchema.safeParse(user.role);
    res.locals.user = {
      id: session.user.id,
      role: role.data,
      accountIntent: user.accountIntent,
    } satisfies AuthenticatedUser;
    next();
  };
}

export function requireRole(...allowed: Role[]): RequestHandler {
  return (_req, res, next) => {
    const user: AuthenticatedUser | undefined = res.locals.user;
    if (!user) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }
    if (!user.role || !allowed.includes(user.role)) {
      res.status(403).json({ message: "Access denied" });
      return;
    }
    next();
  };
}
