const mongoose = require('mongoose');
const QueueEvent = require('../models/QueueEvent');
const ChatMessage = require('../models/ChatMessage');
const Interaction = require('../models/Interaction');
const DJLounge = require('../models/DJLounge');
const { loungeTimelineTypes } = require('../models/enums');
const { createErrorRecord } = require('../utils/safeLogger');

const COLLECTIONS = ['queueEvents', 'chatMessages', 'interactions', 'timelineEntries'];

class BatchedWriteBuffer {
  constructor(options = {}) {
    this.models = {
      queueEvents: options.QueueEventModel || QueueEvent,
      chatMessages: options.ChatMessageModel || ChatMessage,
      interactions: options.InteractionModel || Interaction,
      timelineEntries: options.DJLoungeModel || DJLounge,
    };
    this.intervalMs = options.intervalMs || 1500;
    this.maxBatchSize = options.maxBatchSize || 50;
    this.logger = options.logger || console;
    this.pending = this.createEmptyBatch();
    this.timer = null;
    this.flushPromise = null;
    this.flushRequested = false;
  }

  createEmptyBatch() {
    return {
      queueEvents: [],
      chatMessages: [],
      interactions: [],
      timelineEntries: [],
    };
  }

  pendingCount() {
    return COLLECTIONS.reduce((count, collection) => count + this.pending[collection].length, 0);
  }

  start() {
    if (this.timer) {
      return;
    }
    this.timer = setInterval(() => this.triggerFlush(), this.intervalMs);
    this.timer.unref();
  }

  async stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }

    while (this.pendingCount() > 0 || this.flushPromise) {
      if (this.flushPromise) {
        await this.flushPromise;
      } else {
        await this.flush();
      }
    }
  }

  enqueueQueueEvent(event) {
    return this.enqueue('queueEvents', event);
  }

  enqueueChatMessage(message) {
    return this.enqueue('chatMessages', message);
  }

  enqueueInteraction(interaction) {
    return this.enqueue('interactions', interaction);
  }

  enqueueTimelineEntry({ lounge, actor, track, type, occurredAt, metadata }) {
    if (!mongoose.isValidObjectId(lounge) || !loungeTimelineTypes.includes(type)) {
      throw new TypeError('A valid lounge ID and timeline event type are required');
    }
    if (actor !== undefined && !mongoose.isValidObjectId(actor)) {
      throw new TypeError('Timeline actor must be a valid user ID');
    }
    if (track !== undefined && !mongoose.isValidObjectId(track)) {
      throw new TypeError('Timeline track must be a valid track ID');
    }
    const happenedAt = occurredAt === undefined ? new Date() : new Date(occurredAt);
    if (!Number.isFinite(happenedAt.getTime())) {
      throw new TypeError('Timeline occurrence time must be a valid date');
    }

    const entry = {
      _id: new mongoose.Types.ObjectId(),
      type,
      occurredAt: happenedAt,
    };
    if (actor !== undefined) entry.actor = actor;
    if (track !== undefined) entry.track = track;
    if (metadata !== undefined) entry.metadata = metadata;

    this.pending.timelineEntries.push({ lounge: String(lounge), entry });
    if (this.pendingCount() >= this.maxBatchSize) {
      this.triggerFlush();
    }
    return String(entry._id);
  }

  enqueue(collection, value) {
    const Model = this.models[collection];
    const document = new Model(value);
    const validationError = document.validateSync();
    if (validationError) {
      throw validationError;
    }

    this.pending[collection].push(document);
    if (this.pendingCount() >= this.maxBatchSize) {
      this.triggerFlush();
    }
    return String(document._id);
  }

  triggerFlush() {
    this.flush().catch((error) => {
      this.logger.error(JSON.stringify(createErrorRecord(
        'batched_event_flush_failed',
        { operation: 'flush' },
        error,
      )));
    });
  }

  flush() {
    if (this.flushPromise) {
      this.flushRequested = true;
      return this.flushPromise;
    }

    const batch = this.pending;
    this.pending = this.createEmptyBatch();
    if (COLLECTIONS.every((collection) => batch[collection].length === 0)) {
      return Promise.resolve();
    }

    this.flushPromise = this.persistBatch(batch).catch((error) => {
      for (const collection of COLLECTIONS) {
        this.pending[collection] = batch[collection].concat(this.pending[collection]);
      }
      throw error;
    }).finally(() => {
      this.flushPromise = null;
      if (this.flushRequested) {
        this.flushRequested = false;
        this.triggerFlush();
      }
    });

    return this.flushPromise;
  }

  async persistBatch(batch) {
    for (const collection of COLLECTIONS) {
      const documents = batch[collection];
      if (documents.length === 0) {
        continue;
      }

      if (collection === 'timelineEntries') {
        const operations = documents.map(({ lounge, entry }) => ({
          updateOne: {
            filter: { _id: lounge },
            update: { $addToSet: { timeline: entry } },
          },
        }));
        await this.models[collection].bulkWrite(operations, { ordered: true });
        continue;
      }

      const operations = documents.map((document) => {
        const value = document.toObject({
          depopulate: true,
          minimize: false,
          versionKey: false,
        });
        delete value._id;
        return {
          updateOne: {
            filter: { _id: document._id },
            update: { $setOnInsert: value },
            upsert: true,
          },
        };
      });

      await this.models[collection].bulkWrite(operations, { ordered: true });
    }
  }
}

const writeBuffer = new BatchedWriteBuffer();

module.exports = { BatchedWriteBuffer, writeBuffer };
