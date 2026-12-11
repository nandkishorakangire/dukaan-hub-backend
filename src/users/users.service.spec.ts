import { UsersService } from './users.service';

function buildService() {
  const repo: any = {
    findByIdSelect: jest.fn(),
    updateUserWithSessionRevocation: jest.fn(),
    updateById: jest.fn(),
  };
  const service = new UsersService(repo as any, {} as any, {} as any, { resolvePublicAssetUrl: jest.fn() } as any);
  return { service, repo };
}

describe('UsersService.adminUpdate', () => {
  it('revokes refresh tokens when disabling a user', async () => {
    const { service, repo } = buildService();
    repo.findByIdSelect.mockResolvedValue({ id: 'u1', role: 'buyer' });
    repo.updateUserWithSessionRevocation.mockResolvedValue([{ count: 2 }, { id: 'u1', is_disabled: true }]);

    const result = await service.adminUpdate('u1', { is_disabled: true } as any);

    expect(repo.updateUserWithSessionRevocation).toHaveBeenCalledWith('u1', expect.objectContaining({ is_disabled: true }));
    expect(repo.updateById).not.toHaveBeenCalled();
    expect(result).toEqual({ id: 'u1', is_disabled: true });
  });

  it('updates user without revoking tokens when not disabling', async () => {
    const { service, repo } = buildService();
    repo.findByIdSelect.mockResolvedValue({ id: 'u1', role: 'buyer' });
    repo.updateById.mockResolvedValue({ id: 'u1', name: 'New Name' });

    const result = await service.adminUpdate('u1', { name: 'New Name' } as any);

    expect(repo.updateUserWithSessionRevocation).not.toHaveBeenCalled();
    expect(repo.updateById).toHaveBeenCalled();
    expect(result).toEqual({ id: 'u1', name: 'New Name' });
  });
});