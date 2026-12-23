import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { StorageModule } from './storage.module';
import { StorageService } from './storage.service';

describe('StorageModule', () => {
  async function compileWith(publicEndpoint: string): Promise<StorageService> {
    const module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
      ],
    })
      .overrideProvider(storageConfig.KEY)
      .useValue({ ...storageConfig(), publicEndpoint })
      .compile();
    return module.get(StorageService);
  }

  it('should sign client URLs for the public endpoint and worker URLs for the internal one', async () => {
    const storage = await compileWith('https://cdn.example.com');

    const publicUrl = await storage.signPublicReadUrl('videos/a/source', {
      expiresIn: 60,
    });
    const partUrl = await storage.signPartUrl('videos/a/source', 'up', 1, 60);
    const internalUrl = await storage.signInternalReadUrl(
      'videos/a/source',
      60,
    );

    expect(new URL(publicUrl).origin).toBe('https://cdn.example.com');
    expect(new URL(partUrl).origin).toBe('https://cdn.example.com');
    expect(new URL(internalUrl).origin).toBe(storageConfig().endpoint);
  });
});
