// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { POST } from '../app/api/reviews/route';

const store = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn(), insert: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  from: () => ({ insert: store.insert }),
  storage: { from: () => ({ upload: store.upload, remove: store.remove,
    getPublicUrl: (path: string) => ({ data: { publicUrl: '/storage/' + path } }) }) }
}) }));
beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fixture.invalid'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture');
  vi.clearAllMocks();
  store.insert.mockResolvedValue({ error: null }); store.upload.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());
const id = '12345678-1234-4123-8123-123456789abc';
function review(images: Blob[]) {
  const data = new FormData();
  data.set('id', id); data.set('category', 'コシヒカリ'); data.set('comment', 'おいしい');
  for (const image of images) data.append('image', image, 'photo.jpg');
  return POST(new Request('http://localhost/api/reviews', { method: 'POST', body: data }));
}
const jpeg = new Blob([new Uint8Array([255,216,255,224])], { type: 'image/jpeg' });
it('accepts one optional photo and stores only public review fields', async () => {
  expect((await review([jpeg])).ok).toBe(true);
  expect(store.insert).toHaveBeenCalledWith({ id, category: 'コシヒカリ', comment: 'おいしい', name: '匿名', images: [expect.stringMatching(/^\/storage\//)] });
  expect((await review([jpeg, jpeg])).status).toBe(400);
  expect((await review([new Blob(['invalid'], { type: 'image/jpeg' })])).status).toBe(400);
  expect(store.insert).toHaveBeenCalledTimes(1);
});
it('cleans up the extra uploaded image when an accepted post is retried', async () => {
  store.insert.mockResolvedValue({ error: { code: '23505' } });
  expect((await review([jpeg])).ok).toBe(true);
  expect(store.remove).toHaveBeenCalledWith([store.upload.mock.calls[0][0]]);
});
