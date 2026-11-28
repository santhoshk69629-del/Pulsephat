package com.chatapp.util;

import com.chatapp.model.Message;

import java.util.concurrent.BlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * OOP Concept: Threading (Dedicated Writer Thread + BlockingQueue).
 * Continuously drains Message objects from a BlockingQueue and writes them to disk
 * asynchronously so WebSocket I/O threads never block on file operations.
 */
public class HistoryWriterThread implements Runnable {

    private final BlockingQueue<Message> queue;
    private final FileStorageManager storageManager;
    private volatile boolean running = true;

    public HistoryWriterThread(BlockingQueue<Message> queue, FileStorageManager storageManager) {
        this.queue = queue;
        this.storageManager = storageManager;
    }

    public void enqueue(Message message) {
        if (message != null && running) {
            queue.offer(message);
        }
    }

    public void shutdown() {
        running = false;
    }

    @Override
    public void run() {
        System.out.println("[HistoryWriterThread] Dedicated disk-writer thread started.");
        try {
            while (running || !queue.isEmpty()) {
                Message message = queue.poll(500, TimeUnit.MILLISECONDS);
                if (message != null) {
                    storageManager.appendMessage(message);
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } finally {
            // Flush any remaining queued messages before exiting
            Message remaining;
            while ((remaining = queue.poll()) != null) {
                storageManager.appendMessage(remaining);
            }
            System.out.println("[HistoryWriterThread] Disk-writer thread stopped cleanly.");
        }
    }
}
