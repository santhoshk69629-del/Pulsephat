package com.chatapp.util;

import com.chatapp.model.Group;
import com.chatapp.model.Message;
import com.chatapp.model.PrivateMessage;
import com.chatapp.model.User;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.FileReader;
import java.io.FileWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.locks.ReentrantLock;
import java.util.stream.Collectors;

/**
 * OOP Concept: File Handling, Thread Safety (ReentrantLock & synchronized), & Collections/Streams.
 * Persists registered users in users.txt, groups in history/groups.txt, and chat history in:
 *   - history/public.txt
 *   - history/private_<userA>_<userB>.txt
 *   - history/group_<name>.txt
 */
public class FileStorageManager {

    private static final String USERS_FILE = "users.txt";
    private static final String HISTORY_DIR = "history";
    private static final String GROUPS_FILE = HISTORY_DIR + File.separator + "groups.txt";

    // ReentrantLock ensures thread-safe disk access across concurrent readers and the writer thread
    private final ReentrantLock fileLock = new ReentrantLock();

    public FileStorageManager() {
        ensureDirectories();
    }

    private void ensureDirectories() {
        File dir = new File(HISTORY_DIR);
        if (!dir.exists()) {
            dir.mkdirs();
        }
    }

    /**
     * Loads all previously registered users from users.txt using BufferedReader and try-with-resources.
     */
    public Map<String, User> loadUsers() {
        Map<String, User> users = new ConcurrentHashMap<>();
        File file = new File(USERS_FILE);
        if (!file.exists()) {
            return users;
        }

        fileLock.lock();
        try (BufferedReader reader = new BufferedReader(new FileReader(file, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) {
                    continue;
                }
                String[] parts = line.split("\\|", 2);
                String username = parts[0].trim();
                long createdAt = (parts.length > 1) ? parseLongSafe(parts[1], System.currentTimeMillis()) : System.currentTimeMillis();
                if (!username.isEmpty()) {
                    users.put(username.toLowerCase(), new User(username, createdAt));
                }
            }
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Error loading users.txt: " + e.getMessage());
        } finally {
            fileLock.unlock();
        }
        return users;
    }

    /**
     * Appends a newly registered user to users.txt using BufferedWriter/FileWriter in append mode.
     */
    public synchronized void saveUser(User user) {
        fileLock.lock();
        try (BufferedWriter writer = new BufferedWriter(new FileWriter(USERS_FILE, StandardCharsets.UTF_8, true))) {
            writer.write(user.getUsername() + "|" + user.getCreatedAt());
            writer.newLine();
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Error saving user to users.txt: " + e.getMessage());
        } finally {
            fileLock.unlock();
        }
    }

    /**
     * Persists all groups and their membership lists to history/groups.txt so groups survive server restarts.
     */
    public void saveGroups(Map<String, Group> groups) {
        ensureDirectories();
        fileLock.lock();
        try (BufferedWriter writer = new BufferedWriter(new FileWriter(GROUPS_FILE, StandardCharsets.UTF_8, false))) {
            for (Group group : groups.values()) {
                String membersJoined = String.join(",", group.getMembers());
                writer.write(group.getName() + "|" + group.getCreatedBy() + "|" + group.getCreatedAt() + "|" + membersJoined);
                writer.newLine();
            }
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Error saving groups.txt: " + e.getMessage());
        } finally {
            fileLock.unlock();
        }
    }

    /**
     * Loads persisted groups and memberships from history/groups.txt on server startup.
     */
    public Map<String, Group> loadGroups() {
        Map<String, Group> groups = new ConcurrentHashMap<>();
        File file = new File(GROUPS_FILE);
        if (!file.exists()) {
            return groups;
        }

        fileLock.lock();
        try (BufferedReader reader = new BufferedReader(new FileReader(file, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) {
                    continue;
                }
                String[] parts = line.split("\\|", 4);
                if (parts.length >= 3) {
                    String name = parts[0].trim();
                    String createdBy = parts[1].trim();
                    long createdAt = parseLongSafe(parts[2], System.currentTimeMillis());
                    Group group = new Group(name, createdBy, createdAt);
                    if (parts.length == 4 && !parts[3].isBlank()) {
                        for (String member : parts[3].split(",")) {
                            String trimmed = member.trim();
                            if (!trimmed.isEmpty()) {
                                group.addMember(trimmed);
                            }
                        }
                    }
                    groups.put(name.toLowerCase(), group);
                }
            }
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Error loading groups.txt: " + e.getMessage());
        } finally {
            fileLock.unlock();
        }
        return groups;
    }

    /**
     * Appends a single Message record to its corresponding history file using BufferedWriter/FileWriter (append=true).
     */
    public void appendMessage(Message message) {
        ensureDirectories();
        String filePath = resolveHistoryFilePath(message.getHistoryKey());
        fileLock.lock();
        try (BufferedWriter writer = new BufferedWriter(new FileWriter(filePath, StandardCharsets.UTF_8, true))) {
            writer.write(message.toJson());
            writer.newLine();
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Failed to persist message to " + filePath + ": " + e.getMessage());
        } finally {
            fileLock.unlock();
        }
    }

    /**
     * Reads history for a given historyKey (e.g., "public", "private_alice_bob", "group_devs")
     * using BufferedReader and sorts chronologically using Comparator + Java Streams.
     */
    public List<Message> loadHistory(String historyKey) {
        String filePath = resolveHistoryFilePath(historyKey);
        File file = new File(filePath);
        List<Message> messages = new ArrayList<>();
        if (!file.exists()) {
            return messages;
        }

        fileLock.lock();
        try (BufferedReader reader = new BufferedReader(new FileReader(file, StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) {
                line = line.trim();
                if (line.isEmpty()) {
                    continue;
                }
                try {
                    Map<String, Object> map = JsonUtil.parseObject(line);
                    messages.add(Message.fromJsonMap(map));
                } catch (Exception parseEx) {
                    System.err.println("[FileStorageManager] Skipping malformed history line in " + filePath);
                }
            }
        } catch (IOException e) {
            System.err.println("[FileStorageManager] Error reading history from " + filePath + ": " + e.getMessage());
        } finally {
            fileLock.unlock();
        }

        // Collections & Streams: sort history chronologically by timestamp using Comparator
        return messages.stream()
                .sorted(Comparator.comparingLong(Message::getTimestamp))
                .collect(Collectors.toList());
    }

    public List<Message> loadPrivateHistory(String userA, String userB) {
        return loadHistory(PrivateMessage.buildConversationKey(userA, userB));
    }

    public List<Message> loadGroupHistory(String groupName) {
        return loadHistory("group_" + groupName.toLowerCase());
    }

    public String resolveHistoryFilePath(String historyKey) {
        String safeName = sanitizeFilename(historyKey);
        return HISTORY_DIR + File.separator + safeName + ".txt";
    }

    private String sanitizeFilename(String raw) {
        if (raw == null || raw.isBlank()) {
            return "public";
        }
        return raw.toLowerCase().replaceAll("[^a-z0-9_\\-]", "_");
    }

    private long parseLongSafe(String value, long fallback) {
        try {
            return Long.parseLong(value.trim());
        } catch (NumberFormatException e) {
            return fallback;
        }
    }
}
