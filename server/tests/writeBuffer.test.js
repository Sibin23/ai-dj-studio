process.env.MONGODB_URI = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = process.env.JWT_ACCESS_SECRET || 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = process.env.JWT_REFRESH_SECRET || 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = process.env.LLM_API_KEY || 'test-llm-key';
process.env.PORT = process.env.PORT || '3000';
process.env.CORS_ORIGIN = process.env.CORS_ORIGIN || 'http://localhost:5173';

const mongoose = require('mongoose');
const QueueEvent = require('../src/models/QueueEvent');
const ChatMessage = require('../src/models/ChatMessage');
const Interaction = require('../src/models/Interaction');
const DJLounge = require('../src/models/DJLounge');
const { BatchedWriteBuffer } = require('../src/state/writeBuffer');

const objectId = () => new mongoose.Types.ObjectId().toString();

afterEach(() => {
  jest.restoreAllMocks();
});

describe('batched event persistence', () => {
  test('validates session play, completion, like, and co-listener interaction records', () => {
    for (const type of ['play', 'completion', 'like', 'co_listen']) {
      const interaction = new Interaction({
        user: objectId(),
        lounge: objectId(),
        track: objectId(),
        coListeners: [objectId()],
        type,
      });
      expect(interaction.validateSync()).toBeUndefined();
    }

    const invalidInteraction = new Interaction({
      user: objectId(),
      lounge: objectId(),
      track: objectId(),
      type: 'streamed',
    });
    expect(invalidInteraction.validateSync()).toBeDefined();
  });

  test('writes queue events, chat messages, and votes in threshold-sized batches', async () => {
    const queueWrite = jest.spyOn(QueueEvent, 'bulkWrite').mockResolvedValue({});
    const chatWrite = jest.spyOn(ChatMessage, 'bulkWrite').mockResolvedValue({});
    const interactionWrite = jest.spyOn(Interaction, 'bulkWrite').mockResolvedValue({});
    const buffer = new BatchedWriteBuffer({
      QueueEventModel: QueueEvent,
      ChatMessageModel: ChatMessage,
      InteractionModel: Interaction,
      maxBatchSize: 3,
      intervalMs: 1500,
    });

    buffer.enqueueQueueEvent({
      lounge: objectId(),
      track: objectId(),
      actor: objectId(),
      type: 'added',
      position: 0,
    });
    buffer.enqueueChatMessage({
      lounge: objectId(),
      sender: objectId(),
      message: 'A batched message',
    });
    expect(queueWrite).not.toHaveBeenCalled();
    expect(chatWrite).not.toHaveBeenCalled();

    buffer.enqueueInteraction({
      user: objectId(),
      lounge: objectId(),
      track: objectId(),
      type: 'vote',
    });
    await buffer.flush();

    expect(queueWrite).toHaveBeenCalledTimes(1);
    expect(chatWrite).toHaveBeenCalledTimes(1);
    expect(interactionWrite).toHaveBeenCalledTimes(1);
    for (const write of [queueWrite, chatWrite, interactionWrite]) {
      expect(write.mock.calls[0][0]).toHaveLength(1);
      expect(write.mock.calls[0][0][0].updateOne.upsert).toBe(true);
    }
  });

  test('keeps failed records queued and safely retries with the same IDs', async () => {
    const queueWrite = jest.spyOn(QueueEvent, 'bulkWrite')
      .mockRejectedValueOnce(new Error('temporary database failure'))
      .mockResolvedValue({});
    const buffer = new BatchedWriteBuffer({
      QueueEventModel: QueueEvent,
      ChatMessageModel: ChatMessage,
      InteractionModel: Interaction,
    });
    buffer.enqueueQueueEvent({
      lounge: objectId(),
      track: objectId(),
      actor: objectId(),
      type: 'started',
    });

    await expect(buffer.flush()).rejects.toThrow('temporary database failure');
    expect(buffer.pendingCount()).toBe(1);
    await buffer.flush();

    expect(queueWrite).toHaveBeenCalledTimes(2);
    expect(queueWrite.mock.calls[0][0][0].updateOne.filter._id)
      .toEqual(queueWrite.mock.calls[1][0][0].updateOne.filter._id);
  });

  test('batches timeline entries as idempotent lounge updates', async () => {
    const loungeWrite = jest.spyOn(DJLounge, 'bulkWrite').mockResolvedValue({});
    const loungeId = objectId();
    const trackId = objectId();
    const actorId = objectId();
    const buffer = new BatchedWriteBuffer({ DJLoungeModel: DJLounge });

    const entryId = buffer.enqueueTimelineEntry({
      lounge: loungeId,
      track: trackId,
      actor: actorId,
      type: 'track_started',
    });
    await buffer.flush();

    expect(loungeWrite).toHaveBeenCalledTimes(1);
    const operation = loungeWrite.mock.calls[0][0][0].updateOne;
    expect(String(operation.filter._id)).toBe(loungeId);
    expect(String(operation.update.$addToSet.timeline._id)).toBe(entryId);
    expect(String(operation.update.$addToSet.timeline.track)).toBe(trackId);
    expect(operation.update.$addToSet.timeline.type).toBe('track_started');
  });

  test('retries failed timeline batches with stable embedded event IDs', async () => {
    const loungeWrite = jest.spyOn(DJLounge, 'bulkWrite')
      .mockRejectedValueOnce(new Error('temporary database failure'))
      .mockResolvedValue({});
    const buffer = new BatchedWriteBuffer({ DJLoungeModel: DJLounge });
    const entryId = buffer.enqueueTimelineEntry({
      lounge: objectId(),
      track: objectId(),
      actor: objectId(),
      type: 'track_started',
    });

    await expect(buffer.flush()).rejects.toThrow('temporary database failure');
    expect(buffer.pendingCount()).toBe(1);
    await buffer.flush();

    expect(String(
      loungeWrite.mock.calls[0][0][0].updateOne.update.$addToSet.timeline._id,
    )).toBe(entryId);
    expect(String(
      loungeWrite.mock.calls[1][0][0].updateOne.update.$addToSet.timeline._id,
    )).toBe(entryId);
  });
});
