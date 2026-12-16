import { OutboxService } from './outbox.service';

function build(rows: any[] = []) {
  const db: any = {
    findMany: jest.fn().mockResolvedValue(rows),
    updateOne: jest.fn().mockResolvedValue({}),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    create: jest.fn().mockResolvedValue({}),
  };
  const realtime: any = {
    emitOrderUpdate: jest.fn(),
    emitNotification: jest.fn(),
  };
  const service = new OutboxService(db, realtime);
  return { service, db, realtime };
}

describe('OutboxService', () => {
  it('enqueues through tx client delegate when present', async () => {
    const { service } = build();
    const tx: any = { outboxEvent: { create: jest.fn().mockResolvedValue({}) } };
    await service.enqueueOrderChanged(tx, { id: 'o1' }, ['u1'], []);
    expect(tx.outboxEvent.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ event_type: 'order.changed', aggregate_type: 'order', aggregate_id: 'o1', status: 'pending' }),
    });
  });

  it('enqueues through DbAdapter when no tx delegate exists', async () => {
    const { service, db } = build();
    await service.enqueue(db, 'order.changed', 'order', 'o1', { hello: 'world' });
    expect(db.create).toHaveBeenCalledWith('outboxEvent', {
      data: expect.objectContaining({ event_type: 'order.changed', aggregate_id: 'o1' }),
    });
  });

  it('relays pending order.changed rows and marks them sent', async () => {
    const row = {
      id: 'e1',
      event_type: 'order.changed',
      aggregate_id: 'o1',
      attempts: 0,
      payload: {
        order: { id: 'o1', status: 'confirmed' },
        participants: ['u1'],
        notifications: [{ user_id: 'u2', payload: { type: 'order:new' } }],
      },
    };
    const { service, db, realtime } = build([row]);
    const result = await service.processBatch();
    expect(result).toEqual({ processed: 1, failed: 0 });
    expect(realtime.emitOrderUpdate).toHaveBeenCalledWith('o1', row.payload.order, ['u1']);
    expect(realtime.emitNotification).toHaveBeenCalledWith('u2', { type: 'order:new' });
    expect(db.updateOne).toHaveBeenCalledWith('outboxEvent', {
      where: { id: 'e1' },
      data: expect.objectContaining({ status: 'sent' }),
    });
  });

  it('keeps failed rows pending with attempt count for retry', async () => {
    const row = { id: 'e2', event_type: 'unknown.thing', aggregate_id: 'x', attempts: 0, payload: {} };
    const { service, db } = build([row]);
    const result = await service.processBatch();
    expect(result).toEqual({ processed: 0, failed: 1 });
    expect(db.updateOne).toHaveBeenCalledWith('outboxEvent', {
      where: { id: 'e2' },
      data: expect.objectContaining({ status: 'pending', attempts: 1 }),
    });
  });
});
