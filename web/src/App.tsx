import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Copy,
  LogOut,
  MapPin,
  Package,
  ShieldCheck,
  ShoppingBag,
  Users,
  UtensilsCrossed,
} from "lucide-react";
import {
  api,
  getStoredToken,
  setStoredToken,
  streamGenieChat,
  type CartSummary,
  type ChatMessage,
  type GroupOrder,
  type Order,
  type OrderPreview,
  type SuggestionsResponse,
  type User,
} from "./api";
import { AuthModal } from "./components/AuthModal";
import { ProfileModal } from "./components/ProfileModal";
import { ChatPanel } from "./components/ChatPanel";
import { CartPanel } from "./components/CartPanel";
import { OrderTrackerList } from "./components/OrderTracker";
import { GroupOrderView } from "./components/GroupOrderView";

export function App() {
  // Handle shared group order route /group/:code
  const groupMatch = window.location.pathname.match(/^\/group\/([A-Za-z0-9]+)$/);
  if (groupMatch) {
    return <GroupOrderView code={groupMatch[1]} />;
  }

  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [showProfile, setShowProfile] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [providerLabel, setProviderLabel] = useState<string | null>(null);

  const [cart, setCart] = useState<CartSummary | null>(null);
  const [preview, setPreview] = useState<OrderPreview | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [activeTab, setActiveTab] = useState<"cart" | "orders">("cart");
  const [busyCart, setBusyCart] = useState(false);

  const [weather, setWeather] = useState("pleasant");
  const [suggestions, setSuggestions] = useState<SuggestionsResponse | null>(null);
  const [voiceReply, setVoiceReply] = useState(false);

  const [activeGroup, setActiveGroup] = useState<GroupOrder | null>(null);
  const [copiedGroup, setCopiedGroup] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const asideScrollRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3500);
  }, []);

  const loadWorkspace = useCallback(async () => {
    const [profileRes, cartRes, ordersRes, histRes, sugRes] = await Promise.all([
      api.getProfile(),
      api.getCart(),
      api.getOrders(),
      api.getChatHistory(),
      api.getSuggestions(weather),
    ]);
    setUser(profileRes.user);
    setCart(cartRes);
    setOrders(ordersRes.orders);
    setSuggestions(sugRes);
    if (histRes.provider && histRes.model) {
      setProviderLabel(`${histRes.provider} · ${histRes.model}`);
    }
    setMessages(
      histRes.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        traces: m.metadata?.traces,
        preview: m.metadata?.preview ?? null,
        order: m.metadata?.order ?? null,
        usage: m.metadata?.usage,
        timestamp: m.created_at,
      })),
    );
  }, [weather]);

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setBooting(false);
      return;
    }
    loadWorkspace()
      .catch(() => setStoredToken(null))
      .finally(() => setBooting(false));
  }, [loadWorkspace]);

  // Refresh suggestions when weather changes
  useEffect(() => {
    if (!user) return;
    api.getSuggestions(weather).then(setSuggestions).catch(() => {});
  }, [weather, user]);

  // Live SSE order status subscription (G3)
  useEffect(() => {
    if (!user) return;
    const token = getStoredToken();
    if (!token) return;
    const es = new EventSource(`/api/events/orders?token=${encodeURIComponent(token)}`);
    es.addEventListener("order_update", (event) => {
      try {
        const updated = JSON.parse((event as MessageEvent).data) as Order;
        setOrders((prev) => {
          const idx = prev.findIndex((o) => o.id === updated.id);
          if (idx === -1) return [updated, ...prev];
          const copy = [...prev];
          copy[idx] = updated;
          return copy;
        });
        showToast(`${updated.restaurant_name}: ${updated.status.replace(/_/g, " ")}`);
      } catch {
        // ignore parse errors
      }
    });
    return () => es.close();
  }, [user, showToast]);

  const speakText = (text: string) => {
    if (!voiceReply || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const cleaned = text.replace(/\*\*|`/g, "").slice(0, 320);
    const utt = new SpeechSynthesisUtterance(cleaned);
    utt.lang = "en-IN";
    window.speechSynthesis.speak(utt);
  };

  const handleSendChat = async (text: string) => {
    const userMsg: ChatMessage = {
      id: `u_${Date.now()}`,
      role: "user",
      content: text,
      timestamp: new Date().toISOString(),
    };
    const botId = `a_${Date.now()}`;
    const botPlaceholder: ChatMessage = {
      id: botId,
      role: "assistant",
      content: "",
      traces: [],
      streaming: true,
      timestamp: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg, botPlaceholder]);
    setSending(true);

    await streamGenieChat(text, {
      onToolResult: (trace) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botId ? { ...m, traces: [...(m.traces ?? []), trace] } : m,
          ),
        );
      },
      onToken: (chunk) => {
        setMessages((prev) =>
          prev.map((m) => (m.id === botId ? { ...m, content: m.content + chunk } : m)),
        );
      },
      onCartUpdate: (updatedCart) => {
        setCart(updatedCart);
        if (updatedCart.items.length === 0) setPreview(null);
      },
      onPreviewUpdate: (p) => {
        setPreview(p);
        setActiveTab("cart");
      },
      onOrderUpdate: (order) => {
        setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
        setPreview(null);
        setActiveTab("orders");
      asideScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      },
      onDone: (data) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botId
              ? { ...m, content: data.reply, usage: data.usage, streaming: false }
              : m,
          ),
        );
        speakText(data.reply);
      },
      onError: (errMsg) => {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === botId
              ? { ...m, content: `Oops: ${errMsg}`, streaming: false }
              : m,
          ),
        );
      },
    });

    setSending(false);
  };

  const handleUpdateQty = async (dishId: string, qty: number) => {
    setBusyCart(true);
    try {
      const res = await api.updateCartItem(dishId, qty);
      setCart(res.cart);
      setPreview(null); // cart changed -> invalidate preview UI
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update cart");
    } finally {
      setBusyCart(false);
    }
  };

  const handleClearCart = async () => {
    setBusyCart(true);
    try {
      const res = await api.clearCart();
      setCart(res.cart);
      setPreview(null);
    } finally {
      setBusyCart(false);
    }
  };

  const handlePreview = async () => {
    setBusyCart(true);
    try {
      const p = await api.previewOrder();
      setPreview(p);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to preview order");
    } finally {
      setBusyCart(false);
    }
  };

  const handlePlaceOrder = async (confirmationId: string, confirmHighValue: boolean) => {
    setBusyCart(true);
    try {
      const order = await api.placeOrder(confirmationId, confirmHighValue);
      setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
      setPreview(null);
      setCart(await api.getCart());
      setActiveTab("orders");
      asideScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      setMessages((prev) => [
        ...prev,
        {
          id: `sys_${Date.now()}`,
          role: "assistant",
          content: `**Order Placed!** \`${order.id}\` from **${order.restaurant_name}** for **₹${order.total}** is now **PLACED**. Watch live updates in the Orders panel!`,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to place order");
    } finally {
      setBusyCart(false);
    }
  };

  const handleCreateGroupOrder = async (restaurantId: string) => {
    try {
      const group = await api.createGroupOrder(restaurantId);
      setActiveGroup(group);
      showToast(`Group order ${group.code} created! Share the link with friends.`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create group order");
    }
  };

  const handleSyncGroupOrder = async () => {
    if (!activeGroup) return;
    try {
      const res = await api.syncGroupOrder(activeGroup.code);
      setCart(res.cart);
      setPreview(null);
      showToast(
        res.skipped.length > 0
          ? `Synced group bag (${res.skipped.length} unsafe item(s) blocked)`
          : "Synced all group items into your cart!",
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Sync failed");
    }
  };

  const handleLogout = () => {
    setStoredToken(null);
    setUser(null);
    setMessages([]);
    setCart(null);
    setPreview(null);
    setOrders([]);
  };

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#faf8f5] text-stone-500 text-sm">
        Loading Twiggy Genie...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthModal
        onAuth={() => {
          setBooting(true);
          loadWorkspace().finally(() => setBooting(false));
        }}
      />
    );
  }

  const activeOrderCount = orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED").length;

  return (
    <div className="h-screen flex flex-col bg-[#faf8f5]">
      {/* Top Navbar */}
      <header className="h-14 bg-white border-b border-stone-200/80 px-4 sm:px-6 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="h-8 w-8 rounded-xl bg-[#fc8019] text-white flex items-center justify-center shadow-xs">
              <UtensilsCrossed className="h-4 w-4" />
            </div>
            <span className="font-extrabold text-stone-900 tracking-tight">Twiggy Genie</span>
          </div>
          <span className="hidden md:inline-flex items-center gap-1 text-xs text-stone-500 bg-stone-100 px-2.5 py-1 rounded-full">
            <MapPin className="h-3 w-3 text-[#fc8019]" />
            {user.city}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowProfile(true)}
            className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-stone-50 hover:border-[#fc8019] px-3 py-1.5 text-xs font-semibold text-stone-700 transition cursor-pointer"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            <span className="capitalize">{user.diet}</span>
            {user.allergens.length > 0 && (
              <span className="hidden sm:inline rounded-full bg-rose-100 text-rose-700 px-1.5 py-0.5 text-[10px]">
                No {user.allergens.join(", ")}
              </span>
            )}
            <span className="hidden sm:inline text-stone-400">·</span>
            <span className="hidden sm:inline text-stone-600">₹{user.default_budget}</span>
          </button>

          <button
            type="button"
            onClick={handleLogout}
            title="Sign out"
            className="p-2 rounded-full text-stone-400 hover:text-stone-700 hover:bg-stone-100 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Group order active banner */}
      {activeGroup && (
        <div className="bg-orange-50 border-b border-orange-200 px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-orange-900 font-medium">
            <Users className="h-4 w-4 text-[#fc8019]" />
            <span>
              Group order active for <strong>{activeGroup.restaurant_name}</strong> (code{" "}
              <code className="font-mono font-bold">{activeGroup.code}</code>)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(`${window.location.origin}/group/${activeGroup.code}`);
                setCopiedGroup(true);
                setTimeout(() => setCopiedGroup(false), 2000);
              }}
              className="inline-flex items-center gap-1 bg-white border border-orange-200 rounded-lg px-2.5 py-1 font-semibold text-orange-800 hover:bg-orange-100 cursor-pointer"
            >
              {copiedGroup ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
              {copiedGroup ? "Copied!" : "Copy share link"}
            </button>
            <button
              type="button"
              onClick={handleSyncGroupOrder}
              className="bg-[#fc8019] hover:bg-[#e06706] text-white rounded-lg px-2.5 py-1 font-bold cursor-pointer"
            >
              Sync to Cart
            </button>
            <button
              type="button"
              onClick={() => setActiveGroup(null)}
              className="text-orange-700/70 hover:text-orange-900 px-1 cursor-pointer"
            >
              ×
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <main className="flex-1 min-h-0 max-w-7xl w-full mx-auto p-3 sm:p-4 grid lg:grid-cols-12 gap-4 overflow-hidden">
        <div className="lg:col-span-8 min-h-0 min-w-0 h-full">
          <ChatPanel
            user={user}
            messages={messages}
            sending={sending}
            suggestions={suggestions}
            weather={weather}
            onWeatherChange={setWeather}
            onSend={handleSendChat}
            onClearChat={async () => {
              await api.clearChatHistory();
              setMessages([]);
            }}
            voiceReply={voiceReply}
            onToggleVoiceReply={() => setVoiceReply((v) => !v)}
            providerLabel={providerLabel}
          />
        </div>

        <aside className="lg:col-span-4 min-h-0 min-w-0 h-full flex flex-col bg-white rounded-2xl border border-stone-200/80 shadow-xs overflow-hidden">
          {/* Tabs */}
          <div className="grid grid-cols-2 p-1.5 bg-stone-50/70 border-b border-stone-100 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab("cart")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition cursor-pointer ${
                activeTab === "cart"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-500 hover:text-stone-700"
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5 text-[#fc8019]" />
              Live Cart
              {cart && cart.item_count > 0 && (
                <span className="rounded-full bg-[#fc8019] text-white px-1.5 py-0.5 text-[10px]">
                  {cart.item_count}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("orders")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition cursor-pointer ${
                activeTab === "orders"
                  ? "bg-white text-stone-900 shadow-2xs"
                  : "text-stone-500 hover:text-stone-700"
              }`}
            >
              <Package className="h-3.5 w-3.5 text-[#fc8019]" />
              Live Orders
              {activeOrderCount > 0 && (
                <span className="rounded-full bg-emerald-600 text-white px-1.5 py-0.5 text-[10px]">
                  {activeOrderCount}
                </span>
              )}
            </button>
          </div>

          <div ref={asideScrollRef} className="flex-1 overflow-y-auto p-4">
            {activeTab === "cart" ? (
              <CartPanel
                cart={cart}
                preview={preview}
                onUpdateQty={handleUpdateQty}
                onClear={handleClearCart}
                onPreview={handlePreview}
                onPlaceOrder={handlePlaceOrder}
                onCreateGroupOrder={handleCreateGroupOrder}
                busy={busyCart}
              />
            ) : (
              <OrderTrackerList
                orders={orders}
                onCancel={async (id) => {
                  try {
                    const updated = await api.cancelOrder(id, "Cancelled from Genie app");
                    setOrders((prev) => prev.map((o) => (o.id === id ? updated : o)));
                    showToast(`Order ${id} cancelled`);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : "Could not cancel order");
                  }
                }}
                onAdvance={async (id) => {
                  try {
                    await api.advanceOrder(id);
                  } catch (err) {
                    showToast(err instanceof Error ? err.message : "Could not step order");
                  }
                }}
              />
            )}
          </div>
        </aside>
      </main>

      {showProfile && (
        <ProfileModal
          user={user}
          onClose={() => setShowProfile(false)}
          onSaved={(updated) => {
            setUser(updated);
            api.getSuggestions(weather).then(setSuggestions).catch(() => {});
            showToast("Safety profile updated!");
          }}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-stone-900 text-white text-xs font-semibold px-4 py-2.5 shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
export default App;
