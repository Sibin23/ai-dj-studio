process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/ai-dj-studio-tests';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-with-more-than-32-characters';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-with-more-than-32-characters';
process.env.LLM_API_KEY = 'test-llm-key';
process.env.PORT = '3000';
process.env.CORS_ORIGIN = 'http://localhost:5173';

const { validateTrackPayload } = require('../src/controllers/trackController');

const validPayload = {
  title: 'Valid sample',
  artists: ['Sample artist'],
  acoustic: { bpm: 120, camelot: '8A', energy: 0, valence: 1 },
};

describe('admin track metadata validation', () => {
  test('accepts inclusive energy and valence bounds with a positive BPM', () => {
    expect(validateTrackPayload(validPayload)).toBeNull();
  });

  test.each([
    ['zero BPM', { ...validPayload, acoustic: { ...validPayload.acoustic, bpm: 0 } }],
    ['non-finite BPM', { ...validPayload, acoustic: { ...validPayload.acoustic, bpm: Infinity } }],
    ['unsupported Camelot key', { ...validPayload, acoustic: { ...validPayload.acoustic, camelot: '13A' } }],
    ['lower energy overflow', { ...validPayload, acoustic: { ...validPayload.acoustic, energy: -0.01 } }],
    ['upper energy overflow', { ...validPayload, acoustic: { ...validPayload.acoustic, energy: 1.01 } }],
    ['lower valence overflow', { ...validPayload, acoustic: { ...validPayload.acoustic, valence: -0.01 } }],
    ['upper valence overflow', { ...validPayload, acoustic: { ...validPayload.acoustic, valence: 1.01 } }],
    ['extra acoustic field', { ...validPayload, acoustic: { ...validPayload.acoustic, key: 'C' } }],
    ['extra top-level field', { ...validPayload, isAdmin: true }],
  ])('rejects %s', (_reason, payload) => {
    expect(validateTrackPayload(payload)).toEqual(expect.any(String));
  });
});
