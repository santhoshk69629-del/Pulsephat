/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  FileCode2,
  FolderTree,
  Hash,
  LogOut,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';

type ActiveView = 'chat' | 'source' | 'guide';
type ChatScope = 'PUBLIC' | 'PRIVATE' | 'GROUP';

interface ChatMessage {
  id: string;
  messageType: 'PUBLIC' | 'PRIVATE' | 'GROUP' | 'SYSTEM';
  historyKey: string;
  sender: string;
  content: string;
  timestamp: number;
  formattedTime: string;
  recipient?: string;
  groupName?: string;
  targetScope?: string;
  targetId?: string;
}

interface GroupInfo {
  name: string;
  createdBy: string;
  members: string[];
}

interface ProjectFile {
  path: string;
  language: string;
  content: string;
}

const OOP_MAPPING = [
  {
    concept: 'Inheritance (Abstract Base Classes & Subclasses)',
    classes: 'ChatEntity -> User, Group; Message -> PublicMessage, PrivateMessage, GroupMessage, SystemMessage',
    files: 'model/ChatEntity.java, User.java, Group.java, Message.java, PublicMessage.java, PrivateMessage.java, GroupMessage.java, SystemMessage.java',
  },
  {
    concept: 'Polymorphism (Overriding)',
    classes: 'Each Message subclass overrides format() and deliver(ChatWebSocketServer)',
    files: 'model/PublicMessage.java, PrivateMessage.java, GroupMessage.java, SystemMessage.java',
  },
  {
    concept: 'Polymorphism (Overloading & Runtime Dispatch)',
    classes: 'Overloaded sendMessage() for public/private/group; runtime Message reference in onMessageReceived(Message)',
    files: 'server/ChatWebSocketServer.java, handler/ClientHandler.java',
  },
  {
    concept: 'Exception Handling',
    classes: 'UserNotFoundException, DuplicateUsernameException, GroupNotFoundException, InvalidMessageException; try/catch/finally',
    files: 'exception/*.java, handler/ClientHandler.java, util/FileStorageManager.java',
  },
  {
    concept: 'Threading & Concurrency',
    classes: 'ClientHandler implements Runnable on ExecutorService; HistoryWriterThread + BlockingQueue; synchronized & ReentrantLock',
    files: 'handler/ClientHandler.java, util/HistoryWriterThread.java, util/FileStorageManager.java, server/ChatWebSocketServer.java',
  },
  {
    concept: 'File Handling (Persistence)',
    classes: 'BufferedWriter / FileWriter (append mode) & BufferedReader with try-with-resources',
    files: 'util/FileStorageManager.java (users.txt, history/*.txt)',
  },
  {
    concept: 'Collections & Streams',
    classes: 'ConcurrentHashMap, Set<String>, Deque<Message>, List<Message>, BlockingQueue<Message>, Comparator + Streams',
    files: 'server/ChatWebSocketServer.java, model/Group.java, util/FileStorageManager.java',
  },
  {
    concept: 'Event Handling',
    classes: 'ChatEventListener observer interface; WebSocket onOpen/onMessage/onClose/onError; DOM click/keypress/input',
    files: 'listener/ChatEventListener.java, server/ChatWebSocketServer.java, web/app.js',
  },
];

function roomKey(scope: ChatScope, target: string) {
  return `${scope}:${target.toLowerCase()}`;
}

export default function App() {
  const [view, setView] = useState<ActiveView>('chat');

  // WebSocket & Chat State
  const wsRef = useRef<WebSocket | null>(null);
  const [connected, setConnected] = useState(false);
  const [username, setUsername] = useState<string | null>(null);
  const [authInput, setAuthInput] = useState('');
  const [authMode, setAuthMode] = useState<'auto' | 'register'>('auto');
  const [authError, setAuthError] = useState<string | null>(null);

  const [onlineUsers, setOnlineUsers] = useState<string[]>([]);
  const [registeredUsers, setRegisteredUsers] = useState<string[]>([]);
  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [activeChat, setActiveChat] = useState<{ scope: ChatScope; target: string }>({
    scope: 'PUBLIC',
    target: 'public',
  });
  const [messagesByRoom, setMessagesByRoom] = useState<Record<string, ChatMessage[]>>({});
  const [unreadByRoom, setUnreadByRoom] = useState<Record<string, number>>({});
  const [typingText, setTypingText] = useState<string>('');
  const [toastError, setToastError] = useState<string | null>(null);

  // UI Inputs
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [composerText, setComposerText] = useState('');

  // Project Files Explorer State
  const [projectFiles, setProjectFiles] = useState<ProjectFile[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState<string>('pom.xml');
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activeChatRef = useRef(activeChat);
  activeChatRef.current = activeChat;
  const usernameRef = useRef(username);
  usernameRef.current = username;
  const typingTimerRef = useRef<number | null>(null);
  const isTypingSentRef = useRef(false);
  const incomingTypingTimerRef = useRef<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    fetch('/api/project-files')
      .then((res) => res.json())
      .then((data) => {
        if (Array.isArray(data.files) && data.files.length > 0) {
          setProjectFiles(data.files);
          setSelectedFilePath(data.files[0].path);
        }
      })
      .catch(() => {
        // Ignore if unavailable
      });

    return () => {
      if (wsRef.current) {
        wsRef.current.close();
      }
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messagesByRoom, activeChat]);

  function sendWs(payload: Record<string, unknown>) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(payload));
    } else {
      setToastError('WebSocket connection is closed.');
    }
  }

  function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = authInput.trim();
    if (!trimmed) {
      setAuthError('Please enter a username.');
      return;
    }
    setAuthError(null);

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      sendWs({ type: 'login', username: trimmed, mode: authMode });
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
      ws.send(JSON.stringify({ type: 'login', username: trimmed, mode: authMode }));
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        handleServerFrame(data);
      } catch {
        // ignore invalid frame
      }
    };

    ws.onclose = () => {
      setConnected(false);
    };

    ws.onerror = () => {
      setAuthError('Failed to connect to WebSocket server.');
    };
  }

  function handleServerFrame(data: any) {
    switch (data.type) {
      case 'login_success':
        setUsername(data.username);
        setOnlineUsers(data.onlineUsers || []);
        setRegisteredUsers(data.registeredUsers || []);
        setGroups(data.groups || []);
        setAuthError(null);
        setActiveChat({ scope: 'PUBLIC', target: 'public' });
        break;

      case 'presence_update':
        setOnlineUsers(data.onlineUsers || []);
        setRegisteredUsers(data.registeredUsers || []);
        break;

      case 'groups_update':
        setGroups(data.groups || []);
        break;

      case 'history': {
        const key = roomKey(data.scope as ChatScope, data.target);
        setMessagesByRoom((prev) => ({
          ...prev,
          [key]: data.messages || [],
        }));
        break;
      }

      case 'chat_message': {
        const msg = data as ChatMessage;
        const me = usernameRef.current || '';
        let scope: ChatScope = 'PUBLIC';
        let target = 'public';

        if (msg.messageType === 'PRIVATE') {
          scope = 'PRIVATE';
          target =
            msg.sender.toLowerCase() === me.toLowerCase()
              ? msg.recipient || ''
              : msg.sender;
        } else if (
          msg.messageType === 'GROUP' ||
          (msg.messageType === 'SYSTEM' && msg.targetScope === 'GROUP')
        ) {
          scope = 'GROUP';
          target = msg.groupName || msg.targetId || '';
        }

        const key = roomKey(scope, target);
        setMessagesByRoom((prev) => {
          const existing = prev[key] || [];
          if (existing.some((m) => m.id === msg.id)) return prev;
          const updated = [...existing, msg].sort((a, b) => a.timestamp - b.timestamp);
          return { ...prev, [key]: updated };
        });

        const cur = activeChatRef.current;
        const isCurrent =
          cur.scope === scope && cur.target.toLowerCase() === target.toLowerCase();
        if (!isCurrent) {
          setUnreadByRoom((prev) => ({
            ...prev,
            [key]: (prev[key] || 0) + 1,
          }));
        }
        break;
      }

      case 'typing': {
        const cur = activeChatRef.current;
        const matches =
          (data.scope === 'PUBLIC' && cur.scope === 'PUBLIC') ||
          (data.scope === 'PRIVATE' &&
            cur.scope === 'PRIVATE' &&
            data.sender.toLowerCase() === cur.target.toLowerCase()) ||
          (data.scope === 'GROUP' &&
            cur.scope === 'GROUP' &&
            data.target.toLowerCase() === cur.target.toLowerCase());

        if (!matches) return;
        if (incomingTypingTimerRef.current) {
          window.clearTimeout(incomingTypingTimerRef.current);
        }
        if (data.isTyping) {
          setTypingText(`${data.sender} is typing...`);
          incomingTypingTimerRef.current = window.setTimeout(() => {
            setTypingText('');
          }, 2500);
        } else {
          setTypingText('');
        }
        break;
      }

      case 'error':
        if (!usernameRef.current) {
          setAuthError(data.message);
        } else {
          setToastError(data.message);
          window.setTimeout(() => setToastError(null), 4000);
        }
        break;
    }
  }

  function openRoom(scope: ChatScope, target: string) {
    setActiveChat({ scope, target });
    setUnreadByRoom((prev) => ({ ...prev, [roomKey(scope, target)]: 0 }));
    setTypingText('');
    setSidebarOpen(false);
    sendWs({ type: 'get_history', scope, target });
  }

  function emitTyping(isTyping: boolean) {
    if (!username) return;
    if (isTypingSentRef.current !== isTyping) {
      isTypingSentRef.current = isTyping;
      sendWs({
        type: 'typing',
        scope: activeChat.scope,
        target: activeChat.target,
        isTyping,
      });
    }
    if (isTyping) {
      if (typingTimerRef.current) window.clearTimeout(typingTimerRef.current);
      typingTimerRef.current = window.setTimeout(() => emitTyping(false), 1800);
    }
  }

  function handleSendMessage() {
    const content = composerText.trim();
    if (!content) return;

    if (content.startsWith('/msg ')) {
      sendWs({ type: 'public_message', content });
    } else if (activeChat.scope === 'PUBLIC') {
      sendWs({ type: 'public_message', content });
    } else if (activeChat.scope === 'PRIVATE') {
      sendWs({ type: 'private_message', recipient: activeChat.target, content });
    } else if (activeChat.scope === 'GROUP') {
      sendWs({ type: 'group_message', groupName: activeChat.target, content });
    }

    setComposerText('');
    emitTyping(false);
  }

  function handleCreateGroup(e: React.FormEvent) {
    e.preventDefault();
    const name = newGroupName.trim();
    if (!name) return;
    sendWs({ type: 'create_group', groupName: name });
    setNewGroupName('');
    setShowCreateGroup(false);
    openRoom('GROUP', name);
  }

  function handleLogout() {
    if (wsRef.current) wsRef.current.close();
    wsRef.current = null;
    setUsername(null);
    setConnected(false);
    setMessagesByRoom({});
    setUnreadByRoom({});
  }

  const onlineSet = useMemo(
    () => new Set(onlineUsers.map((u) => u.toLowerCase())),
    [onlineUsers]
  );

  const visibleUsers = useMemo(() => {
    const me = (username || '').toLowerCase();
    const q = searchQuery.trim().toLowerCase();
    return Array.from(new Set([...onlineUsers, ...registeredUsers]))
      .filter((u) => u.toLowerCase() !== me && u.toLowerCase().includes(q))
      .sort((a, b) => {
        const aOn = onlineSet.has(a.toLowerCase()) ? 0 : 1;
        const bOn = onlineSet.has(b.toLowerCase()) ? 0 : 1;
        return aOn !== bOn ? aOn - bOn : a.localeCompare(b);
      });
  }, [onlineUsers, registeredUsers, username, searchQuery, onlineSet]);

  const visibleGroups = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, searchQuery]);

  const currentMessages = messagesByRoom[roomKey(activeChat.scope, activeChat.target)] || [];
  const activeGroupObj =
    activeChat.scope === 'GROUP'
      ? groups.find((g) => g.name.toLowerCase() === activeChat.target.toLowerCase())
      : null;

  const selectedFile = projectFiles.find((f) => f.path === selectedFilePath) || projectFiles[0];

  function copyFileContent(file: ProjectFile) {
    navigator.clipboard.writeText(file.content);
    setCopiedPath(file.path);
    window.setTimeout(() => setCopiedPath(null), 1800);
  }

  return (
    <div className="flex h-screen flex-col bg-[#efeae2] text-[#111b21]">
      {/* Top Bar (3-zone contract) */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-neutral-200 bg-white px-5">
        <span className="text-base font-bold tracking-tight text-[#008069] whitespace-nowrap shrink-0">
          PulseChat
        </span>

        <nav className="flex items-center gap-6 text-sm font-medium text-neutral-600">
          <button
            type="button"
            onClick={() => setView('chat')}
            className={`flex items-center gap-1.5 border-b-2 py-4 transition-colors whitespace-nowrap shrink-0 ${
              view === 'chat'
                ? 'border-[#008069] text-[#111b21] font-semibold'
                : 'border-transparent hover:text-[#111b21]'
            }`}
          >
            <MessageSquare className="h-4 w-4" />
            Live Chat
          </button>
          <button
            type="button"
            onClick={() => setView('source')}
            className={`flex items-center gap-1.5 border-b-2 py-4 transition-colors whitespace-nowrap shrink-0 ${
              view === 'source'
                ? 'border-[#008069] text-[#111b21] font-semibold'
                : 'border-transparent hover:text-[#111b21]'
            }`}
          >
            <Code2 className="h-4 w-4" />
            Java Source
          </button>
          <button
            type="button"
            onClick={() => setView('guide')}
            className={`flex items-center gap-1.5 border-b-2 py-4 transition-colors whitespace-nowrap shrink-0 ${
              view === 'guide'
                ? 'border-[#008069] text-[#111b21] font-semibold'
                : 'border-transparent hover:text-[#111b21]'
            }`}
          >
            <FolderTree className="h-4 w-4" />
            OOP &amp; Run Guide
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {username ? (
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded-md border border-neutral-200 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign out ({username})
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setView('chat')}
              className="rounded-md bg-[#008069] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#016c59] whitespace-nowrap shrink-0"
            >
              Connect
            </button>
          )}
        </div>
      </header>

      {/* VIEW 1: LIVE CHAT */}
      {view === 'chat' && (
        <div className="relative flex flex-1 overflow-hidden">
          {!username ? (
            <div className="flex flex-1 items-center justify-center bg-[#eae6df] p-4">
              <div className="w-full max-w-md rounded-xl border border-neutral-200 bg-white p-8 shadow-sm">
                <div className="mb-6 flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#008069] text-sm font-bold text-white">
                    PC
                  </div>
                  <div>
                    <h1 className="text-lg font-bold text-[#111b21]">Join Multi-User Chat</h1>
                    <p className="text-xs text-[#667781]">
                      Open multiple tabs to chat across Public, Private, and Group rooms.
                    </p>
                  </div>
                </div>

                <div className="mb-4 grid grid-cols-2 gap-1 rounded-lg bg-[#f0f2f5] p-1">
                  <button
                    type="button"
                    onClick={() => setAuthMode('auto')}
                    className={`rounded-md py-2 text-xs font-semibold transition ${
                      authMode === 'auto'
                        ? 'bg-white text-[#111b21] shadow-xs'
                        : 'text-[#667781] hover:text-[#111b21]'
                    }`}
                  >
                    Join / Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setAuthMode('register')}
                    className={`rounded-md py-2 text-xs font-semibold transition ${
                      authMode === 'register'
                        ? 'bg-white text-[#111b21] shadow-xs'
                        : 'text-[#667781] hover:text-[#111b21]'
                    }`}
                  >
                    New Account
                  </button>
                </div>

                <form onSubmit={handleLoginSubmit} className="space-y-3">
                  <div>
                    <label
                      htmlFor="react-username-input"
                      className="mb-1.5 block text-xs font-semibold text-[#111b21]"
                    >
                      Username
                    </label>
                    <input
                      id="react-username-input"
                      type="text"
                      value={authInput}
                      onChange={(e) => setAuthInput(e.target.value)}
                      placeholder="e.g. alice, bob, charlie"
                      maxLength={24}
                      autoFocus
                      className="w-full rounded-lg border border-neutral-300 px-3.5 py-2.5 text-sm outline-none focus:border-[#008069]"
                    />
                    <p className="mt-1.5 text-xs text-[#667781]">
                      2–24 characters. Duplicate online usernames are rejected.
                    </p>
                  </div>

                  {authError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700"
                    >
                      {authError}
                    </div>
                  )}

                  <button
                    type="submit"
                    className="w-full rounded-lg bg-[#008069] py-2.5 text-sm font-semibold text-white transition hover:bg-[#016c59]"
                  >
                    Enter Chat
                  </button>
                </form>
              </div>
            </div>
          ) : (
            <div className="mx-auto flex w-full max-w-[1600px] flex-1 overflow-hidden bg-white shadow-xs">
              {/* Left Sidebar */}
              <aside
                className={`${
                  sidebarOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
                } fixed inset-y-14 left-0 z-30 flex w-80 flex-col border-r border-neutral-200 bg-white transition-transform md:static`}
              >
                <div className="flex items-center justify-between border-b border-neutral-200 bg-[#f0f2f5] px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#008069] text-xs font-bold text-white">
                      {username.slice(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-sm font-bold leading-tight">{username}</div>
                      <div
                        className={`text-[11px] font-medium ${
                          connected ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {connected ? 'WebSocket Live' : 'Disconnected'}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSidebarOpen(false)}
                    className="rounded p-1 text-neutral-500 hover:bg-neutral-200 md:hidden"
                    aria-label="Close sidebar"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                <div className="border-b border-neutral-200 px-3 py-2.5">
                  <div className="flex items-center gap-2 rounded-lg bg-[#f0f2f5] px-3 py-1.5">
                    <Search className="h-3.5 w-3.5 text-[#667781]" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search users or groups..."
                      className="w-full bg-transparent text-xs outline-none"
                    />
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto py-2">
                  {/* Public Channel */}
                  <div className="px-4 py-1.5 text-xs font-semibold text-[#667781]">Channels</div>
                  <button
                    type="button"
                    onClick={() => openRoom('PUBLIC', 'public')}
                    className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-[#f5f6f6] ${
                      activeChat.scope === 'PUBLIC' ? 'bg-[#ebebeb]' : ''
                    }`}
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#008069] text-white">
                      <Hash className="h-4 w-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold">Public Room</span>
                        {(unreadByRoom['PUBLIC:public'] || 0) > 0 && (
                          <span className="rounded-full bg-[#008069] px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
                            {unreadByRoom['PUBLIC:public']}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-[#667781]">Everyone online</p>
                    </div>
                  </button>

                  {/* Groups */}
                  <div className="mt-4 flex items-center justify-between px-4 py-1.5">
                    <span className="text-xs font-semibold text-[#667781]">Groups</span>
                    <button
                      type="button"
                      onClick={() => setShowCreateGroup((s) => !s)}
                      className="flex items-center gap-1 rounded bg-[#e7f8f3] px-2 py-1 text-[11px] font-semibold text-[#008069] hover:bg-[#d2f2e8]"
                    >
                      <Plus className="h-3 w-3" /> New
                    </button>
                  </div>

                  {showCreateGroup && (
                    <form onSubmit={handleCreateGroup} className="flex gap-1.5 px-4 pb-2">
                      <input
                        type="text"
                        value={newGroupName}
                        onChange={(e) => setNewGroupName(e.target.value)}
                        placeholder="Group name"
                        maxLength={32}
                        className="flex-1 rounded-md border border-neutral-300 px-2.5 py-1.5 text-xs outline-none focus:border-[#008069]"
                      />
                      <button
                        type="submit"
                        className="rounded-md bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white"
                      >
                        Create
                      </button>
                    </form>
                  )}

                  {visibleGroups.length === 0 ? (
                    <p className="px-4 py-1.5 text-xs text-[#667781]">No groups created yet.</p>
                  ) : (
                    visibleGroups.map((grp) => {
                      const isMember = grp.members.some(
                        (m) => m.toLowerCase() === username.toLowerCase()
                      );
                      const isActive =
                        activeChat.scope === 'GROUP' &&
                        activeChat.target.toLowerCase() === grp.name.toLowerCase();
                      const unread = unreadByRoom[roomKey('GROUP', grp.name)] || 0;

                      return (
                        <div
                          key={grp.name}
                          onClick={() => isMember && openRoom('GROUP', grp.name)}
                          className={`flex items-center gap-3 px-4 py-2.5 transition ${
                            isMember ? 'cursor-pointer hover:bg-[#f5f6f6]' : ''
                          } ${isActive ? 'bg-[#ebebeb]' : ''}`}
                        >
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                            {grp.name.slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-semibold">{grp.name}</span>
                              {unread > 0 && (
                                <span className="rounded-full bg-[#008069] px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
                                  {unread}
                                </span>
                              )}
                            </div>
                            <p className="truncate text-xs text-[#667781] tabular-nums">
                              {grp.members.length} member(s)
                            </p>
                          </div>
                          {!isMember && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                sendWs({ type: 'join_group', groupName: grp.name });
                                openRoom('GROUP', grp.name);
                              }}
                              className="rounded border border-[#008069] px-2.5 py-1 text-[11px] font-semibold text-[#008069] hover:bg-[#e7f8f3]"
                            >
                              Join
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}

                  {/* Direct Messages */}
                  <div className="mt-4 flex items-center justify-between px-4 py-1.5">
                    <span className="text-xs font-semibold text-[#667781]">Direct Messages</span>
                    <span className="text-xs text-[#667781] tabular-nums">
                      {onlineUsers.length} online
                    </span>
                  </div>

                  {visibleUsers.length === 0 ? (
                    <p className="px-4 py-1.5 text-xs text-[#667781]">
                      Open another tab to sign in a second user.
                    </p>
                  ) : (
                    visibleUsers.map((user) => {
                      const isOnline = onlineSet.has(user.toLowerCase());
                      const isActive =
                        activeChat.scope === 'PRIVATE' &&
                        activeChat.target.toLowerCase() === user.toLowerCase();
                      const unread = unreadByRoom[roomKey('PRIVATE', user)] || 0;

                      return (
                        <button
                          key={user}
                          type="button"
                          onClick={() => openRoom('PRIVATE', user)}
                          className={`flex w-full items-center gap-3 px-4 py-2.5 text-left transition hover:bg-[#f5f6f6] ${
                            isActive ? 'bg-[#ebebeb]' : ''
                          }`}
                        >
                          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-neutral-200 text-xs font-bold text-neutral-800">
                            {user.slice(0, 2).toUpperCase()}
                            <span
                              className={`absolute right-0 bottom-0 h-2.5 w-2.5 rounded-full border-2 border-white ${
                                isOnline ? 'bg-emerald-600' : 'bg-neutral-400'
                              }`}
                            />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between">
                              <span className="truncate text-sm font-semibold">{user}</span>
                              {unread > 0 && (
                                <span className="rounded-full bg-[#008069] px-1.5 py-0.5 text-[11px] font-bold text-white tabular-nums">
                                  {unread}
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-[#667781]">
                              {isOnline ? 'Online' : 'Offline'}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </aside>

              {/* Main Conversation Pane */}
              <section className="flex min-w-0 flex-1 flex-col bg-[#efeae2]">
                <div className="flex h-16 items-center justify-between border-b border-neutral-200 bg-[#f0f2f5] px-5">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(true)}
                      className="rounded p-1.5 text-neutral-700 hover:bg-neutral-200 md:hidden"
                      aria-label="Open conversations"
                    >
                      <Menu className="h-5 w-5" />
                    </button>

                    <div
                      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
                        activeChat.scope === 'PUBLIC'
                          ? 'bg-[#008069]'
                          : activeChat.scope === 'GROUP'
                            ? 'bg-blue-600'
                            : 'bg-neutral-500'
                      }`}
                    >
                      {activeChat.scope === 'PUBLIC' ? (
                        <Hash className="h-4 w-4" />
                      ) : activeChat.scope === 'GROUP' ? (
                        <Users className="h-4 w-4" />
                      ) : (
                        activeChat.target.slice(0, 2).toUpperCase()
                      )}
                    </div>

                    <div className="min-w-0">
                      <h2 className="truncate text-sm font-bold text-[#111b21]">
                        {activeChat.scope === 'PUBLIC' ? 'Public Room' : activeChat.target}
                      </h2>
                      <p className="truncate text-xs text-[#667781]">
                        {activeChat.scope === 'PUBLIC'
                          ? `${onlineUsers.length} user(s) online`
                          : activeChat.scope === 'GROUP'
                            ? activeGroupObj
                              ? `${activeGroupObj.members.length} members: ${activeGroupObj.members.join(', ')}`
                              : 'Group chat'
                            : onlineSet.has(activeChat.target.toLowerCase())
                              ? 'Online · Direct Message'
                              : 'Offline · Saved history'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {typingText && (
                      <span className="text-xs font-medium italic text-[#008069]">
                        {typingText}
                      </span>
                    )}
                    {activeChat.scope === 'GROUP' && (
                      <button
                        type="button"
                        onClick={() => {
                          sendWs({ type: 'leave_group', groupName: activeChat.target });
                          openRoom('PUBLIC', 'public');
                        }}
                        className="rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        Leave Group
                      </button>
                    )}
                  </div>
                </div>

                {toastError && (
                  <div
                    role="alert"
                    className="mx-5 mt-3 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-medium text-red-700"
                  >
                    {toastError}
                  </div>
                )}

                <div className="flex-1 space-y-2 overflow-y-auto px-6 py-5">
                  {currentMessages.length === 0 ? (
                    <div className="mx-auto mt-16 max-w-sm rounded-lg bg-white/90 px-4 py-3 text-center text-xs text-[#667781] shadow-xs">
                      No messages in this conversation yet. Send a message or try{' '}
                      <code className="font-mono text-[#111b21]">/msg &lt;user&gt; &lt;text&gt;</code>.
                    </div>
                  ) : (
                    currentMessages.map((msg) => {
                      if (msg.messageType === 'SYSTEM') {
                        return (
                          <div key={msg.id} className="flex justify-center py-1">
                            <span className="rounded-lg bg-white/90 px-3 py-1 text-xs text-[#667781] shadow-2xs">
                              {msg.content} ·{' '}
                              <span className="font-mono text-[11px] tabular-nums">
                                {msg.formattedTime}
                              </span>
                            </span>
                          </div>
                        );
                      }

                      const isMine = msg.sender.toLowerCase() === username.toLowerCase();
                      return (
                        <div
                          key={msg.id}
                          className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[75%] rounded-lg px-3.5 py-2 shadow-2xs ${
                              isMine
                                ? 'rounded-tr-xs bg-[#d9fdd3]'
                                : 'rounded-tl-xs bg-white'
                            }`}
                          >
                            {!isMine && (
                              <div className="mb-0.5 text-xs font-bold text-[#008069]">
                                {msg.sender}
                              </div>
                            )}
                            <div className="whitespace-pre-wrap break-words text-sm text-[#111b21]">
                              {msg.content}
                            </div>
                            <div className="mt-1 flex justify-end">
                              <span className="font-mono text-[11px] text-[#667781] tabular-nums">
                                {msg.formattedTime}
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                <div className="flex items-center gap-2.5 border-t border-neutral-200 bg-[#f0f2f5] px-5 py-3">
                  <input
                    type="text"
                    value={composerText}
                    onChange={(e) => {
                      setComposerText(e.target.value);
                      emitTyping(e.target.value.trim().length > 0);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSendMessage();
                      }
                    }}
                    placeholder="Type a message or /msg <user> <text>..."
                    maxLength={2000}
                    className="flex-1 rounded-lg border border-white bg-white px-4 py-2.5 text-sm outline-none focus:border-[#008069]"
                  />
                  <button
                    type="button"
                    onClick={handleSendMessage}
                    className="flex items-center gap-1.5 rounded-lg bg-[#008069] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#016c59]"
                  >
                    <Send className="h-4 w-4" />
                    Send
                  </button>
                </div>
              </section>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: JAVA SOURCE EXPLORER */}
      {view === 'source' && (
        <div className="mx-auto flex w-full max-w-7xl flex-1 overflow-hidden p-4">
          <div className="flex flex-1 overflow-hidden rounded-xl border border-neutral-200 bg-white">
            <aside className="w-72 shrink-0 overflow-y-auto border-r border-neutral-200 bg-neutral-50 p-3">
              <div className="mb-2 px-2 text-xs font-semibold text-neutral-500">
                Project Files ({projectFiles.length})
              </div>
              <div className="space-y-0.5">
                {projectFiles.map((file) => (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedFilePath(file.path)}
                    className={`flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs font-medium transition ${
                      selectedFile?.path === file.path
                        ? 'bg-[#008069] text-white'
                        : 'text-neutral-700 hover:bg-neutral-200/70'
                    }`}
                  >
                    <FileCode2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate font-mono">{file.path}</span>
                  </button>
                ))}
              </div>
            </aside>

            <div className="flex min-w-0 flex-1 flex-col">
              {selectedFile && (
                <>
                  <div className="flex items-center justify-between border-b border-neutral-200 bg-white px-5 py-3">
                    <span className="font-mono text-xs font-semibold text-neutral-800">
                      {selectedFile.path}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyFileContent(selectedFile)}
                      className="flex items-center gap-1.5 rounded-md border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-neutral-700 hover:bg-neutral-50"
                    >
                      {copiedPath === selectedFile.path ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          Copy File
                        </>
                      )}
                    </button>
                  </div>
                  <pre className="flex-1 overflow-auto bg-[#0f172a] p-5 font-mono text-xs leading-relaxed text-slate-100">
                    <code>{selectedFile.content}</code>
                  </pre>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: OOP MAPPING & RUN GUIDE */}
      {view === 'guide' && (
        <div className="flex-1 overflow-y-auto bg-[#f7f8fa] p-6">
          <div className="mx-auto max-w-5xl space-y-6">
            <section className="rounded-xl border border-neutral-200 bg-white p-6">
              <h1 className="text-xl font-bold text-[#111b21]">
                Java 17 &amp; Maven Build Instructions
              </h1>
              <p className="mt-1 text-sm text-[#667781]">
                Run the pure Java backend (`org.java_websocket` + `com.sun.net.httpserver`) locally
                with Maven:
              </p>
              <pre className="mt-4 overflow-x-auto rounded-lg bg-[#0f172a] p-4 font-mono text-xs text-slate-100">
{`mvn compile exec:java
# Static HTTP Server : http://localhost:8080
# WebSocket Server   : ws://localhost:8081`}
              </pre>
            </section>

            <section className="rounded-xl border border-neutral-200 bg-white p-6">
              <h2 className="mb-4 text-base font-bold text-[#111b21]">
                OOP Concepts Mapping Table (Viva &amp; Report)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-neutral-200 bg-neutral-50 text-neutral-600">
                      <th className="px-4 py-2.5 font-semibold">OOP Concept</th>
                      <th className="px-4 py-2.5 font-semibold">Classes / Implementation</th>
                      <th className="px-4 py-2.5 font-semibold">Source File(s)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-200">
                    {OOP_MAPPING.map((row) => (
                      <tr key={row.concept} className="hover:bg-neutral-50">
                        <td className="px-4 py-3 font-semibold text-[#111b21]">{row.concept}</td>
                        <td className="px-4 py-3 text-neutral-700">{row.classes}</td>
                        <td className="px-4 py-3 font-mono text-neutral-600">{row.files}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="rounded-xl border border-neutral-200 bg-white p-6">
              <h2 className="mb-3 text-base font-bold text-[#111b21]">
                Sample End-to-End Test Scenario (3 Users + Persistence Across Restart)
              </h2>
              <ol className="list-decimal space-y-2 pl-5 text-sm text-neutral-700">
                <li>
                  Start the server with <code className="font-mono">mvn compile exec:java</code> and
                  open three browser tabs at <code className="font-mono">http://localhost:8080</code>.
                </li>
                <li>
                  Sign in as <strong>alice</strong>, <strong>bob</strong>, and <strong>charlie</strong>.
                  Verify the online users list updates live across all three tabs, and trying a
                  second tab with <strong>alice</strong> raises a duplicate-username error.
                </li>
                <li>
                  Send public messages in <strong>Public Room</strong>, then have <strong>alice</strong>{' '}
                  send a private message to <strong>bob</strong> via{' '}
                  <code className="font-mono">/msg bob Hey Bob!</code> (verify <strong>charlie</strong>{' '}
                  does not receive it).
                </li>
                <li>
                  Have <strong>alice</strong> create group <strong>devs</strong>, <strong>bob</strong>{' '}
                  click Join, and exchange group messages (verify <strong>charlie</strong> cannot
                  read or post until joining).
                </li>
                <li>
                  Stop the server (<code className="font-mono">Ctrl+C</code>), restart with{' '}
                  <code className="font-mono">mvn compile exec:java</code>, sign back in as{' '}
                  <strong>alice</strong> and <strong>bob</strong>, and verify public, private, and{' '}
                  <strong>devs</strong> group history all reload from <code className="font-mono">history/*.txt</code>.
                </li>
              </ol>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
