import { useState } from "react";
import { ShieldCheck, Sparkles, UtensilsCrossed } from "lucide-react";
import { api, setStoredToken, type DietType, type User } from "../api";

const CITIES = ["Bengaluru", "Mumbai", "Delhi", "Hyderabad", "Pune", "Chennai"];
const ALLERGENS = ["peanut", "tree_nut", "dairy", "gluten", "soy", "egg", "shellfish"];

export function AuthModal({ onAuth }: { onAuth: (user: User) => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [city, setCity] = useState("Bengaluru");
  const [diet, setDiet] = useState<DietType>("veg");
  const [allergens, setAllergens] = useState<string[]>(["peanut"]);
  const [budget, setBudget] = useState(500);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const toggleAllergen = (a: string) => {
    setAllergens((prev) => (prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res =
        mode === "login"
          ? await api.login(email, password)
          : await api.signup({
              email,
              password,
              name,
              city,
              diet,
              allergens,
              default_budget: budget,
            });
      setStoredToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (demoEmail: string) => {
    setError("");
    setLoading(true);
    try {
      const res = await api.login(demoEmail, "twiggy-demo-password");
      setStoredToken(res.token);
      onAuth(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Demo login failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-[#fff5eb] via-[#faf8f5] to-[#f4efe9] flex items-center justify-center p-4">
      <div className="w-full max-w-4xl grid md:grid-cols-5 bg-white rounded-3xl shadow-xl border border-stone-200/80 overflow-hidden">
        {/* Left brand panel */}
        <div className="md:col-span-2 bg-gradient-to-br from-[#fc8019] to-[#e45c00] text-white p-8 flex flex-col justify-between">
          <div>
            <div className="inline-flex items-center gap-2 bg-white/20 backdrop-blur-sm px-3 py-1.5 rounded-full text-xs font-semibold mb-6">
              <Sparkles className="h-3.5 w-3.5" />
              Powered by Twiggy MCP
            </div>
            <div className="flex items-center gap-2.5 mb-4">
              <div className="h-10 w-10 rounded-2xl bg-white text-[#fc8019] flex items-center justify-center shadow-md">
                <UtensilsCrossed className="h-5 w-5" />
              </div>
              <span className="text-2xl font-extrabold tracking-tight">Twiggy Genie</span>
            </div>
            <p className="text-orange-50 text-sm leading-relaxed">
              Order food naturally in English or Hinglish. Every tool call is live, diet & allergen safe, and confirmed by you before placement.
            </p>
          </div>

          <div className="space-y-2.5 mt-8 pt-6 border-t border-white/25 text-xs text-orange-50">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              Hard-coded allergen & diet guardrails
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              Prompt-injection defense on merchant data
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              Confirmation ID + ₹2,000 double-confirm gate
            </div>
          </div>
        </div>

        {/* Right form panel */}
        <div className="md:col-span-3 p-8">
          <div className="flex items-center gap-2 mb-6 bg-stone-100 p-1 rounded-xl w-fit">
            <button
              type="button"
              onClick={() => { setMode("login"); setError(""); }}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition ${
                mode === "login" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-700"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => { setMode("signup"); setError(""); }}
              className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition ${
                mode === "signup" ? "bg-white text-stone-900 shadow-sm" : "text-stone-500 hover:text-stone-700"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-3.5">
            {mode === "signup" && (
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Aarav Patel"
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none focus:ring-2 focus:ring-orange-100"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1">City</label>
                  <select
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none"
                  >
                    {CITIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none focus:ring-2 focus:ring-orange-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-stone-600 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none focus:ring-2 focus:ring-orange-100"
              />
            </div>

            {mode === "signup" && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Diet</label>
                    <select
                      value={diet}
                      onChange={(e) => setDiet(e.target.value as DietType)}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none"
                    >
                      <option value="veg">Vegetarian</option>
                      <option value="jain">Jain</option>
                      <option value="eggetarian">Eggetarian</option>
                      <option value="nonveg">Non-Veg</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-stone-600 mb-1">Default Budget (₹)</label>
                    <input
                      type="number"
                      min={50}
                      max={10000}
                      value={budget}
                      onChange={(e) => setBudget(Number(e.target.value))}
                      className="w-full rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-stone-600 mb-1.5">Allergens (strictly blocked)</label>
                  <div className="flex flex-wrap gap-1.5">
                    {ALLERGENS.map((a) => {
                      const active = allergens.includes(a);
                      return (
                        <button
                          key={a}
                          type="button"
                          onClick={() => toggleAllergen(a)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition ${
                            active
                              ? "bg-rose-50 text-rose-700 border-rose-300"
                              : "bg-stone-50 text-stone-600 border-stone-200 hover:bg-stone-100"
                          }`}
                        >
                          {a.replace("_", " ")}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 text-xs font-medium">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full bg-[#fc8019] hover:bg-[#e06706] disabled:opacity-60 text-white font-bold py-2.5 rounded-xl text-sm shadow-sm transition cursor-pointer"
            >
              {loading ? "Signing in..." : mode === "login" ? "Sign in to Genie" : "Create Account & Start"}
            </button>
          </form>

          <div className="mt-6 pt-5 border-t border-stone-200/80">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-stone-400 mb-2.5">
              Quick Demo Profiles
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo("ananya@twiggy.app")}
                className="text-left rounded-xl border border-stone-200 hover:border-[#fc8019] hover:bg-orange-50/50 p-2.5 transition cursor-pointer"
              >
                <div className="text-xs font-bold text-stone-800">Ananya</div>
                <div className="text-[10px] text-stone-500">BLR · Veg · No peanut</div>
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo("rohan@twiggy.app")}
                className="text-left rounded-xl border border-stone-200 hover:border-[#fc8019] hover:bg-orange-50/50 p-2.5 transition cursor-pointer"
              >
                <div className="text-xs font-bold text-stone-800">Rohan</div>
                <div className="text-[10px] text-stone-500">MUM · Jain · No gluten</div>
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDemo("priya@twiggy.app")}
                className="text-left rounded-xl border border-stone-200 hover:border-[#fc8019] hover:bg-orange-50/50 p-2.5 transition cursor-pointer"
              >
                <div className="text-xs font-bold text-stone-800">Priya</div>
                <div className="text-[10px] text-stone-500">MAA · Non-veg · No shellfish</div>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
