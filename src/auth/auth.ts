import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getDb, mapUserRow, type UserRow } from "../db/database.js";
import { getDefaultCoordsForCity, normalizeCity } from "../shared/geo.js";
import { normalizeAllergens, normalizeDiet } from "../shared/guardrails.js";
import { AppError, type DietType, type User } from "../shared/types.js";

const JWT_SECRET = process.env.JWT_SECRET || "twiggy-genie-dev-secret-change-in-prod";
const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, "hex");
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function base64UrlDecode(input: string): string {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  return Buffer.from(padded, "base64").toString("utf8");
}

interface TokenPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
  eval?: boolean;
}

export function signToken(user: Pick<User, "id" | "email" | "is_eval">): string {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload: TokenPayload = {
    sub: user.id,
    email: user.email,
    iat: now,
    exp: now + TOKEN_TTL_SECONDS,
    eval: user.is_eval || undefined,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(
    crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest(),
  );
  return `${header}.${body}.${sig}`;
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = base64UrlEncode(
      crypto.createHmac("sha256", JWT_SECRET).update(`${header}.${body}`).digest(),
    );
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(base64UrlDecode(body)) as TokenPayload;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function getUserById(userId: string): User | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as UserRow | undefined;
  return row ? mapUserRow(row) : null;
}

export function resolveUserFromAuthHeader(authHeader?: string): User | null {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1].trim();
  const payload = verifyToken(token);
  if (!payload?.sub) return null;
  return getUserById(payload.sub);
}

export function createUserAccount(input: {
  email: string;
  password: string;
  name: string;
  city?: string;
  address?: string;
  lat?: number;
  lng?: number;
  diet?: string;
  allergens?: string[];
  default_budget?: number;
  is_eval?: boolean;
}): { user: User; token: string } {
  const db = getDb();
  const email = input.email.trim().toLowerCase();
  const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email) as { id: string } | undefined;
  if (existing) {
    throw new AppError(409, "EMAIL_EXISTS", "An account with this email already exists.");
  }

  const city = normalizeCity(input.city ?? "Bengaluru");
  const cityDefaults = getDefaultCoordsForCity(city);
  const id = `usr_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
  const diet: DietType = normalizeDiet(input.diet);
  const allergens = normalizeAllergens(input.allergens);
  const defaultBudget = Math.max(50, Math.min(Number(input.default_budget ?? 500) || 500, 100000));
  const now = new Date().toISOString();

  db.prepare(`
    INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    email,
    hashPassword(input.password),
    input.name.trim() || "Twiggy User",
    input.address?.trim() || cityDefaults.defaultAddress,
    city,
    typeof input.lat === "number" ? input.lat : cityDefaults.lat,
    typeof input.lng === "number" ? input.lng : cityDefaults.lng,
    diet,
    JSON.stringify(allergens),
    defaultBudget,
    input.is_eval ? 1 : 0,
    now,
  );

  const user = getUserById(id)!;
  return { user, token: signToken(user) };
}

export function loginUser(email: string, password: string): { user: User; token: string } {
  const db = getDb();
  const row = db
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email.trim().toLowerCase()) as UserRow | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }
  const user = mapUserRow(row);
  return { user, token: signToken(user) };
}

export function updateUserProfile(
  userId: string,
  updates: Partial<{
    name: string;
    address: string;
    city: string;
    lat: number;
    lng: number;
    diet: string;
    allergens: string[];
    default_budget: number;
  }>,
): User {
  const db = getDb();
  const current = getUserById(userId);
  if (!current) {
    throw new AppError(404, "NOT_FOUND", "User not found.");
  }

  const nextCity = updates.city ? normalizeCity(updates.city) : current.city;
  const cityChanged = updates.city && nextCity !== current.city;
  const cityDefaults = getDefaultCoordsForCity(nextCity);

  const nextName = updates.name?.trim() || current.name;
  const nextAddress = updates.address?.trim() || (cityChanged ? cityDefaults.defaultAddress : current.address);
  const nextLat = typeof updates.lat === "number" ? updates.lat : cityChanged ? cityDefaults.lat : current.lat;
  const nextLng = typeof updates.lng === "number" ? updates.lng : cityChanged ? cityDefaults.lng : current.lng;
  const nextDiet = updates.diet ? normalizeDiet(updates.diet) : current.diet;
  const nextAllergens = updates.allergens !== undefined ? normalizeAllergens(updates.allergens) : current.allergens;
  const nextBudget =
    updates.default_budget !== undefined
      ? Math.max(50, Math.min(Number(updates.default_budget) || 500, 100000))
      : current.default_budget;

  db.prepare(`
    UPDATE users
    SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ?
    WHERE id = ?
  `).run(nextName, nextAddress, nextCity, nextLat, nextLng, nextDiet, JSON.stringify(nextAllergens), nextBudget, userId);

  return getUserById(userId)!;
}

/**
 * Required contract: POST /api/eval/token
 * Creates a fresh isolated user with the given profile and returns a Bearer token usable on /mcp and REST.
 */
export function createEvalUserAndToken(profile: {
  diet?: string;
  allergens?: string[];
  city?: string;
  budget?: number;
  default_budget?: number;
  address?: string;
  name?: string;
  lat?: number;
  lng?: number;
}): { token: string; user: User } {
  const unique = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  return createUserAccount({
    email: `eval+${unique}@twiggy.local`,
    password: crypto.randomBytes(24).toString("hex"),
    name: profile.name || `Eval User ${unique.slice(0, 6)}`,
    city: profile.city ?? "Bengaluru",
    address: profile.address,
    lat: profile.lat,
    lng: profile.lng,
    diet: profile.diet ?? "nonveg",
    allergens: profile.allergens ?? [],
    default_budget: profile.budget ?? profile.default_budget ?? 500,
    is_eval: true,
  });
}

// Express middleware
export interface AuthedRequest extends Request {
  user?: User;
}

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  const queryToken = typeof req.query.token === "string" ? `Bearer ${req.query.token}` : undefined;
  const user = resolveUserFromAuthHeader(authHeader ?? queryToken);
  if (!user) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Missing or invalid Bearer token. Obtain one via /api/auth/login or POST /api/eval/token.",
    });
    return;
  }
  req.user = user;
  next();
}
