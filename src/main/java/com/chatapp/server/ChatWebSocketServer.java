package com.chatapp.server;

import com.chatapp.exception.DuplicateUsernameException;
import com.chatapp.exception.GroupNotFoundException;
import com.chatapp.exception.InvalidMessageException;
import com.chatapp.exception.UserNotFoundException;
import com.chatapp.handler.ClientHandler;
import com.chatapp.listener.ChatEventListener;
import com.chatapp.model.Group;
import com.chatapp.model.GroupMessage;
import com.chatapp.model.Message;
import com.chatapp.model.PrivateMessage;
import com.chatapp.model.PublicMessage;
import com.chatapp.model.SystemMessage;
import com.chatapp.model.User;
import com.chatapp.util.FileStorageManager;
import com.chatapp.util.HistoryWriterThread;
import com.chatapp.util.JsonUtil;
import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import java.net.InetSocketAddress;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.stream.Collectors;

/**
 * OOP Concept:
 * - Event Handling: WebSocket callbacks (onOpen, onMessage, onClose, onError) + Observer pattern (implements ChatEventListener)
 * - Polymorphism: Overloaded sendMessage() methods + runtime polymorphic Message.deliver(this)
 * - Collections: ConcurrentHashMap for online users & groups, Deque<Message> for in-memory cache, BlockingQueue<Message> for disk log writer
 * - Threading: ExecutorService running one ClientHandler per connection + dedicated HistoryWriterThread
 */
public class ChatWebSocketServer extends WebSocketServer implements ChatEventListener {

    private static final int MAX_CACHE_PER_ROOM = 200;

    // Collections: ConcurrentHashMap<String, ClientHandler> for active online users
    private final ConcurrentHashMap<String, ClientHandler> onlineUsers = new ConcurrentHashMap<>();
    // Maps WebSocket connections to their dedicated ClientHandler Runnable
    private final ConcurrentHashMap<WebSocket, ClientHandler> connectionHandlers = new ConcurrentHashMap<>();
    // All registered users (loaded from users.txt + new registrations)
    private final ConcurrentHashMap<String, User> registeredUsers = new ConcurrentHashMap<>();
    // Collections: ConcurrentHashMap<String, Group> with Set<String> members
    private final ConcurrentHashMap<String, Group> groups = new ConcurrentHashMap<>();
    // Collections: Deque<Message> in-memory recent history cache per room key
    private final ConcurrentHashMap<String, Deque<Message>> historyCache = new ConcurrentHashMap<>();

    private final FileStorageManager storageManager;
    private final BlockingQueue<Message> writeQueue = new LinkedBlockingQueue<>();
    private final HistoryWriterThread historyWriter;
    private final Thread writerThread;
    private final ExecutorService clientExecutor = Executors.newCachedThreadPool();

    public ChatWebSocketServer(int port, FileStorageManager storageManager) {
        super(new InetSocketAddress(port));
        this.storageManager = storageManager;

        // Restore registered users and persisted groups on startup
        this.registeredUsers.putAll(storageManager.loadUsers());
        this.groups.putAll(storageManager.loadGroups());

        // Preload public chat history into in-memory Deque<Message>
        preloadHistory("public");

        // Start dedicated background disk writer thread
        this.historyWriter = new HistoryWriterThread(writeQueue, storageManager);
        this.writerThread = new Thread(historyWriter, "History-Disk-Writer");
        this.writerThread.setDaemon(false);
        this.writerThread.start();
    }

    private void preloadHistory(String historyKey) {
        List<Message> fromDisk = storageManager.loadHistory(historyKey);
        Deque<Message> deque = new ArrayDeque<>();
        int start = Math.max(0, fromDisk.size() - MAX_CACHE_PER_ROOM);
        for (int i = start; i < fromDisk.size(); i++) {
            deque.addLast(fromDisk.get(i));
        }
        historyCache.put(historyKey, deque);
    }

    // =========================================================================
    // WebSocket Lifecycle Callbacks (onOpen, onMessage, onClose, onError)
    // =========================================================================

    @Override
    public void onOpen(WebSocket conn, ClientHandshake handshake) {
        ClientHandler handler = new ClientHandler(conn, this, this);
        connectionHandlers.put(conn, handler);
        clientExecutor.submit(handler);
        System.out.println("[WebSocket] Client connected: " + conn.getRemoteSocketAddress());
    }

    @Override
    public void onMessage(WebSocket conn, String message) {
        ClientHandler handler = connectionHandlers.get(conn);
        if (handler != null) {
            handler.enqueueMessage(message);
        }
    }

    @Override
    public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        ClientHandler handler = connectionHandlers.remove(conn);
        if (handler != null) {
            handler.stop();
        }
        System.out.println("[WebSocket] Client disconnected: " + conn.getRemoteSocketAddress());
    }

    @Override
    public void onError(WebSocket conn, Exception ex) {
        System.err.println("[WebSocket] Error on connection "
                + (conn != null ? conn.getRemoteSocketAddress() : "server")
                + ": " + ex.getMessage());
        if (conn != null) {
            ClientHandler handler = connectionHandlers.get(conn);
            if (handler != null) {
                handler.sendError("SOCKET_ERROR", "WebSocket error: " + ex.getMessage());
            }
        }
    }

    @Override
    public void onStart() {
        System.out.println("[ChatWebSocketServer] WebSocket server listening on ws://localhost:" + getPort());
    }

    // =========================================================================
    // ChatEventListener Implementation (Observer Pattern)
    // =========================================================================

    @Override
    public void onUserJoined(User user) {
        broadcastPresenceUpdate();
        Message joinNotice = new SystemMessage(user.getUsername() + " joined the chat.");
        onMessageReceived(joinNotice);
    }

    @Override
    public void onUserLeft(User user) {
        broadcastPresenceUpdate();
        Message leaveNotice = new SystemMessage(user.getUsername() + " left the chat.");
        onMessageReceived(leaveNotice);
    }

    /**
     * OOP Concept: Runtime Polymorphism.
     * Accepts any Message subclass via a Message reference, caches it in Deque<Message>,
     * queues it for disk persistence, and calls message.deliver(this) polymorphically.
     */
    @Override
    public void onMessageReceived(Message message) {
        cacheMessage(message);
        historyWriter.enqueue(message);
        // Runtime polymorphism: invokes the overridden deliver() on PublicMessage, PrivateMessage, GroupMessage, or SystemMessage
        message.deliver(this);
    }

    // =========================================================================
    // Polymorphism: Overloaded sendMessage() Methods
    // =========================================================================

    /**
     * Overloaded #1: Send a Public message to everyone.
     */
    public void sendMessage(String sender, String content) throws InvalidMessageException {
        if (content == null || content.isBlank()) {
            throw new InvalidMessageException("Message content cannot be empty.");
        }
        if (content.length() > 2000) {
            throw new InvalidMessageException("Message exceeds 2000 character limit.");
        }
        Message msg = new PublicMessage(sender, content);
        onMessageReceived(msg);
    }

    /**
     * Overloaded #2: Send a Private 1-on-1 message to a specific recipient.
     */
    public void sendMessage(String sender, String recipient, String content)
            throws InvalidMessageException, UserNotFoundException {
        if (recipient == null || recipient.isBlank()) {
            throw new InvalidMessageException("Recipient username is required.");
        }
        if (content == null || content.isBlank()) {
            throw new InvalidMessageException("Message content cannot be empty.");
        }
        User targetUser = registeredUsers.get(recipient.toLowerCase());
        if (targetUser == null) {
            throw new UserNotFoundException(recipient);
        }
        Message msg = new PrivateMessage(sender, targetUser.getUsername(), content);
        onMessageReceived(msg);
    }

    /**
     * Overloaded #3: Send a Group message to members of a specific group.
     */
    public void sendMessage(String sender, String groupName, String content, boolean isGroup)
            throws InvalidMessageException, GroupNotFoundException {
        if (!isGroup) {
            try {
                sendMessage(sender, groupName, content);
                return;
            } catch (UserNotFoundException e) {
                throw new InvalidMessageException(e.getMessage());
            }
        }
        if (groupName == null || groupName.isBlank()) {
            throw new InvalidMessageException("Group name is required.");
        }
        if (content == null || content.isBlank()) {
            throw new InvalidMessageException("Message content cannot be empty.");
        }
        Group group = groups.get(groupName.toLowerCase());
        if (group == null) {
            throw new GroupNotFoundException(groupName);
        }
        if (!group.hasMember(sender)) {
            throw new InvalidMessageException("You must join group '" + group.getName() + "' before sending messages.");
        }
        Message msg = new GroupMessage(sender, group.getName(), content);
        onMessageReceived(msg);
    }

    // =========================================================================
    // User Registration / Authentication & Presence (Synchronized Thread Safety)
    // =========================================================================

    public synchronized User registerOrLoginUser(String rawUsername, String mode, ClientHandler handler)
            throws DuplicateUsernameException, InvalidMessageException {
        if (rawUsername == null || rawUsername.isBlank()) {
            throw new InvalidMessageException("Username cannot be empty.");
        }
        String username = rawUsername.trim();
        if (!username.matches("^[a-zA-Z0-9_.-]{2,24}$")) {
            throw new InvalidMessageException(
                    "Username must be 2-24 characters (letters, numbers, '_', '-', '.').");
        }
        if ("system".equalsIgnoreCase(username)) {
            throw new DuplicateUsernameException(username);
        }

        String key = username.toLowerCase();

        // Prevent duplicate simultaneous logins under the same username
        if (onlineUsers.containsKey(key)) {
            throw new DuplicateUsernameException(username);
        }

        User existing = registeredUsers.get(key);
        if ("register".equalsIgnoreCase(mode) && existing != null) {
            throw new DuplicateUsernameException(username);
        }

        User user;
        if (existing == null) {
            user = new User(username, System.currentTimeMillis());
            registeredUsers.put(key, user);
            storageManager.saveUser(user);
        } else {
            user = existing;
        }

        user.setOnline(true);
        onlineUsers.put(key, handler);
        return user;
    }

    public void removeOnlineUser(String username, ClientHandler handler) {
        String key = username.toLowerCase();
        onlineUsers.remove(key, handler);
        User user = registeredUsers.get(key);
        if (user != null) {
            user.setOnline(false);
        }
    }

    // =========================================================================
    // Group Management
    // =========================================================================

    public synchronized Group createGroup(String rawGroupName, String creator) throws InvalidMessageException {
        if (rawGroupName == null || rawGroupName.isBlank()) {
            throw new InvalidMessageException("Group name cannot be empty.");
        }
        String groupName = rawGroupName.trim();
        if (!groupName.matches("^[a-zA-Z0-9_\\- ]{2,32}$")) {
            throw new InvalidMessageException("Group name must be 2-32 alphanumeric characters.");
        }
        String key = groupName.toLowerCase();
        if (groups.containsKey(key)) {
            throw new InvalidMessageException("Group '" + groupName + "' already exists.");
        }
        Group group = new Group(groupName, creator, System.currentTimeMillis());
        groups.put(key, group);
        storageManager.saveGroups(groups);
        broadcastGroupUpdate();

        onMessageReceived(new SystemMessage(creator + " created group '" + group.getName() + "'.", "GROUP", group.getName()));
        return group;
    }

    public synchronized Group joinGroup(String groupName, String username)
            throws GroupNotFoundException, InvalidMessageException {
        if (groupName == null || groupName.isBlank()) {
            throw new InvalidMessageException("Group name is required.");
        }
        Group group = groups.get(groupName.toLowerCase());
        if (group == null) {
            throw new GroupNotFoundException(groupName);
        }
        boolean added = group.addMember(username);
        if (added) {
            storageManager.saveGroups(groups);
            broadcastGroupUpdate();
            onMessageReceived(new SystemMessage(username + " joined '" + group.getName() + "'.", "GROUP", group.getName()));
        }
        return group;
    }

    public synchronized void leaveGroup(String groupName, String username)
            throws GroupNotFoundException, InvalidMessageException {
        if (groupName == null || groupName.isBlank()) {
            throw new InvalidMessageException("Group name is required.");
        }
        Group group = groups.get(groupName.toLowerCase());
        if (group == null) {
            throw new GroupNotFoundException(groupName);
        }
        boolean removed = group.removeMember(username);
        if (!removed) {
            throw new InvalidMessageException("You are not a member of group '" + group.getName() + "'.");
        }
        storageManager.saveGroups(groups);
        broadcastGroupUpdate();
        onMessageReceived(new SystemMessage(username + " left '" + group.getName() + "'.", "GROUP", group.getName()));
    }

    // =========================================================================
    // Delivery & History Retrieval
    // =========================================================================

    public void broadcastToAll(String jsonPayload) {
        for (ClientHandler client : onlineUsers.values()) {
            client.sendJson(jsonPayload);
        }
    }

    public void sendToUser(String username, String jsonPayload) {
        ClientHandler target = onlineUsers.get(username.toLowerCase());
        if (target != null) {
            target.sendJson(jsonPayload);
        }
    }

    public void sendToGroup(String groupName, String jsonPayload) {
        Group group = groups.get(groupName.toLowerCase());
        if (group == null) {
            return;
        }
        for (String member : group.getMembers()) {
            sendToUser(member, jsonPayload);
        }
    }

    public void broadcastTyping(String sender, String scope, String target, boolean isTyping) {
        Map<String, Object> typingPayload = new LinkedHashMap<>();
        typingPayload.put("type", "typing");
        typingPayload.put("sender", sender);
        typingPayload.put("scope", scope);
        typingPayload.put("target", target);
        typingPayload.put("isTyping", isTyping);
        String json = JsonUtil.toJson(typingPayload);

        if ("PRIVATE".equalsIgnoreCase(scope)) {
            sendToUser(target, json);
        } else if ("GROUP".equalsIgnoreCase(scope)) {
            Group group = groups.get(target.toLowerCase());
            if (group != null && group.hasMember(sender)) {
                for (String member : group.getMembers()) {
                    if (!member.equalsIgnoreCase(sender)) {
                        sendToUser(member, json);
                    }
                }
            }
        } else {
            for (Map.Entry<String, ClientHandler> entry : onlineUsers.entrySet()) {
                if (!entry.getKey().equalsIgnoreCase(sender)) {
                    entry.getValue().sendJson(json);
                }
            }
        }
    }

    public List<Message> getHistoryValidated(String scope, String target, String requester)
            throws InvalidMessageException, UserNotFoundException, GroupNotFoundException {
        if ("PRIVATE".equalsIgnoreCase(scope)) {
            if (!registeredUsers.containsKey(target.toLowerCase())) {
                throw new UserNotFoundException(target);
            }
        } else if ("GROUP".equalsIgnoreCase(scope)) {
            Group group = groups.get(target.toLowerCase());
            if (group == null) {
                throw new GroupNotFoundException(target);
            }
            if (!group.hasMember(requester)) {
                throw new InvalidMessageException("Join group '" + group.getName() + "' to view its history.");
            }
        }
        return getHistory(scope, target, requester);
    }

    public List<Message> getHistory(String scope, String target, String requester) {
        String historyKey;
        if ("PRIVATE".equalsIgnoreCase(scope)) {
            historyKey = PrivateMessage.buildConversationKey(requester, target);
        } else if ("GROUP".equalsIgnoreCase(scope)) {
            historyKey = "group_" + target.toLowerCase();
        } else {
            historyKey = "public";
        }

        // Load from file if not yet cached in memory, then sort chronologically using Comparator + Stream
        Deque<Message> deque = historyCache.computeIfAbsent(historyKey, key -> {
            List<Message> diskMessages = storageManager.loadHistory(key);
            Deque<Message> loaded = new ArrayDeque<>();
            int start = Math.max(0, diskMessages.size() - MAX_CACHE_PER_ROOM);
            for (int i = start; i < diskMessages.size(); i++) {
                loaded.addLast(diskMessages.get(i));
            }
            return loaded;
        });

        synchronized (deque) {
            return deque.stream()
                    .sorted(Comparator.comparingLong(Message::getTimestamp))
                    .collect(Collectors.toList());
        }
    }

    private void cacheMessage(Message message) {
        Deque<Message> deque = historyCache.computeIfAbsent(message.getHistoryKey(), k -> new ArrayDeque<>());
        synchronized (deque) {
            deque.addLast(message);
            while (deque.size() > MAX_CACHE_PER_ROOM) {
                deque.removeFirst();
            }
        }
    }

    // =========================================================================
    // Presence & Group Snapshot Helpers
    // =========================================================================

    public List<String> getOnlineUsernames() {
        return onlineUsers.values().stream()
                .map(ClientHandler::getCurrentUser)
                .filter(u -> u != null)
                .map(User::getUsername)
                .sorted(String.CASE_INSENSITIVE_ORDER)
                .collect(Collectors.toList());
    }

    public List<String> getRegisteredUsernames() {
        return registeredUsers.values().stream()
                .map(User::getUsername)
                .sorted(String.CASE_INSENSITIVE_ORDER)
                .collect(Collectors.toList());
    }

    public List<Map<String, Object>> getGroupsSnapshotForClient() {
        List<Map<String, Object>> list = new ArrayList<>();
        groups.values().stream()
                .sorted(Comparator.comparing(Group::getName, String.CASE_INSENSITIVE_ORDER))
                .forEach(group -> {
                    Map<String, Object> item = new LinkedHashMap<>();
                    item.put("name", group.getName());
                    item.put("createdBy", group.getCreatedBy());
                    item.put("members", new ArrayList<>(group.getMembers()));
                    list.add(item);
                });
        return list;
    }

    private void broadcastPresenceUpdate() {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "presence_update");
        payload.put("onlineUsers", getOnlineUsernames());
        payload.put("registeredUsers", getRegisteredUsernames());
        broadcastToAll(JsonUtil.toJson(payload));
    }

    private void broadcastGroupUpdate() {
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("type", "groups_update");
        payload.put("groups", getGroupsSnapshotForClient());
        broadcastToAll(JsonUtil.toJson(payload));
    }

    public void shutdownGracefully() {
        try {
            historyWriter.shutdown();
            writerThread.join(2000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        clientExecutor.shutdownNow();
        try {
            stop(1000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
