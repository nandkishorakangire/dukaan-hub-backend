import { ServerUtilitiesService } from './server-utilities.service';

function buildService() {
  return new ServerUtilitiesService(
    { get: () => undefined } as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    undefined,
    undefined,
  );
}

describe('ServerUtilitiesService file browser', () => {
  it('lists the application directory without node_modules/.git', async () => {
    const service = buildService();
    const result: any = await service.listFiles('');
    const names = result.entries.map((e: any) => e.name);
    expect(names).toContain('package.json');
    expect(names).not.toContain('node_modules');
    expect(names).not.toContain('.git');
  });

  it('rejects traversal outside the application directory', async () => {
    const service = buildService();
    await expect(service.listFiles('../')).rejects.toThrow('outside the application directory');
    await expect(service.readTextFile('../../etc/passwd')).rejects.toThrow('outside the application directory');
  });

  it('denies secret files and views allowed text files', async () => {
    const service = buildService();
    await expect(service.readTextFile('.env.example')).rejects.toThrow('not allowed');
    const content: any = await service.readTextFile('package.json');
    expect(content.path).toBe('package.json');
    expect(content.content).toContain('"name"');
  });
});
