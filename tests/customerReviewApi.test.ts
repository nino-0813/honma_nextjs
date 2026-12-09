// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GET, POST } from '../app/api/reviews/route';

const store = vi.hoisted(() => ({ upload: vi.fn(), remove: vi.fn(), insert: vi.fn(), getUser: vi.fn(), rpc: vi.fn() }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: { getUser: store.getUser }, rpc: store.rpc,
  from: () => ({ insert: store.insert }),
  storage: { from: () => ({ upload: store.upload, remove: store.remove }) }
}) }));
beforeEach(() => {
  vi.stubEnv('SUPABASE_URL', 'https://fixture.invalid'); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'fixture');
  vi.clearAllMocks();
  store.getUser.mockResolvedValue({ data: { user: { id: 'purchaser' } }, error: null });
  store.rpc.mockResolvedValue({ data: true, error: null });
  store.insert.mockResolvedValue({ error: null }); store.upload.mockResolvedValue({ error: null });
});
afterEach(() => vi.unstubAllEnvs());
const id = '12345678-1234-4123-8123-123456789abc';
function review(images: Blob[], authorization?: string) {
  const data = new FormData();
  data.set('id', id); data.set('category', 'コシヒカリ'); data.set('comment', 'おいしい');
  for (const image of images) data.append('image', image, 'photo.jpg');
  const headers = authorization ? { Authorization: authorization } : undefined;
  return POST(new Request('http://localhost/api/reviews', { method: 'POST', body: data, headers }));
}
const jpeg = new Blob([new Uint8Array([255,216,255,224])], { type: 'image/jpeg' });
const bearer = 'Bearer customer-token';

it('requires a verified account and a paid purchase before touching any review data', async () => {
  expect((await review([jpeg])).status).toBe(401);
  expect(store.getUser).not.toHaveBeenCalled();
  store.getUser.mockResolvedValueOnce({ data: { user: null }, error: new Error('expired') });
  expect((await review([jpeg], bearer)).status).toBe(401);
  store.getUser.mockResolvedValueOnce({ data: { user: { id: 'anon', is_anonymous: true } }, error: null });
  expect((await review([jpeg], bearer)).status).toBe(401);
  expect(store.rpc).not.toHaveBeenCalled();
  store.rpc.mockResolvedValueOnce({ data: false, error: null });
  expect((await review([jpeg], bearer)).status).toBe(403);
  store.rpc.mockResolvedValueOnce({ data: null, error: { code: 'PGRST202' } });
  expect((await review([jpeg], bearer)).status).toBe(503);
  expect(store.upload).not.toHaveBeenCalled();
  expect(store.insert).not.toHaveBeenCalled();
});

it('uses the verified identity for the uncached posting eligibility check', async () => {
  const response = await GET(new Request('http://localhost/api/reviews', { headers: { Authorization: bearer } }));
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(store.getUser).toHaveBeenCalledWith('customer-token');
  expect(store.rpc).toHaveBeenCalledWith('can_write_customer_review', { customer_id: 'purchaser' });
});

it('accepts one optional photo and stores only public review fields', async () => {
  expect((await review([jpeg], bearer)).ok).toBe(true);
  expect(store.insert).toHaveBeenCalledWith({ id, category: 'コシヒカリ', comment: 'おいしい', name: '匿名', product_name: null, images: [expect.stringMatching(/^review-images\//)] });
  expect((await review([jpeg, jpeg], bearer)).status).toBe(400);
  expect((await review([new Blob(['invalid'], { type: 'image/jpeg' })], bearer)).status).toBe(400);
  expect(store.insert).toHaveBeenCalledTimes(1);
});
it('cleans up the extra uploaded image when an accepted post is retried', async () => {
  store.insert.mockResolvedValue({ error: { code: '23505' } });
  expect((await review([jpeg], bearer)).ok).toBe(true);
  expect(store.remove).toHaveBeenCalledWith([store.upload.mock.calls[0][0]]);
});
