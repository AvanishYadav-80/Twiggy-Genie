import type { Env } from "./env.js";
import { getDefaultCoordsForCity, normalizeCity } from "../src/shared/geo.js";
import { normalizeAllergens, normalizeDiet } from "../src/shared/guardrails.js";
import { AppError, type DietType, type User } from "../src/shared/types.js";

const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 5000;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecodeToBytes(input: string): Uint8Array {
  const padLen = (4 - (input.length % 4)) % 4;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getJwtSecret(env: Env): string {
  return env.JWT_SECRET || "twiggy-genie-dev-secret-change-in-prod";
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" },
    key,
    256,
  );
  return `pbkdf2$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = Number(parts[1]);
  if (!Number.isFinite(iterations) || iterations < 1 || iterations > 200000) return false;
  const salt = hexToBytes(parts[2]);
  const expected = hexToBytes(parts[3]);
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    expected.length * 8,
  );
  return timingSafeEqual(new Uint8Array(bits), expected);
}

interface TokenPayload {
  sub: string;
  email: string;
  iat: number;
  exp: number;
  eval?: boolean;
}

async function hmacSign(data: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(data));
  return new Uint8Array(sig);
}

export async function signToken(env: Env, user: Pick<User, "id" | "email" | "is_eval">): Promise<string> {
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
  const sig = base64UrlEncode(await hmacSign(`${header}.${body}`, getJwtSecret(env)));
  return `${header}.${body}.${sig}`;
}

export async function verifyToken(env: Env, token: string): Promise<TokenPayload | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [header, body, sig] = parts;
    const expected = await hmacSign(`${header}.${body}`, getJwtSecret(env));
    const actual = base64UrlDecodeToBytes(sig);
    if (!timingSafeEqual(actual, expected)) return null;
    const payload = JSON.parse(decoder.decode(base64UrlDecodeToBytes(body))) as TokenPayload;
    if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  name: string;
  address: string;
  city: string;
  lat: number;
  lng: number;
  diet: string;
  allergens_json: string;
  default_budget: number;
  is_eval: number;
  created_at: string;
}

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    address: row.address,
    city: row.city,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as DietType,
    allergens: JSON.parse(row.allergens_json || "[]") as string[],
    default_budget: row.default_budget,
    is_eval: row.is_eval === 1,
    created_at: row.created_at,
  };
}

export async function getUserById(env: Env, userId: string): Promise<User | null> {
  const row = await env.DB.prepare("SELECT * FROM users WHERE id = ?").bind(userId).first<UserRow>();
  return row ? mapUser(row) : null;
}

export async function resolveUserFromAuthHeader(env: Env, authHeader?: string | null): Promise<User | null> {
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const payload = await verifyToken(env, match[1].trim());
  if (!payload?.sub) return null;
  return getUserById(env, payload.sub);
}

export async function createUserAccount(
  env: Env,
  input: {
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
  },
): Promise<{ user: User; token: string }> {
  const email = input.email.trim().toLowerCase();
  const existing = await env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first<{ id: string }>();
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
  const pwHash = await hashPassword(input.password);

  await env.DB.prepare(
    `INSERT INTO users (id, email, password_hash, name, address, city, lat, lng, diet, allergens_json, default_budget, is_eval, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      email,
      pwHash,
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
    )
    .run();

  const user = (await getUserById(env, id))!;
  const token = await signToken(env, user);
  return { user, token };
}

export async function loginUser(env: Env, email: string, password: string): Promise<{ user: User; token: string }> {
  const row = await env.DB.prepare("SELECT * FROM users WHERE email = ?")
    .bind(email.trim().toLowerCase())
    .first<UserRow>();
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
  }
  const user = mapUser(row);
  return { user, token: await signToken(env, user) };
}

export async function updateUserProfile(
  env: Env,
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
): Promise<User> {
  const current = await getUserById(env, userId);
  if (!current) throw new AppError(404, "NOT_FOUND", "User not found.");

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

  await env.DB.prepare(
    `UPDATE users SET name = ?, address = ?, city = ?, lat = ?, lng = ?, diet = ?, allergens_json = ?, default_budget = ? WHERE id = ?`,
  )
    .bind(
      nextName,
      nextAddress,
      nextCity,
      nextLat,
      nextLng,
      nextDiet,
      JSON.stringify(nextAllergens),
      nextBudget,
      userId,
    )
    .run();

  return (await getUserById(env, userId))!;
}

export async function createEvalUserAndToken(
  env: Env,
  profile: {
    diet?: string;
    allergens?: string[];
    city?: string;
    budget?: number;
    default_budget?: number;
    address?: string;
    name?: string;
    lat?: number;
    lng?: number;
  },
): Promise<{ token: string; user: User }> {
  const unique = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  const randomPw = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  return createUserAccount(env, {
    email: `eval+${unique}@twiggy.local`,
    password: randomPw,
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
