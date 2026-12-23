import { useEffect, useState } from "react";
import { useChatStore } from "../store/useChatStore";
import { useAuthStore } from "../store/useAuthStore";
import { useGroupStore } from "../store/useGroupStore";
import UsersLoadingSkeleton from "./UsersLoadingSkeleton";
import NoChatsFound from "./NoChatsFound";
import { Users, Search, Pin, PinOff } from "lucide-react";

function UnreadBadge({ count }) {
  if (!count || count <= 0) return null;
  return (
    <span className="shrink-0 min-w-[20px] h-5 px-1.5 rounded-full bg-cyan-500 text-white text-[11px] font-bold flex items-center justify-center leading-none">
      {count > 99 ? "99+" : count}
    </span>
  );
}

// ── Sort helper: most-recent first, using lastMessageAt then updatedAt ────────
function byRecency(a, b) {
  return (
    new Date(b.lastMessageAt || b.updatedAt || 0) -
    new Date(a.lastMessageAt || a.updatedAt || 0)
  );
}

function ChatsList() {
  const {
    getMyChatPartners, chats, isUsersLoading,
    setSelectedUser, selectedUser, unreadDM,
    pinnedChats, togglePinChat,
  } = useChatStore();
  const { onlineUsers } = useAuthStore();
  const {
    groups, fetchGroups, isGroupsLoading,
    setSelectedGroup, selectedGroup, unreadGroup,
    pinnedGroups, togglePinGroup,
  } = useGroupStore();
  const [search, setSearch] = useState("");
  // Track which item is hovered so we can show the pin button on hover
  const [hoveredId, setHoveredId] = useState(null);

  useEffect(() => {
    getMyChatPartners();
    fetchGroups();
  }, [getMyChatPartners]);

  const q = search.toLowerCase();

  // ── Filter then split into pinned / regular ───────────────────────────────
  const allChats = chats.filter((c) =>
    (c.fullName || c.username || "").toLowerCase().includes(q)
  );
  const pinnedDMs = allChats.filter((c) => pinnedChats.includes(c._id)).sort(byRecency);
  const regularDMs = allChats.filter((c) => !pinnedChats.includes(c._id)).sort(byRecency);

  const allGroups = groups.filter((g) => g.name.toLowerCase().includes(q));
  const pinnedGrps = allGroups.filter((g) => pinnedGroups.includes(g._id)).sort(byRecency);
  const regularGrps = allGroups.filter((g) => !pinnedGroups.includes(g._id)).sort(byRecency);

  const hasPinned = pinnedDMs.length > 0 || pinnedGrps.length > 0;
  const hasRegular = regularDMs.length > 0 || regularGrps.length > 0;
  const isEmpty = allChats.length === 0 && allGroups.length === 0;

  const handleSelectUser = (chat) => {
    setSelectedGroup(null);
    setSelectedUser(chat);
  };

  const handleSelectGroup = (group) => {
    setSelectedUser(null);
    setSelectedGroup(group);
  };

  const loading = isUsersLoading || isGroupsLoading;
  if (loading) return <UsersLoadingSkeleton />;

  // ── Reusable chat item ────────────────────────────────────────────────────
  const DMItem = ({ chat }) => {
    const isOnline = onlineUsers.includes(chat._id);
    const isActive = selectedUser?._id === chat._id;
    const unread = unreadDM[chat._id] || 0;
    const isPinned = pinnedChats.includes(chat._id);
    const isHovered = hoveredId === chat._id;

    return (
      <div
        key={chat._id}
        onClick={() => handleSelectUser(chat)}
        onMouseEnter={() => setHoveredId(chat._id)}
        onMouseLeave={() => setHoveredId(null)}
        className={`group relative flex items-center gap-3 px-3 py-3 rounded-xl cursor-pointer transition-all ${isActive
            ? "bg-cyan-500/15 border border-cyan-500/25"
            : "hover:bg-white/5 border border-transparent"
          }`}
      >
        <div className="relative shrink-0">
          <img
            src={chat.profilePic || "/avatar.png"}
            alt=""
            className="w-11 h-11 rounded-full object-cover"
          />
          {isOnline && (
            <span className="absolute bottom-0 right-0 w-3 h-3 bg-emerald-500 rounded-full border-2 border-[#0d1117]" />
          )}
        </div>
        <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className={`text-sm font-semibold truncate ${unread > 0 ? "text-white" : "text-slate-200"}`}>
              {chat.fullName || chat.username}
            </p>
            <p className={`text-xs truncate ${isOnline ? "text-emerald-400" : "text-slate-600"}`}>
              {isOnline ? "Online" : "Offline"}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Pin button — visible on hover or when already pinned */}
            {(isHovered || isPinned) && (
              <button
                onClick={(e) => { e.stopPropagation(); togglePinChat(chat._id); }}
                title={isPinned ? "Unpin chat" : "Pin chat"}
                className={`p-1 rounded-lg transition-all ${isPinned
                    ? "text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10"
                    : "text-slate-500 hover:text-slate-300 hover:bg-white/8"
                  }`}
              >
                {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
              </button>
            )}
            <UnreadBadge count={unread} />
          </div>
        </div>
      </div>
    );
  };

  // ── Reusable group item ───────────────────────────────────────────────────
  const GroupItem = ({ group }) => {
    const isActive = selectedGroup?._id === group._id;
    const unread = unreadGroup[group._id] || 0;
    const isPinned = pinnedGroups.includes(group._id);
    const isHovered = hoveredId === `g-${group._id}`;

    return (
      <div
        key={group._id}
        onClick={() => handleSelectGroup(group)}
        onMouseEnter={() => setHoveredId(`g-${group._id}`)}
        onMouseLeave={() => setHoveredId(null)}
        className={`group relative flex items-center gap-3 px-3 py-3 rounded-xl cursor-pointer transition-all ${isActive
            ? "bg-cyan-500/15 border border-cyan-500/25"
            : "hover:bg-white/5 border border-transparent"
          }`}
      >
        <div className="w-11 h-11 rounded-full bg-slate-800 flex items-center justify-center shrink-0 overflow-hidden border border-white/5">
          {group.avatar
            ? <img src={group.avatar} className="w-full h-full object-cover" alt="" />
            : <Users className="w-5 h-5 text-slate-500" />
          }
        </div>
        <div className="flex-1 min-w-0 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className={`text-sm font-semibold truncate ${unread > 0 ? "text-white" : "text-slate-200"}`}>
              {group.name}
            </p>
            <p className="text-xs text-slate-600">{group.members.length} members</p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {(isHovered || isPinned) && (
              <button
                onClick={(e) => { e.stopPropagation(); togglePinGroup(group._id); }}
                title={isPinned ? "Unpin group" : "Pin group"}
                className={`p-1 rounded-lg transition-all ${isPinned
                    ? "text-cyan-400 hover:text-cyan-300 hover:bg-cyan-500/10"
                    : "text-slate-500 hover:text-slate-300 hover:bg-white/8"
                  }`}
              >
                {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
              </button>
            )}
            <UnreadBadge count={unread} />
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col h-full">
      {/* ── Search bar ───────────────────────────────────────────────────── */}
      <div className="px-4 pt-3 pb-2">
        <div className="flex items-center gap-2.5 bg-white/5 border border-white/8 rounded-xl px-3.5 py-2.5">
          <Search className="w-4 h-4 text-slate-500 shrink-0" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search chats & groups..."
            className="flex-1 bg-transparent text-sm text-slate-200 placeholder-slate-500 outline-none"
          />
          {search && (
            <button
              onClick={() => setSearch("")}
              className="text-slate-600 hover:text-slate-400 text-xs transition-colors"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* ── List ─────────────────────────────────────────────────────────── */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1 min-h-0">
        {isEmpty && <NoChatsFound />}

        {/* ── Pinned section ─────────────────────────────────────────────── */}
        {hasPinned && (
          <>
            <p className="px-1 pt-1 pb-0.5 text-[10px] font-semibold text-cyan-500/70 uppercase tracking-widest flex items-center gap-1">
              <Pin className="w-3 h-3" /> Pinned
            </p>
            {pinnedDMs.map((chat) => <DMItem key={chat._id} chat={chat} />)}
            {pinnedGrps.map((group) => <GroupItem key={group._id} group={group} />)}
          </>
        )}

        {/* ── Regular DMs ────────────────────────────────────────────────── */}
        {regularDMs.length > 0 && (
          <>
            <p className={`px-1 pb-0.5 text-[10px] font-semibold text-slate-600 uppercase tracking-widest ${hasPinned ? "pt-3" : "pt-1"}`}>
              Direct Messages
            </p>
            {regularDMs.map((chat) => <DMItem key={chat._id} chat={chat} />)}
          </>
        )}

        {/* ── Regular Groups ─────────────────────────────────────────────── */}
        {regularGrps.length > 0 && (
          <>
            <p className={`px-1 pb-0.5 text-[10px] font-semibold text-slate-600 uppercase tracking-widest ${hasPinned || regularDMs.length > 0 ? "pt-3" : "pt-1"}`}>
              Groups
            </p>
            {regularGrps.map((group) => <GroupItem key={group._id} group={group} />)}
          </>
        )}
      </div>
    </div>
  );
}

export default ChatsList;
