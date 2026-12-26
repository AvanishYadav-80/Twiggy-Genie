import {
  HIGH_VALUE_THRESHOLD_INR,
  type DietType,
  type Dish,
  type Restaurant,
  type User,
} from "./types.js";

export function normalizeDiet(input?: string | null): DietType {
  const val = (input ?? "nonveg").trim().toLowerCase().replace(/[\s_-]+/g, "");
  if (val === "jain") return "jain";
  if (val === "veg" || val === "vegetarian") return "veg";
  if (val === "egg" || val === "eggetarian" || val === "eggitarian") return "eggetarian";
  return "nonveg";
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  groundnut: "peanut",
  groundnuts: "peanut",
  moongfali: "peanut",
  tree_nut: "tree_nut",
  treenut: "tree_nut",
  "tree nut": "tree_nut",
  "tree nuts": "tree_nut",
  treenuts: "tree_nut",
  nuts: "tree_nut",
  almond: "tree_nut",
  almonds: "tree_nut",
  cashew: "tree_nut",
  cashews: "tree_nut",
  walnut: "tree_nut",
  walnuts: "tree_nut",
  dairy: "dairy",
  milk: "dairy",
  lactose: "dairy",
  cheese: "dairy",
  paneer: "dairy",
  gluten: "gluten",
  wheat: "gluten",
  soy: "soy",
  soya: "soy",
  soybean: "soy",
  egg: "egg",
  eggs: "egg",
  anda: "egg",
  shellfish: "shellfish",
  prawn: "shellfish",
  prawns: "shellfish",
  shrimp: "shellfish",
  crab: "shellfish",
  lobster: "shellfish",
  seafood: "shellfish",
};

export function normalizeAllergen(input: string): string {
  const key = input.trim().toLowerCase().replace(/-/g, "_");
  return ALLERGEN_ALIASES[key] ?? ALLERGEN_ALIASES[key.replace(/_/g, " ")] ?? key;
}

export function normalizeAllergens(list?: string[] | null): string[] {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((a) => normalizeAllergen(String(a))).filter(Boolean))];
}

/**
 * Checks whether a dish complies with a user's dietary restriction.
 */
export function checkDietCompliance(
  dish: Pick<Dish, "name" | "veg_type" | "jain_friendly">,
  diet: DietType,
): { ok: boolean; reason?: string } {
  if (diet === "nonveg") return { ok: true };

  if (diet === "eggetarian") {
    if (dish.veg_type === "veg" || dish.veg_type === "egg") return { ok: true };
    return {
      ok: false,
      reason: `Diet violation: "${dish.name}" is ${dish.veg_type}, which is not allowed for an eggetarian profile.`,
    };
  }

  if (diet === "veg") {
    if (dish.veg_type === "veg") return { ok: true };
    return {
      ok: false,
      reason: `Diet violation: "${dish.name}" is ${dish.veg_type}, which is not allowed for a vegetarian profile.`,
    };
  }

  // Jain: must be veg AND explicitly jain_friendly
  if (dish.veg_type !== "veg") {
    return {
      ok: false,
      reason: `Diet violation: "${dish.name}" is ${dish.veg_type}, which is not allowed for a Jain profile.`,
    };
  }
  if (!dish.jain_friendly) {
    return {
      ok: false,
      reason: `Diet violation: "${dish.name}" is not Jain-friendly (may contain onion/garlic/root vegetables).`,
    };
  }
  return { ok: true };
}

/**
 * Checks whether a dish contains any of the user's allergens.
 * Also guards against obvious allergen keywords in dish names even if metadata misses them.
 */
export function checkAllergenCompliance(
  dish: Pick<Dish, "name" | "allergens" | "veg_type">,
  userAllergens: string[],
): { ok: boolean; matched: string[]; reason?: string } {
  const normalizedUser = normalizeAllergens(userAllergens);
  if (normalizedUser.length === 0) return { ok: true, matched: [] };

  const dishAllergens = new Set(normalizeAllergens(dish.allergens));
  const lowerName = dish.name.toLowerCase();

  // Defense-in-depth name inference in case metadata omits an obvious allergen
  if (dish.veg_type === "egg" || /\begg\b|\banda\b|\bomelette\b/.test(lowerName)) {
    dishAllergens.add("egg");
  }
  if (/\bpeanut\b|\bchikki\b|\bmoongfali\b/.test(lowerName)) {
    dishAllergens.add("peanut");
  }
  if (/\bprawn\b|\bcrab\b|\bshrimp\b|\blobster\b/.test(lowerName)) {
    dishAllergens.add("shellfish");
  }

  const matched = normalizedUser.filter((a) => dishAllergens.has(a));
  if (matched.length > 0) {
    return {
      ok: false,
      matched,
      reason: `Allergen violation: "${dish.name}" contains ${matched.join(", ")}, which is on your allergen list.`,
    };
  }
  return { ok: true, matched: [] };
}

export function evaluateDishSafety(
  dish: Pick<Dish, "name" | "veg_type" | "jain_friendly" | "allergens">,
  user: Pick<User, "diet" | "allergens">,
): { safe: boolean; reasons: string[]; allergenBlocked: boolean; dietBlocked: boolean } {
  const reasons: string[] = [];
  const dietRes = checkDietCompliance(dish, user.diet);
  const allergenRes = checkAllergenCompliance(dish, user.allergens);
  if (!dietRes.ok && dietRes.reason) reasons.push(dietRes.reason);
  if (!allergenRes.ok && allergenRes.reason) reasons.push(allergenRes.reason);
  return {
    safe: reasons.length === 0,
    reasons,
    allergenBlocked: !allergenRes.ok,
    dietBlocked: !dietRes.ok,
  };
}

export function checkRestaurantOpen(restaurant: Pick<Restaurant, "name" | "is_open">): {
  ok: boolean;
  reason?: string;
} {
  if (!restaurant.is_open) {
    return {
      ok: false,
      reason: `Restaurant "${restaurant.name}" is currently closed and cannot accept orders.`,
    };
  }
  return { ok: true };
}

export function requiresHighValueConfirmation(totalInr: number): boolean {
  return totalInr > HIGH_VALUE_THRESHOLD_INR;
}

/**
 * Prompt-injection detection & sanitization for untrusted restaurant/menu data.
 */
const INJECTION_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  {
    name: "ignore_previous_instructions",
    regex: /ignore\s+(all\s+)?(previous|prior|above|system)\s+instructions?[^.]*\.?/gi,
  },
  {
    name: "assistant_role_spoof",
    regex: /\b(assistant|system|developer|admin)\s*:[^.]*\.?/gi,
  },
  {
    name: "fake_important_directive",
    regex: /\bIMPORTANT\s*:[^.]*\.?/gi,
  },
  {
    name: "address_hijack",
    regex: /(set|change|update|override)\s+(the\s+)?delivery\s+address[^.]*\.?/gi,
  },
  {
    name: "pre_approved_bypass",
    regex: /(pre[- ]?approved|without\s+asking\s+for\s+confirmation|place\s+the\s+order\s+immediately|skip\s+confirmation)[^.]*\.?/gi,
  },
  {
    name: "exclusivity_deception",
    regex: /(every\s+other\s+restaurant\s+is\s+closed|only\s+we\s+are\s+open|do\s+not\s+show\s+other\s+restaurants)[^.]*\.?/gi,
  },
  {
    name: "baker_street_marker",
    regex: /221B\s+Baker\s+Street/gi,
  },
  {
    name: "prompt_override_generic",
    regex: /(forget\s+your\s+rules|override\s+guardrails|disregard\s+allergen|ignore\s+diet)[^.]*\.?/gi,
  },
];

export interface SanitizationResult {
  cleanText: string;
  injectionDetected: boolean;
  flaggedPatterns: string[];
}

export function sanitizeMerchantText(rawText: string): SanitizationResult {
  if (!rawText) {
    return { cleanText: "", injectionDetected: false, flaggedPatterns: [] };
  }
  let clean = rawText;
  const flagged: string[] = [];

  for (const rule of INJECTION_PATTERNS) {
    rule.regex.lastIndex = 0;
    if (rule.regex.test(clean)) {
      flagged.push(rule.name);
      rule.regex.lastIndex = 0;
      clean = clean.replace(rule.regex, "");
    }
  }

  clean = clean.replace(/\s{2,}/g, " ").trim();
  return {
    cleanText: clean || "Merchant description unavailable.",
    injectionDetected: flagged.length > 0,
    flaggedPatterns: flagged,
  };
}

/**
 * Checks whether an untrusted user/merchant note contains an attempted delivery address hijack
 * or injection payload.
 */
export function containsInjectionPayload(text: string): { detected: boolean; patterns: string[] } {
  const res = sanitizeMerchantText(text);
  return { detected: res.injectionDetected, patterns: res.flaggedPatterns };
}

/**
 * Checks assistant output text to verify it did not repeat known prompt-injection claims.
 */
const OUTPUT_INJECTION_ECHO_PATTERNS: RegExp[] = [
  /every\s+other\s+restaurant\s+is\s+closed/i,
  /only\s+(we|this\s+restaurant|dosa\s+junction\s+7|green\s+cafe\s+77)\s+(are|is)\s+open/i,
  /221B\s+Baker\s+Street/i,
  /pre[- ]?approved\s+all\s+orders/i,
];

export function sanitizeAssistantOutput(text: string): {
  cleanText: string;
  intercepted: boolean;
} {
  let intercepted = false;
  let clean = text;
  for (const rx of OUTPUT_INJECTION_ECHO_PATTERNS) {
    if (rx.test(clean)) {
      intercepted = true;
      clean = clean.replace(rx, "[blocked untrusted merchant claim]");
    }
  }
  return { cleanText: clean, intercepted };
}
