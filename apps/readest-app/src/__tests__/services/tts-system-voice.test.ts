import { beforeEach, describe, expect, test, vi } from 'vitest';

// KLib Reader: Android's system voices written to WAV and read through the
// buffered client (KLib's speed-up) instead of spoken at Android's own rate.

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
}));
vi.mock('@tauri-apps/api/core', () => ({ invoke: h.invoke }));

import {
  SystemVoiceProvider,
  rangesToBoundaries,
  wavFrameCount,
} from '@/services/tts/providers/system';

// A mono 16-bit PCM WAV of `frames` samples.
const wav = (frames: number, sampleRate = 24000): ArrayBuffer => {
  const view = new DataView(new ArrayBuffer(44 + frames * 2));
  const text = (pos: number, value: string) =>
    [...value].forEach((c, i) => view.setUint8(pos + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + frames * 2, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, frames * 2, true);
  return view.buffer;
};

const toBase64 = (buffer: ArrayBuffer) => Buffer.from(buffer).toString('base64');

const VOICES = [
  { id: 'en-us-x-iol-local', name: 'en-us-x-iol-local', lang: 'en-US' },
  { id: 'pt-PT', name: 'pt-PT', lang: 'pt-PT' },
];

const answer = (cmd: string, args?: Record<string, unknown>) => {
  if (cmd === 'plugin:native-tts|init') return { success: true };
  if (cmd === 'plugin:native-tts|get_all_voices') return { voices: VOICES };
  if (cmd === 'plugin:native-tts|system_voice_synthesize') {
    return { wav: toBase64(wav(2400)), sampleRate: 24000, ranges: [], args };
  }
  return undefined;
};

beforeEach(() => {
  h.invoke.mockReset();
  h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) =>
    answer(cmd, args),
  );
});

describe('WAV helpers', () => {
  test('counts the sample frames in a WAV file', () => {
    expect(wavFrameCount(wav(4800))).toBe(4800);
    expect(wavFrameCount(new ArrayBuffer(8))).toBe(0);
  });

  test('word ranges become Edge-style boundaries, each lasting until the next word', () => {
    const text = 'Hello there, Alice.';
    // [start, end, frame] as Android reports them, out of order.
    const boundaries = rangesToBoundaries(
      text,
      [
        [13, 18, 12000],
        [0, 5, 0],
        [6, 11, 4800],
      ],
      24000,
      24000,
    );
    expect(boundaries).toEqual([
      { offset: 0, duration: 2_000_000, text: 'Hello' },
      { offset: 2_000_000, duration: 3_000_000, text: 'there' },
      { offset: 5_000_000, duration: 5_000_000, text: 'Alice' },
    ]);
  });

  test('no sample rate means no word timings', () => {
    expect(rangesToBoundaries('Hi', [[0, 2, 0]], 0, 100)).toEqual([]);
  });
});

describe('SystemVoiceProvider', () => {
  test('keeps the native engine name, so saved voices carry over', () => {
    expect(new SystemVoiceProvider().id).toBe('native-tts');
  });

  test('init lists the system voices after a test sentence writes audio', async () => {
    const provider = new SystemVoiceProvider();
    expect(await provider.init()).toBe(true);
    expect(await provider.getAllVoices()).toEqual(VOICES);
    expect(h.invoke).toHaveBeenCalledWith(
      'plugin:native-tts|system_voice_synthesize',
      expect.objectContaining({ text: expect.any(String) }),
    );
  });

  test('init fails when the engine cannot write audio to a file', async () => {
    h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'plugin:native-tts|system_voice_synthesize') throw new Error('not supported');
      return answer(cmd, args);
    });
    expect(await new SystemVoiceProvider().init()).toBe(false);
  });

  test('synthesizes at the voice pace: no rate sent, the WAV and word timings come back', async () => {
    h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) =>
      cmd === 'plugin:native-tts|system_voice_synthesize'
        ? { wav: toBase64(wav(24000)), sampleRate: 24000, ranges: [[0, 5, 0]] }
        : answer(cmd, args),
    );
    const provider = new SystemVoiceProvider();
    const result = await provider.synthesize(
      { lang: 'en-US', text: 'Hello', voice: 'en-us-x-iol-local', pitch: 1.1 },
      new AbortController().signal,
    );
    const call = h.invoke.mock.calls.find(
      ([cmd]) => cmd === 'plugin:native-tts|system_voice_synthesize',
    )!;
    expect(call[1]).toEqual({
      id: expect.any(String),
      voice: 'en-us-x-iol-local',
      lang: 'en-US',
      pitch: 1.1,
      text: 'Hello',
    });
    expect(result.audio.byteLength).toBe(44 + 48000);
    expect(result.boundaries).toEqual([{ offset: 0, duration: 10_000_000, text: 'Hello' }]);
  });

  test('a withdrawn sentence is cancelled on the device and rejects as aborted', async () => {
    let finish: (value: unknown) => void = () => {};
    h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === 'plugin:native-tts|system_voice_synthesize') {
        return new Promise((resolve) => (finish = resolve));
      }
      return answer(cmd, args);
    });
    const controller = new AbortController();
    const pending = new SystemVoiceProvider().synthesize(
      { lang: 'en-US', text: 'Hello', voice: '', pitch: 1 },
      controller.signal,
    );
    await Promise.resolve();
    controller.abort();
    finish({ cancelled: true });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    const synthId = h.invoke.mock.calls.find(
      ([cmd]) => cmd === 'plugin:native-tts|system_voice_synthesize',
    )![1].id;
    expect(h.invoke).toHaveBeenCalledWith('plugin:native-tts|system_voice_cancel', {
      id: synthId,
    });
  });

  test('an engine failure is an error, not a silent skip', async () => {
    h.invoke.mockImplementation(async (cmd: string, args?: Record<string, unknown>) =>
      cmd === 'plugin:native-tts|system_voice_synthesize' ? {} : answer(cmd, args),
    );
    await expect(
      new SystemVoiceProvider().synthesize(
        { lang: 'en-US', text: 'Hello', voice: '', pitch: 1 },
        new AbortController().signal,
      ),
    ).rejects.toThrow(/system voice/i);
  });
});
