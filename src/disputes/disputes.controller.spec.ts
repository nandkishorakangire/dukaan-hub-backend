import { DisputesController } from './disputes.controller';

function build() {
  const disputes = { adminList: jest.fn(), getById: jest.fn(), create: jest.fn(), update: jest.fn(), addEvidence: jest.fn() };
  const audit = { log: jest.fn() };
  const uploads = { save: jest.fn() };
  const controller = new DisputesController(disputes as any, audit as any, uploads as any);
  return { controller, disputes, audit, uploads };
}

describe('DisputesController', () => {
  it('creates dispute and logs audit', async () => {
    const { controller, disputes, audit } = build();
    disputes.create.mockResolvedValue({ id: 'd1' });
    const user = { id: 'u1', name: 'Admin' } as any;

    await controller.create(user, { order_id: 'o1', amount: 10 } as any);

    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'dispute.create', entityType: 'dispute', entityId: 'd1' }));
  });

  it('uploads evidence, enforces service policy path, and logs audit', async () => {
    const { controller, disputes, audit, uploads } = build();
    uploads.save.mockResolvedValue({ url: 'https://cdn/x.pdf', original_name: 'x.pdf', mime_type: 'application/pdf', filename: 'x.pdf', size: 100 });
    disputes.addEvidence.mockResolvedValue({ id: 'd1', evidence: [] });
    const user = { id: 'u1', name: 'Admin', role: 'admin', roles: ['admin'] } as any;
    await controller.uploadEvidence(user, 'd1', { originalname: 'x.pdf', mimetype: 'application/pdf' } as any, { title: 'Doc' });
    expect(disputes.addEvidence).toHaveBeenCalledWith('d1', expect.objectContaining({ type: 'pdf', url: 'https://cdn/x.pdf' }), user);
    expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'dispute.evidence.upload', entityId: 'd1' }));
  });

  it('uploads image evidence as image type', async () => {
    const { controller, disputes, uploads } = build();
    uploads.save.mockResolvedValue({ url: 'https://cdn/x.png', original_name: 'x.png', mime_type: 'image/png', filename: 'x.png', size: 100 });
    disputes.addEvidence.mockResolvedValue({ id: 'd1', evidence: [] });
    const user = { id: 'u1', name: 'Admin', role: 'admin', roles: ['admin'] } as any;
    await controller.uploadEvidence(user, 'd1', { originalname: 'x.png', mimetype: 'image/png' } as any, { title: 'Photo' });
    expect(disputes.addEvidence).toHaveBeenCalledWith('d1', expect.objectContaining({ type: 'image', url: 'https://cdn/x.png' }), user);
  });

  it('rejects upload when file missing', async () => {
    const { controller } = build();
    await expect(controller.uploadEvidence({ id: 'u1' } as any, 'd1', undefined as any, {})).rejects.toThrow('file is required');
  });
});
