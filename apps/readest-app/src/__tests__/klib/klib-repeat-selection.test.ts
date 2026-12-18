import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { speakOnRepeat, type KLibRepeatSpeaker } from '@/app/reader/utils/klibRepeatSelection';
import {
  ALL_ANNOTATION_TOOL_TYPES,
  DEFAULT_ANNOTATION_TOOLBAR_ITEMS,
} from '@/utils/annotationToolbar';
import { annotationToolButtons } from '@/app/reader/components/annotator/AnnotationTools';

type Speaker = KLibRepeatSpeaker & {
  state: string;
  speak: ReturnType<typeof vi.fn>;
  end: () => void;
};

const speaker = (): Speaker => {
  const s = {
    state: 'playing',
    speak: vi.fn(),
    end: () => {
      const calls = s.speak.mock.calls;
      (calls[calls.length - 1]![2] as () => void)();
    },
  };
  return s as unknown as Speaker;
};

describe('KLib Speak on Repeat', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('reads the same text again after a pause, each time it ends', async () => {
    const s = speaker();
    const onEnd = vi.fn();
    speakOnRepeat(s, '<speak>hola</speak>', () => true, onEnd, 1000);
    expect(s.speak).toHaveBeenCalledWith('<speak>hola</speak>', true, expect.any(Function));
    for (let round = 2; round <= 4; round++) {
      s.end();
      await vi.advanceTimersByTimeAsync(999);
      expect(s.speak).toHaveBeenCalledTimes(round - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(s.speak).toHaveBeenCalledTimes(round);
    }
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('ends quietly once read-aloud is stopped or replaced', async () => {
    const s = speaker();
    let current = true;
    const onEnd = vi.fn();
    speakOnRepeat(s, 'x', () => current, onEnd, 1000);
    s.end();
    current = false; // stopped during the pause
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.speak).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('waits while paused, then reads again', async () => {
    const s = speaker();
    speakOnRepeat(s, 'x', () => true, vi.fn(), 1000);
    s.end();
    s.state = 'paused';
    await vi.advanceTimersByTimeAsync(5000);
    expect(s.speak).toHaveBeenCalledTimes(1);
    s.state = 'playing';
    await vi.advanceTimersByTimeAsync(250);
    expect(s.speak).toHaveBeenCalledTimes(2);
  });

  it('ends the session when the engine stopped instead of pausing', async () => {
    const s = speaker();
    const onEnd = vi.fn();
    speakOnRepeat(s, 'x', () => true, onEnd, 1000);
    s.state = 'stop-paused';
    s.end();
    await vi.advanceTimersByTimeAsync(2000);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(s.speak).toHaveBeenCalledTimes(1);
  });

  it('is a selection toolbar tool you add in Customize Toolbar', () => {
    expect(ALL_ANNOTATION_TOOL_TYPES).toContain('ttsrepeat');
    expect(DEFAULT_ANNOTATION_TOOLBAR_ITEMS).not.toContain('ttsrepeat');
    expect(annotationToolButtons.find((b) => b.type === 'ttsrepeat')?.label).toBe(
      'Speak on Repeat',
    );
  });
});
