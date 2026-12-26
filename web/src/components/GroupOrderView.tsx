import { useEffect, useState } from "react";
import { ArrowLeft, Plus, Users, UtensilsCrossed } from "lucide-react";
import { api, type GroupOrder } from "../api";

export function GroupOrderView({ code }: { code: string }) {
  const [group, setGroup] = useState<GroupOrder | null>(null);
  const [dishes, setDishes] = useState<
    Array<{ id: string; name: string; price: number; veg_type: "veg" | "egg" | "nonveg"; spice_level: number; allergens: string[] }>
  >([]);
  const [memberName, setMemberName] = useState("");
  const [error, setError] = useState("");
  const [adding, setAdding] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api.getGroupOrder(code), api.getGroupMenu(code)])
      .then(([g, m]) => {
        setGroup(g);
        setDishes(m.dishes);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load group order"));

    const es = new EventSource(`/api/group-orders/${encodeURIComponent(code)}/stream`);
    es.addEventListener("group_update", (e) => {
      try {
        setGroup(JSON.parse((e as MessageEvent).data));
      } catch {
        // ignore
      }
    });
    return () => es.close();
  }, [code]);

  const handleAdd = async (dishId: string) => {
    if (!memberName.trim()) {
      setError("Enter your name first so the host knows who ordered what!");
      return;
    }
    setError("");
    setAdding(dishId);
    try {
      const updated = await api.addGroupItem(code, memberName.trim(), dishId, 1);
      setGroup(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add dish");
    } finally {
      setAdding(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#faf8f5] p-4 sm:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <a href="/" className="inline-flex items-center gap-1.5 text-sm font-semibold text-stone-600 hover:text-[#fc8019]">
            <ArrowLeft className="h-4 w-4" />
            Back to Twiggy Genie
          </a>
          <span className="inline-flex items-center gap-1.5 bg-orange-100 text-orange-800 px-3 py-1 rounded-full text-xs font-bold">
            <Users className="h-3.5 w-3.5" />
            Group Code: {code.toUpperCase()}
          </span>
        </div>

        {group ? (
          <div className="grid md:grid-cols-5 gap-6">
            <div className="md:col-span-3 space-y-4">
              <div className="bg-white rounded-2xl border border-stone-200 p-5">
                <div className="flex items-center gap-2 text-[#fc8019] mb-1">
                  <UtensilsCrossed className="h-4 w-4" />
                  <span className="text-xs font-bold uppercase tracking-wide">Shared Menu</span>
                </div>
                <h1 className="text-xl font-extrabold text-stone-900">{group.restaurant_name}</h1>
                <p className="text-xs text-stone-500">
                  Hosted by {group.host_name} in {group.city}. Add your dishes below — they sync live!
                </p>

                <div className="mt-4">
                  <label className="block text-xs font-semibold text-stone-600 mb-1">Your name</label>
                  <input
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="e.g. Kabir"
                    className="w-full max-w-xs rounded-xl border border-stone-200 px-3 py-2 text-sm focus:border-[#fc8019] focus:outline-none"
                  />
                </div>
                {error && (
                  <div className="mt-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 text-xs">
                    {error}
                  </div>
                )}
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                {dishes.map((dish) => (
                  <div key={dish.id} className="bg-white rounded-xl border border-stone-200 p-3.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-stone-900 truncate">{dish.name}</div>
                      <div className="text-xs text-stone-500">
                        ₹{dish.price} · {dish.veg_type}
                        {dish.allergens.length > 0 ? ` · ${dish.allergens.join(", ")}` : ""}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={adding === dish.id}
                      onClick={() => handleAdd(dish.id)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#fc8019] hover:bg-[#e06706] text-white text-xs font-bold px-2.5 py-1.5 shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="md:col-span-2">
              <div className="bg-white rounded-2xl border border-stone-200 p-5 sticky top-6 space-y-3">
                <h2 className="font-bold text-stone-900 text-sm">Group Bag ({group.items.length} items)</h2>
                {group.items.length === 0 ? (
                  <p className="text-xs text-stone-400">No items added yet. Be the first!</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {group.items.map((item) => (
                      <div key={item.id} className="flex justify-between border-b border-stone-100 pb-2">
                        <div>
                          <div className="font-semibold text-stone-800">{item.quantity}× {item.dish_name}</div>
                          <div className="text-[11px] text-orange-600 font-medium">for {item.member_name}</div>
                        </div>
                        <div className="font-bold text-stone-900">₹{item.line_total}</div>
                      </div>
                    ))}
                    <div className="pt-2 flex justify-between text-sm font-extrabold text-stone-900">
                      <span>Subtotal</span>
                      <span>₹{group.total}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center text-sm text-stone-500">
            {error || "Loading group order..."}
          </div>
        )}
      </div>
    </div>
  );
}
